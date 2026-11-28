# Subtitle inbox

Drop subtitle files here and the **Import subtitles from the inbox** workflow puts
them on the right movies automatically.

- Files may be `.srt`, `.ass`, `.ssa` or `.vtt`, or a `.zip` holding any of them.
- Each file is matched to its movie by name, ignoring release noise, so
  `Deadpool.2016.1080p.BluRay.x264-English.srt`, `Deadpool.en.srt` and
  `Deadpool.srt` all land on `Deadpool`.
- The workflow converts each one to WebVTT, saves it beside the movie's page,
  points that page's `<track>` at it, and then clears this folder.
- A file it cannot match is named in the run summary with the closest match it
  found, so a mismatch is visible instead of silent.
- Upload straight from GitHub by opening this folder and using **Add file → Upload
  files**, or push the files from a checkout.
