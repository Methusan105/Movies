#!/usr/bin/env python3
"""Bring your own subtitles into the movie site.

Point this at a folder of subtitle files — or a zip of them — and each one is
matched to its movie by name, converted to WebVTT, written beside the movie's
page and wired into its `<track>`. Anything it cannot place is printed, so a
misnamed file is visible instead of dropped.

Accepted: .srt, .ass, .ssa, .vtt, plus .zip archives of those.

Matching ignores the release noise in a subtitle name, so all of
`Deadpool.2016.1080p.BluRay.x264-English.srt`, `Deadpool.en.srt` and
`Deadpool.srt` land on the `Deadpool` folder. A year in the name helps when two
folders share a title, and every guess is printed with the folder it chose.
"""

from __future__ import annotations

import argparse
import difflib
import os
import re
import subprocess
import sys
import tempfile
import urllib.parse
import zipfile

RAW_BASE = "https://raw.githubusercontent.com/Methusan105/Movies/main"
TIMING_RE = re.compile(
    r"^\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*"
    r"(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})(.*)$"
)
YEAR_RE = re.compile(r"(?<!\d)(19|20)\d{2}(?!\d)")
TRACK_RE = re.compile(r'^\s*<track\b[^>]*>\s*$', re.M)
SUBTITLE_EXT = {".srt", ".ass", ".ssa", ".vtt"}
NOISE = {
    "1080p", "720p", "2160p", "480p", "bluray", "blu", "ray", "webrip", "web", "webdl",
    "hdtv", "x264", "x265", "h264", "h265", "hevc", "aac", "ac3", "ddp", "yts", "mx",
    "english", "eng", "subs", "subtitle", "subtitles", "proper", "repack", "extended",
    "remux", "brrip", "dvdrip", "10bit", "8bit", "hdr", "sdr", "complete", "nf", "amzn",
}


