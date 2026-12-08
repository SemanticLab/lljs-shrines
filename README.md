# Linking Lost Jazz Shrines: shrine timelines

A static page over the Semantic Lab wikibase. Everything it shows comes from the SPARQL queries in
`queries.js`. A build step runs them once and saves the answers as JSON; the page reads the JSON.

## Run it

```sh
node build.mjs                                                    # ask the wikibase, write data/ (about 25 seconds)
uv run --no-project python -m http.server 8770 --bind 127.0.0.1   # then open http://127.0.0.1:8770/
```

The page uses ES modules, so it has to be served over http and cannot be opened as a file.

`build.mjs` needs Node 18 or newer and no packages. It asks each question once for all shrines (fourteen
requests to the wikibase, a couple to Wikidata for portraits) and splits the rows by building into
`data/index.json` and `data/groups/<QID>.json`. `data/` is not committed.

Without `data/` the page still works: it sends the same queries from the browser, two at a time, and waits
and retries when the query service answers 429 (too many requests). That is slower and is only meant for
development; ten queries per shrine per visitor is what set off the rate limit in the first place.

## Deploying

`.github/workflows/pages.yml` runs the build and publishes to GitHub Pages on every push to `main`, every
Monday morning (to pick up wikibase edits), and on demand from the Actions tab. Set Pages > Source to
"GitHub Actions" in the repository settings.

A link can point at one shrine: `#Q18834` opens the Blue Coronet. With no link the page opens on the shrine
with the most dated records.

## What is on the page

- **The street.** Every item of class Linking Lost Jazz "Shrine" (Q18806), most dated records first. Shrines
  joined by "succeeded by" (P176) or "preceded by" (P175) are one building: the Coronet and the Blue Coronet,
  the Muse and the New Muse, the theatres that became the Slave Theater. The silhouettes are drawn in
  `buildings.js` from the item id, so a shrine always gets the same building.
- **The timeline.** Statements that point at the shrine and carry a date, start or end: performed at (P68),
  work performed at (P252), events located there (P125) with their performers and organizers, exhibited
  (P276), shown (P178), recorded (P159), plus the shrine's own opening and closing dates. Statements with the
  same kind and date are one entry. A year with more than 13 entries shows its ten fullest; the rest unfold
  from the button on the line.
- **Oral history memories, unknown date.** The same kinds of statement without a date, mostly from the oral histories.
- **Who owned, ran and worked here.** Employer (P110), employee (P179), member of (P65) and founder
  statements (P254, P255), with their roles and years.
- **In the papers.** Blocks tagged with the shrine that carry an image (P200): the advertisements.
  An ad is shown when the shrine is its document's main subject (P77) or a statement about the shrine
  cites it; an ad for a dance elsewhere that lists the shrine as a ticket outlet is left out.

Portraits come from the item's thumbnail (P3); when there is none and the item has a Wikidata id (P8), the
page asks Wikidata for its image (P18).

## Files

- `queries.js`: every SPARQL query, with the property ids explained at the top. Each per-building query
  also runs for all shrines at once, which is how the build uses it.
- `build.mjs`: the build step.
- `shared.js`: code the page and the build both use (grouping shrines into buildings).
- `app.js`: builds the timeline from the query rows and renders the page.
- `buildings.js`: the silhouettes.
- `style.css`, `index.html`, `assets/` (icon and record from the Brooklyn Jazz Atlas).

## Known limits

- A wikibase statement holds all its dates and all its sources together, without saying which source gives
  which date. The page pairs each date with the newspaper items printed nearest to it.
- The published site is as fresh as its last build; the footer gives the date.
