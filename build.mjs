// Build step: run the page's SPARQL queries once and save the answers under data/, so visitors read
// static JSON instead of each sending ten queries to the wikibase.
//
//   node build.mjs
//
// It asks each question once for all shrines (about fifteen requests in all), then splits the rows by
// building. Needs Node 18 or newer and no packages.
import { mkdir, rm, writeFile } from "node:fs/promises";
import { Q } from "./queries.js";
import { toRows, buildIndex, INDEX_QUERIES, GROUP_QUERIES } from "./shared.js";

const SEMLAB = "https://query.semlab.io/proxy/wdqs/bigdata/namespace/wdq/sparql";
const WIKIDATA = "https://query.wikidata.org/sparql";
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function sparql(query, endpoint, agent) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${endpoint}?format=json&query=${encodeURIComponent(query)}`, { headers: { "User-Agent": agent, Accept: "application/sparql-results+json" } });
    if (res.ok) return toRows(await res.json());
    if (attempt >= 5) throw new Error(`${endpoint} answered ${res.status}`);
    const wait = +res.headers.get("retry-after") || 5 * 2 ** attempt;
    console.log(`  ${res.status}; waiting ${wait}s`);
    await pause(wait * 1000);
  }
}
const semlab = (q) => sparql(q, SEMLAB, "semlab-data-process");            // the wikibase's firewall wants this name
const wikidata = (q) => sparql(q, WIKIDATA, "lljs-shrines-build/1.0");

const index = {};
for (const name of INDEX_QUERIES) {
  index[name] = await semlab(Q[name]());
  console.log(`${name}: ${index[name].length} rows`);
  await pause(1000);
}
const { groups, byMember } = buildIndex(index);

// One request per question for every shrine, then each row goes to its building.
const perGroup = new Map(groups.map((g) => [g.id, Object.fromEntries(GROUP_QUERIES.map((n) => [n, []]))]));
for (const name of GROUP_QUERIES) {
  const rows = await semlab(Q[name](null));
  console.log(`${name}: ${rows.length} rows`);
  for (const row of rows) {
    const g = byMember.get(row.shrine);
    if (g) perGroup.get(g.id)[name].push(row);
  }
  await pause(1000);
}

// Portraits from Wikidata for items that have a Wikidata id and no image of their own.
const hasImage = new Set(), wdOf = new Map();
for (const q of perGroup.values()) {
  for (const r of [...q.entities, ...q.eventEntities]) {
    if (r.thumb || r.img) hasImage.add(r.e);
    if (/^Q\d+$/.test(r.wd || "")) wdOf.set(r.e, r.wd);
  }
}
const ask = [...new Set([...wdOf].filter(([e]) => !hasImage.has(e)).map(([, wd]) => wd))];
const image = new Map();
for (let i = 0; i < ask.length; i += 150) {
  for (const r of await wikidata(Q.wikidataImages(ask.slice(i, i + 150)))) if (!image.has(r.item)) image.set(r.item, r.img);
  await pause(1000);
}
console.log(`wikidataImages: ${image.size} of ${ask.length} items have one`);

const built = new Date().toISOString();
await rm("data", { recursive: true, force: true });
await mkdir("data/groups", { recursive: true });
await writeFile("data/index.json", JSON.stringify({ built, queries: index }));
let bytes = 0;
for (const [id, queries] of perGroup) {
  const mine = new Set([...queries.entities, ...queries.eventEntities].map((r) => r.wd).filter(Boolean));
  queries.wikidataImages = [...mine].filter((wd) => image.has(`http://www.wikidata.org/entity/${wd}`)).map((wd) => ({ item: `http://www.wikidata.org/entity/${wd}`, img: image.get(`http://www.wikidata.org/entity/${wd}`) }));
  const text = JSON.stringify({ built, queries });
  bytes += text.length;
  await writeFile(`data/groups/${id}.json`, text);
}
console.log(`wrote data/index.json and ${perGroup.size} buildings (${(bytes / 1e6).toFixed(1)} MB) at ${built}`);
