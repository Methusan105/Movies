# Movies

A static site for watching a personal film library, published with GitHub Pages at
`https://methusan105.github.io/Movies/`. Like its sibling [Series](https://github.com/Methusan105/Series)
repository there is no backend: pages are HTML, videos are release assets, and
progress lives in the browser.

## What is in here

```
index.html                  landing page, "pick up where you left off"
<Movie>/<Movie>.html        one page per film, with its source list inline
<Movie>/*.vtt               subtitles, beside the page that loads them
assets/css, assets/js       styles and helpers
Playback.js                 device detection and progress storage
subs-inbox/                 drop subtitles here, see "Subtitles" below
.github/workflows           torrent download, subtitle import, deploy
```

52 films, one folder each.

## How a film plays

Each page defines its sources inline and plays them through video.js:

```html
<script>
  var sources = [
    { src: 'https://github.com/Methusan105/Movies/releases/download/KA/Kanguva-0.mp4', type: 'video/mp4' },
    { src: 'https://github.com/Methusan105/Movies/releases/download/KA/Kanguva-1.mp4', type: 'video/mp4' }
  ];
</script>
```

Films over GitHub's 2 GiB asset limit are split into numbered parts (`-0`, `-1`,
…), and the list is what lets the player continue across the join. Releases are
tagged per film (`KA` for Kanguva, `J2` for Jailer 2, `SM` for Spider-Man…).

Progress works the same way as the series site: saved locally, and synced to a
GitHub gist when a gist id and token are configured.

## Subtitles

Drop `.srt`, `.ass`, `.ssa` or `.vtt` files — or a zip of them — into `subs-inbox/`
and push, or use *Add file → Upload files* on GitHub. The `Import subtitles from
the inbox` workflow:

- reads the title out of the file name and ignores release noise, so
  `Deadpool.2016.1080p.BluRay.x264-English.srt`, `Deadpool.en.srt` and
  `Deadpool.srt` all land on `Deadpool`;
- converts to WebVTT (ffmpeg handles ASS styling) and saves it beside the film's
  page;
- fills that page's `<track src>`, which is otherwise an empty placeholder;
- clears the inbox and commits to the default branch.

A file it cannot place is named in the run summary along with the closest match
it found, and a match weaker than 0.85 similarity is refused rather than guessed
at. `.github/scripts/import-subs.py` does the same from a shell with
`--source <folder>`.

## Adding a film

`Download Torrents with aria2c` takes up to five torrent or magnet URLs, downloads
them and publishes the files to a `torrents` release, which is the staging point
before a film gets its own tag and page. Splitting large files into parts and
writing the page are manual steps.

## Deploying

Pages publishes only when dispatched:

```bash
gh workflow run static.yml --ref main
```

## Notes and limits

- **Codec**: most of the library is H.265 in MP4. Safari and iOS play it, Chrome
  and Firefox on Linux generally do not — a film that refuses to play is usually
  the browser rather than the file.
- **Split parts**: a part boundary is a hard cut; the player switches sources, so
  a moment of buffering at the join is expected.
- **Subtitle timing**: a subtitle taken from a different release can drift by
  seconds over a film. Nothing here re-times subtitles automatically, unlike the
  series repository's `subsync.py`.
- **Branch rule**: development happens on `testings`; see [AGENTS.md](AGENTS.md).