def normalize(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", text.lower())


def title_of(path: str) -> tuple[str, str | None]:
    """Return (title, year) from a subtitle file name."""
    stem = os.path.splitext(os.path.basename(path))[0]
    year_match = YEAR_RE.search(stem)
    year = year_match.group(0) if year_match else None
    cleaned = YEAR_RE.sub(" ", stem)
    cleaned = re.sub(r"[._\-\[\](){}]", " ", cleaned)
    tokens = [token for token in cleaned.split() if normalize(token) not in NOISE]
    return " ".join(tokens), year


def movie_folders(root: str) -> dict[str, str]:
    return {
        name: name
        for name in os.listdir(root)
        if os.path.isdir(os.path.join(root, name))
        and not name.startswith(".")
        and name not in {"assets", "images", "subs-inbox", ".github"}
        and any(f.endswith(".html") for f in os.listdir(os.path.join(root, name)))
    }


def match_movie(root: str, path: str) -> tuple[str, float | None]:
    title, year = title_of(path)
    wanted = normalize(title)
    folders = movie_folders(root)
    for folder in folders:
        if normalize(folder) == wanted:
            return folder, 1.0
    candidates = []
    for folder in folders:
        if year and year not in folder and YEAR_RE.search(os.path.basename(path)):
            base_ratio = difflib.SequenceMatcher(None, normalize(folder), wanted).ratio()
        else:
            base_ratio = difflib.SequenceMatcher(None, normalize(folder), wanted).ratio()
        candidates.append((base_ratio, folder))
    candidates.sort(reverse=True)
    if candidates and candidates[0][0] >= 0.85:
        return candidates[0][1], candidates[0][0]
    return "", (candidates[0][0] if candidates else None)


def srt_to_vtt(text: str) -> str:
    out = ["WEBVTT", ""]
    for line in (line.rstrip("\r") for line in text.splitlines()):
        match = TIMING_RE.match(line)
        if match:
            start = f"{match.group(1).zfill(2)}:{match.group(2)}:{match.group(3)}.{match.group(4).ljust(3, '0')}"
            end = f"{match.group(5).zfill(2)}:{match.group(6)}:{match.group(7)}.{match.group(8).ljust(3, '0')}"
            out.append(f"{start} --> {end}{match.group(9)}")
            continue
        if re.match(r"^\s*\d+\s*$", line) and out[-1] == "":
            continue
        out.append(line)
    return "\n".join(out).rstrip() + "\n"


def ass_to_vtt(path: str) -> str:
    with tempfile.TemporaryDirectory() as work:
        target = os.path.join(work, "out.vtt")
        result = subprocess.run(
            ["ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-i", path, target],
            capture_output=True,
            text=True,
        )
        if result.returncode != 0 or not os.path.exists(target):
            raise SystemExit(f"error: ffmpeg could not convert {path}: {result.stderr.strip()[:200]}")
        with open(target, encoding="utf-8", errors="replace") as handle:
            return handle.read()


def read_subtitle(path: str) -> str:
    extension = os.path.splitext(path)[1].lower()
    if extension in {".ass", ".ssa"}:
        return ass_to_vtt(path)
    with open(path, encoding="utf-8-sig", errors="replace") as handle:
        text = handle.read()
    return text if text.lstrip().startswith("WEBVTT") else srt_to_vtt(text)


def expand(sources: list[str]) -> list[str]:
    found: list[str] = []
    for source in sources:
        paths = (
            [source]
            if os.path.isfile(source)
            else [os.path.join(base, name) for base, _, names in os.walk(source) for name in names]
        )
        for path in paths:
            if path.lower().endswith(".zip"):
                with zipfile.ZipFile(path) as archive:
                    for member in archive.namelist():
                        if os.path.splitext(member)[1].lower() in SUBTITLE_EXT:
                            target = os.path.join(
                                tempfile.mkdtemp(prefix="bysubs-"), os.path.basename(member)
                            )
                            with open(target, "wb") as handle:
                                handle.write(archive.read(member))
                            found.append(target)
            elif os.path.splitext(path)[1].lower() in SUBTITLE_EXT:
                found.append(path)
    found.sort(key=lambda p: (0 if "720p" in p.lower() else 1, p))
    return found


def wire(root: str, folder: str, relative_vtt: str) -> str:
    """Point the movie's page at its subtitle. Returns what it did."""
    pages = [f for f in os.listdir(os.path.join(root, folder)) if f.endswith(".html")]
    if not pages:
        return "no page"
    page = os.path.join(root, folder, pages[0])
    url = f"{RAW_BASE}/" + "/".join(urllib.parse.quote(part) for part in relative_vtt.split("/"))
    track = (
        '      <track kind="subtitles" '
        f'src="{url}" srclang="en" label="English" default>'
    )
    with open(page, encoding="utf-8") as handle:
        html = handle.read()
    if TRACK_RE.search(html):
        if f'src="{url}"' in html:
            return "already wired"
        html = TRACK_RE.sub(track, html, count=1)
    else:
        anchor = re.search(r'^\s*<source\b[^>]*>\s*$', html, re.M) or re.search(
            r'^\s*<p class="vjs-no-js">', html, re.M
        )
        if not anchor:
            return "no place for a track"
        html = html[: anchor.start()] + track + "\n" + html[anchor.start():]
    with open(page, "w", encoding="utf-8") as handle:
        handle.write(html)
    return f"wired {os.path.basename(page)}"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", action="append", required=True, help="folder, zip or file")
    parser.add_argument("--root", default=".", help="site checkout root")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--force", action="store_true", help="replace a subtitle already there")
    parser.add_argument("--no-wire", action="store_true")
    args = parser.parse_args()

    written = skipped = 0
    unmatched: list[str] = []
    taken: set[str] = set()
    for path in expand(args.source):
        name = os.path.basename(path)
        folder, score = match_movie(args.root, path)
        if not folder:
            hint = f", closest match scored {score:.2f}" if score is not None else ""
            unmatched.append(f"{name} (no movie folder matches its title{hint})")
            continue
        movie_dir = os.path.join(args.root, folder)
        existing = [f for f in os.listdir(movie_dir) if f.lower().endswith(".vtt")]
        if len(existing) == 1:
            target = os.path.join(movie_dir, existing[0])
        else:
            target = os.path.join(movie_dir, f"{folder}.vtt")
        if target in taken or (os.path.exists(target) and not args.force) or (
            os.path.exists(target) and taken and not args.force
        ):
            print(f"skip: {os.path.relpath(target, args.root)} already there")
            skipped += 1
            continue
        taken.add(target)
        if args.dry_run:
            print(f"would write {os.path.relpath(target, args.root)} for {name}")
            written += 1
            continue
        os.makedirs(movie_dir, exist_ok=True)
        with open(target, "w", encoding="utf-8") as handle:
            handle.write(read_subtitle(path))
        print(f"{name} -> {os.path.relpath(target, args.root)}")
        written += 1
        if not args.no_wire:
            print("   ", wire(args.root, folder, os.path.relpath(target, args.root)))

    if not args.no_wire and not args.dry_run and written:
        # A subtitle that arrived earlier may still be unwired; fix those too.
        for folder in movie_folders(args.root):
            movie_dir = os.path.join(args.root, folder)
            vtts = [f for f in os.listdir(movie_dir) if f.lower().endswith(".vtt")]
            if len(vtts) == 1:
                wire(args.root, folder, os.path.relpath(os.path.join(movie_dir, vtts[0]), args.root))

    print(f"imported: {written}, already present: {skipped}, unmatched: {len(unmatched)}")
    for line in unmatched:
        print(f"  unmatched: {line}")
    if unmatched and not (written or skipped):
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
