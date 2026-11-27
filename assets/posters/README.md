# Movie artwork

Drop a poster in here and list it in `index.json` to give a Continue watching card
its artwork. Files are looked up as `<slug>.<ext>`, portrait 2:3 (roughly 400×600)
works best.

`index.json` maps a slug to its extension so the page never requests a file that
isn't there:

```json
{ "deadpool": "jpg", "jailer": "jpg" }
```

Movies without an entry show their initials on a colour derived from the name.

There is no art in the repo yet: the TVMaze API the series site uses only covers
TV, and film posters are usually copyrighted stills, so these are left for you to
add.
