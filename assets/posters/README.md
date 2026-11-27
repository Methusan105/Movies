# Movie artwork

Fifty of the fifty-two films have a poster here, fetched from
[JustWatch](https://www.justwatch.com) via their public GraphQL endpoint (no key
needed) and normalised to 400×600 JPEGs of 40–60KB each. Each was matched on the
film's exact title, and the sequels whose JustWatch titles differ — *It Chapter
Two*, *Venom: Let There Be Carnage*, *Venom: The Last Dance*, *Pushpa: The Rule -
Part 2*, *The Super Mario Galaxy Movie* — were mapped by hand.

Two are missing on purpose: **Guleba** and **Hundred Meters** have no exact match
in JustWatch's catalogue, and a near miss would put the wrong film on the card.
They show their initials until you add art.

Artwork stays the property of its rights holders. To replace or add one, drop a
file here as `<slug>.jpg` and add `"<slug>": "jpg"` to `index.json`:

```json
{ "deadpool": "jpg", "jailer": "jpg" }
```

The page only requests posters listed there, so nothing 404s.
