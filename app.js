// Shrine timelines: every view is built from live SPARQL queries against the Semantic Lab wikibase.
import { buildingSVG } from "./buildings.js";
import { Q } from "./queries.js";
import { toRows, buildIndex, INDEX_QUERIES, GROUP_QUERIES } from "./shared.js";

const ENDPOINT = "https://query.semlab.io/proxy/wdqs/bigdata/namespace/wdq/sparql";
const WIKIDATA = "https://query.wikidata.org/sparql";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const itemUrl = (q) => `https://base.semlab.io/wiki/Item:${q}`;
const last = (uri) => uri.slice(uri.lastIndexOf("/") + 1);
const isQ = (v) => /^Q\d+$/.test(v);
const plural = (n, one, many = one + "s") => `${n.toLocaleString()} ${n === 1 ? one : many}`;

// Live queries go out two at a time and wait before trying again when the service says "too many requests".
let running = 0;
const waiting = [];
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function sparql(query, endpoint = ENDPOINT) {
  if (running >= 2) await new Promise((go) => waiting.push(go));
  running++;
  try {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(`${endpoint}?format=json&query=${encodeURIComponent(query)}`);
      if (res.ok) return toRows(await res.json());
      if (![429, 502, 503].includes(res.status) || attempt >= 4) throw new Error(`The query service answered ${res.status}`);
      await pause((+res.headers.get("Retry-After") || 1.5 * 2 ** attempt) * 1000);
    }
  } finally {
    running--;
    waiting.shift()?.();
  }
}

// The build step (build.mjs) saves the answers to the same queries under data/. Use them when they are there.
async function saved(path) {
  try {
    // "no-cache" makes the browser check with the server each time (a cheap "not modified" answer when
    // nothing changed), so a rebuilt snapshot shows at once instead of after the host's ten-minute cache.
    const res = await fetch(path, { cache: "no-cache" });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}
const live = async (names, make) => Object.fromEntries(await Promise.all(names.map(async (n) => [n, await sparql(make(n))])));

// ---------- dates ----------

function parseTime(value, prec) {
  const m = /^(-?\d+)-(\d\d)-(\d\d)/.exec(value || "");
  if (!m) return null;
  const y = +m[1], mo = +m[2] || 1, d = +m[3] || 1;
  return { y, m: mo, d, prec: +prec || 11, t: Date.UTC(y, mo - 1, d), key: `${m[0]}/${+prec || 11}` };
}

function fmtDate(x, withYear = true) {
  if (x.prec <= 7) return `${Math.floor(x.y / 100) * 100}s`;
  if (x.prec === 8) return `${Math.floor(x.y / 10) * 10}s`;
  if (x.prec === 9) return `${x.y}`;
  const my = MONTHS[x.m - 1] + (withYear ? ` ${x.y}` : "");
  return x.prec === 10 ? my : `${x.d} ${my}`;
}

function fmtSpan(a, b) {
  if (!a) return `until ${fmtDate(b)}`;
  if (!b || a.key === b.key) return fmtDate(a);
  if (a.y === b.y && a.prec >= 11 && b.prec >= 11 && a.m === b.m) return `${a.d}–${b.d} ${MONTHS[a.m - 1]} ${a.y}`;
  if (a.y === b.y && a.prec >= 10 && b.prec >= 10) return `${fmtDate(a, false)} – ${fmtDate(b)}`;
  return `${fmtDate(a)} – ${fmtDate(b)}`;
}

// A statement can carry several dates, starts and ends. Each date is one occurrence; each start is paired
// with the first end that follows it and comes before the next start.
function occurrences(st) {
  const out = st.dates.map((d) => ({ a: d, b: null }));
  const starts = [...st.starts].sort((x, y) => x.t - y.t);
  const ends = [...st.ends].sort((x, y) => x.t - y.t);
  const used = new Set();
  starts.forEach((s, i) => {
    const next = starts[i + 1];
    const e = ends.find((e) => !used.has(e) && e.t >= s.t && (!next || e.t < next.t));
    if (e) used.add(e);
    out.push({ a: s, b: e || null, open: !e });
  });
  for (const e of ends) if (!used.has(e)) out.push({ a: null, b: e });
  return out;
}

// ---------- index: every shrine, grouped by building ----------

const state = { shrines: new Map(), groups: [], byMember: new Map(), built: null, active: null, cache: new Map(), token: 0, gallery: [], lb: 0 };

async function loadIndex() {
  const pre = await saved("data/index.json");
  state.built = pre?.built || null;
  Object.assign(state, buildIndex(pre ? pre.queries : await live(INDEX_QUERIES, (n) => Q[n]())));
}

function renderStrip() {
  const strip = $("strip");
  strip.innerHTML = state.groups.map((g) => {
    const other = g.members.slice(1).map((m) => m.label);
    const count = g.dated ? plural(g.dated, "dated record") : g.stmts ? plural(g.stmts, "mention") : "";
    return `<button class="bldg" type="button" role="option" aria-selected="false" data-id="${g.id}" title="${esc(g.label)}${other.length ? esc(" (also " + other.join(", ") + ")") : ""}">
      ${buildingSVG(g.id, g.label)}
      <span class="nm">${esc(g.label)}</span><span class="ct">${count}</span></button>`;
  }).join("");
  $("shrineNames").innerHTML = state.groups.flatMap((g) => g.members.map((m) => `<option value="${esc(m.label)}"></option>`)).join("");
}

function select(group, { scroll = true } = {}) {
  if (!group) return;
  state.active = group;
  for (const b of $("strip").children) {
    const on = b.dataset.id === group.id;
    b.classList.toggle("on", on);
    b.setAttribute("aria-selected", on);
    if (on && scroll) b.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  }
  if (location.hash.slice(1) !== group.id) history.replaceState(null, "", `#${group.id}`);
  document.title = `${group.label} · Linking Lost Jazz Shrines`;
  showGroup(group);
}

function step(delta) {
  const i = state.groups.indexOf(state.active);
  select(state.groups[Math.max(0, Math.min(state.groups.length - 1, i + delta))]);
}

// ---------- one building: queries, then a model ----------

async function loadGroup(group) {
  if (state.cache.has(group.id)) return state.cache.get(group.id);
  const pre = state.built ? await saved(`data/groups/${group.id}.json`) : null;
  const R = pre ? pre.queries : await live(GROUP_QUERIES, (n) => Q[n](group.ids));
  const model = buildModel(group, R);
  if (R.wikidataImages) { applyPortraits(model, R.wikidataImages); model.portraits = "done"; }
  state.cache.set(group.id, model);
  return model;
}

const IN_KIND = { P68: "performed", P252: "staged", P276: "exhibited", P178: "shown", P215: "shown", P159: "recorded", P168: "audience", P67: "visited", P143: "regular", P254: "founded", P116: "studied", P125: "event", P198: "event" };
const OUT_KIND = { P255: "founded", P144: "performed" };
const KIND = {
  opened: { label: "Opened", order: 0 },
  founded: { label: "Founded by", order: 1 },
  event: { label: "Event", order: 2 },
  performed: { label: "Performed", order: 3, undated: "Played here" },
  staged: { label: "On stage", order: 4, undated: "Staged here" },
  exhibited: { label: "Exhibited", order: 5, undated: "Exhibited here" },
  shown: { label: "Shown", order: 6, undated: "Shown here" },
  recorded: { label: "Recorded here", order: 7, undated: "Recorded here" },
  photo: { label: "Photograph", order: 8 },
  audience: { label: "In the audience", order: 9, undated: "Heard music here" },
  regular: { label: "Regulars", order: 10, undated: "Regulars" },
  visited: { label: "Visited", order: 11, undated: "Visited" },
  studied: { label: "Studied here", order: 12, undated: "Studied here" },
  closed: { label: "Closed", order: 13 },
};
const EVENT_LINK = { P68: "With", P126: "With", P93: "With", P196: "With", P75: "With", P198: "Organized by", P155: "Sponsored by", P252: "On the program", P178: "On the program", P74: "By", P96: "Part of" };
const YEAR_FOLD = 10;
const ROLE_RANK = [/founder|proprietor|owner/, /president|chair|executive director|^director/, /manager|booking|music director|art director|coordinator|curator/, /presenter|host|instructor|clergy/];

function buildModel(group, R) {
  const ent = new Map();
  for (const r of [...R.entities, ...R.eventEntities]) {
    const e = ent.get(r.e) || { id: r.e, label: r.label, desc: r.desc || "", thumb: null, wd: null, img: null, classes: new Set() };
    if (r.thumb) e.thumb = r.thumb.replace(/^http:/, "https:");
    if (r.wd) e.wd = r.wd;
    if (r.img) e.img = r.img;
    if (r.cl) e.classes.add(r.cl);
    ent.set(r.e, e);
  }
  for (const m of group.members) if (!ent.has(m.id)) ent.set(m.id, { id: m.id, label: m.label, desc: m.desc, classes: new Set() });

  const docs = new Map();
  for (const r of R.docs) {
    if (docs.has(r.doc)) continue;
    docs.set(r.doc, { id: r.doc, label: r.label, date: r.date ? parseTime(r.date, 11) : null, paper: (r.paper || "").replace(/\s*\(.*\)$/, ""), interviewee: r.iv || "", url: r.url || "" });
  }

  const sts = new Map();
  const blank = (id, dir, prop, other, shrine) => ({ id, dir, prop, other, shrine, dates: [], starts: [], ends: [], roles: new Set(), refs: new Map() });
  for (const r of R.incoming) sts.set(r.st, blank(r.st, "in", last(r.ps), r.s, r.shrine));
  for (const r of R.outgoing) {
    const st = sts.get(r.st) || blank(r.st, "out", last(r.ps), r.o, r.shrine);
    if (r.prec) st.time = parseTime(r.o, r.prec);
    sts.set(r.st, st);
  }
  const seen = new Set();
  for (const r of R.quals) {
    const st = sts.get(r.st), p = last(r.pq), k = `${r.st}|${p}|${r.v}`;
    if (!st || seen.has(k)) continue;
    seen.add(k);
    const time = p === "P98" || p === "P120" || p === "P121" ? parseTime(r.v, r.prec) : null;
    if (time) (p === "P98" ? st.dates : p === "P120" ? st.starts : st.ends).push(time);
    else if ((p === "P117" || p === "P262") && r.vl) st.roles.add(r.vl);
  }
  for (const r of R.refs) sts.get(r.st)?.refs.set(r.block, { block: r.block, doc: r.doc, img: r.img || null });

  // Events held here: who took part, and the event's own dates when the location statement has none.
  const events = new Map();
  for (const r of R.events) {
    const ev = events.get(r.ev) || { links: new Map(), dates: [], starts: [], ends: [] };
    const p = last(r.p);
    if (r.date) {
      const t = parseTime(r.date, r.prec), list = p === "P98" ? ev.dates : p === "P120" ? ev.starts : ev.ends;
      if (t && !list.some((x) => x.key === t.key)) list.push(t);
    } else if (r.x && EVENT_LINK[p] && !group.ids.includes(r.x)) {
      const head = EVENT_LINK[p];
      (ev.links.get(head) || ev.links.set(head, new Set()).get(head)).add(r.x);
    }
    events.set(r.ev, ev);
  }

  // Which sources go with which date: a statement holds all its dates and all its sources together, so
  // take the newspaper items printed nearest the date; fall back to the interviews.
  const DAY = 864e5;
  function sourcesFor(st, occ) {
    const refs = [...st.refs.values()];
    const news = refs.filter((r) => docs.get(r.doc)?.date && !docs.get(r.doc).interviewee);
    if (!occ || !news.length) return refs;
    const a = (occ.a || occ.b).t, b = (occ.b || occ.a).t, slack = (occ.a || occ.b).prec >= 11 ? 75 : (occ.a || occ.b).prec === 10 ? 120 : 550;
    const near = news.filter((r) => { const t = docs.get(r.doc).date.t; return t >= a - slack * DAY && t <= b + slack * DAY; });
    if (near.length) return near;
    return [news.reduce((best, r) => (Math.abs(docs.get(r.doc).date.t - a) < Math.abs(docs.get(best.doc).date.t - a) ? r : best))];
  }

  const entries = new Map();
  const undated = new Map();
  const people = new Map();
  const remembered = new Set();

  function addEntry(kind, occ, itemId, st, own) {
    const first = occ.a || occ.b;
    const key = `${own || kind}|${occ.a?.key}|${occ.b?.key}`;
    const en = entries.get(key) || { kind, a: occ.a, b: occ.b, open: occ.open, sort: first.t, prec: first.prec, year: first.y, items: new Map(), sources: new Map(), event: own ? itemId : null, shrine: st.shrine };
    if (itemId) {
      const it = en.items.get(itemId) || { id: itemId, roles: new Set() };
      st.roles.forEach((r) => it.roles.add(r));
      en.items.set(itemId, it);
    }
    for (const r of sourcesFor(st, occ)) if (!en.sources.has(r.doc)) en.sources.set(r.doc, r);
    entries.set(key, en);
  }

  function addPerson(id, st, role) {
    if (!isQ(id) || group.ids.includes(id)) return;
    const p = people.get(id) || { id, roles: new Set(), years: [], refs: new Set(), sources: new Map() };
    if (role) p.roles.add(role);
    st.roles.forEach((r) => p.roles.add(r));
    for (const d of [...st.dates, ...st.starts, ...st.ends]) p.years.push(d.y);
    for (const r of st.refs.values()) { p.refs.add(r.block); if (!p.sources.has(r.doc)) p.sources.set(r.doc, r); }
    people.set(id, p);
  }

  for (const st of sts.values()) {
    const { prop, dir, other } = st;
    if (dir === "in" && (prop === "P110" || prop === "P65")) addPerson(other, st, prop === "P65" && !st.roles.size ? "member" : null);
    if (dir === "out" && prop === "P179") addPerson(other, st);
    if ((dir === "in" && prop === "P254") || (dir === "out" && prop === "P255")) addPerson(other, st, "founder");
    if (dir === "in" && (prop === "P66" || prop === "P29")) remembered.add(other);

    if (dir === "out" && (prop === "P120" || prop === "P121") && st.time) {
      addEntry(prop === "P120" ? "opened" : "closed", { a: st.time, b: null }, null, st);
      continue;
    }
    let kind = dir === "in" ? IN_KIND[prop] : OUT_KIND[prop];
    if (!kind || !isQ(other) || group.ids.includes(other)) continue;
    let occs = occurrences(st);
    if (kind === "event") {
      const ev = events.get(other);
      if (!occs.length && ev) occs = occurrences(ev);
      if (ent.get(other)?.classes.has("photograph")) kind = "photo";
    }
    if (!occs.length) {
      const list = undated.get(kind) || undated.set(kind, new Map()).get(kind);
      const it = list.get(other) || { id: other, roles: new Set(), sources: new Map() };
      st.roles.forEach((r) => it.roles.add(r));
      for (const r of st.refs.values()) if (!it.sources.has(r.doc)) it.sources.set(r.doc, r);
      list.set(other, it);
      continue;
    }
    for (const occ of occs) addEntry(kind, occ, other, st, kind === "event" || kind === "photo" ? `${kind}:${other}` : null);
  }

  const timeline = [...entries.values()].sort((x, y) => x.sort - y.sort || x.prec - y.prec || KIND[x.kind].order - KIND[y.kind].order);
  const rank = (p) => { const roles = [...p.roles].join(" ").toLowerCase(); const i = ROLE_RANK.findIndex((re) => re.test(roles)); return i < 0 ? ROLE_RANK.length : i; };
  const staff = [...people.values()].sort((a, b) => rank(a) - rank(b) || b.refs.size - a.refs.size || (ent.get(a.id)?.label || "").localeCompare(ent.get(b.id)?.label || ""));

  // An ad belongs in the gallery when the shrine is its document's main subject, or when a statement about
  // the shrine rests on it. An ad for a dance elsewhere that lists the shrine as a ticket outlet is neither.
  const cited = new Set();
  for (const st of sts.values()) for (const block of st.refs.keys()) cited.add(block);
  const ads = new Map();
  for (const r of R.ads) if (!ads.has(r.block) && (r.main === "true" || cited.has(r.block))) ads.set(r.block, { block: r.block, img: r.img, doc: r.doc });
  const gallery = [...ads.values()].sort((a, b) => (docs.get(a.doc)?.date?.t ?? 0) - (docs.get(b.doc)?.date?.t ?? 0));

  return { group, ent, docs, events, timeline, undated, staff, gallery, remembered, portraits: "pending" };
}

// Portraits: the wikibase thumbnail when there is one, else the image on the linked Wikidata item.
function applyPortraits(model, rows) {
  const img = new Map(rows.map((r) => [last(r.item), r.img]));
  let found = 0;
  for (const e of model.ent.values()) {
    if (!e.thumb && !e.img && img.has(e.wd)) { e.thumb = img.get(e.wd).replace(/^http:/, "https:") + "?width=160"; found++; }
  }
  return found;
}

async function loadPortraits(model) {
  const shown = new Set();
  for (const en of model.timeline) { en.items.forEach((_, id) => shown.add(id)); model.events.get(en.event)?.links.forEach((set) => set.forEach((id) => shown.add(id))); }
  for (const list of model.undated.values()) list.forEach((_, id) => shown.add(id));
  for (const p of model.staff) shown.add(p.id);
  const ids = new Set();
  for (const id of shown) { const e = model.ent.get(id); if (e && !e.thumb && !e.img && e.wd && isQ(e.wd)) ids.add(e.wd); }
  const list = [...ids], jobs = [];
  for (let i = 0; i < list.length; i += 120) jobs.push(sparql(Q.wikidataImages(list.slice(i, i + 120)), WIKIDATA));
  const found = applyPortraits(model, (await Promise.all(jobs)).flat());
  model.portraits = "done";
  return found;
}

// ---------- rendering ----------

function avatar(e, cls = "av") {
  const src = e?.thumb || e?.img;
  return src ? `<img class="${cls}" src="${esc(src)}" alt="" title="${esc(e.label)}" loading="lazy" width="56" height="56" />` : "";
}

function nameLink(model, id, roles) {
  const e = model.ent.get(id);
  const role = roles?.size ? ` <span class="role">${esc([...roles].join(", "))}</span>` : "";
  return `<a href="${itemUrl(id)}" target="_blank" rel="noreferrer"${e?.desc ? ` title="${esc(e.desc)}"` : ""}>${esc(e?.label || id)}</a>${role}`;
}

function nameList(model, items, limit = 8) {
  const sorted = [...items].sort((a, b) => (model.ent.get(a.id)?.label || "").localeCompare(model.ent.get(b.id)?.label || ""));
  const html = sorted.map((it) => `<span class="n">${nameLink(model, it.id, it.roles)}</span>`);
  if (html.length <= limit + 1) return html.join("");
  return html.slice(0, limit).join("") + `<span class="more"><button type="button" class="showmore">and ${html.length - limit} more</button><span class="rest" hidden>${html.slice(limit).join("")}</span></span>`;
}

function sourceLine(model, sources, limit = 2) {
  let list = [...sources.values()].map((r) => ({ r, d: model.docs.get(r.doc) })).filter((x) => x.d);
  if (!list.length) return "";
  list.sort((x, y) => (x.d.interviewee ? 1 : 0) - (y.d.interviewee ? 1 : 0) || (x.d.date?.t ?? 0) - (y.d.date?.t ?? 0));
  // Two items from the same paper on the same day read the same; keep one link.
  const text = (d) => (d.interviewee ? `Oral history: ${d.interviewee}` : `${d.paper || "Document"}${d.date ? ", " + fmtDate(d.date) : ""}`);
  const said = new Set();
  list = list.filter((x) => !said.has(text(x.d)) && said.add(text(x.d)));
  const one = ({ r, d }) => `<a href="${itemUrl(r.block)}" target="_blank" rel="noreferrer" title="${esc(d.label)}">${esc(text(d))}</a>`;
  const rest = list.length - limit;
  return `<div class="src">${list.slice(0, limit).map(one).join("")}${rest > 0 ? `<span class="more"><button type="button" class="showmore">+${rest} more</button><span class="rest" hidden>${list.slice(limit).map(one).join("")}</span></span>` : ""}</div>`;
}

function entryHTML(model, en) {
  const k = KIND[en.kind];
  const when = en.open ? `from ${fmtDate(en.a)}` : fmtSpan(en.a, en.b);
  const items = [...en.items.values()];
  const faces = [];
  let body = "";
  const several = model.group.members.length > 1;

  if (en.kind === "opened" || en.kind === "closed") {
    const docs = [...en.sources.values()].map((r) => model.docs.get(r.doc)).filter(Boolean);
    const memory = docs.length > 0 && docs.every((d) => d.interviewee);
    const name = several ? `${model.ent.get(en.shrine)?.label || model.group.label} ` : "";
    const text = memory
      ? `${name}${name ? "remembered" : "Remembered"} as ${en.kind === "opened" ? "open from about this time" : "open until about this time"}`
      : `${name}${name ? k.label.toLowerCase() : k.label}`;
    body = `<h4>${esc(text)}</h4>${memory ? `<p class="desc">A recollection in an oral history, not a recorded ${en.kind === "opened" ? "opening" : "closing"} date.</p>` : ""}`;
  } else if (en.event) {
    const e = model.ent.get(en.event);
    const cls = e ? [...e.classes].filter((c) => !/shrine/i.test(c))[0] : "";
    body = `<p class="kind">${esc(en.kind === "photo" ? "Photograph" : cls || "Event")}</p><h4>${nameLink(model, en.event)}</h4>`;
    if (e?.img) faces.push(`<button class="clip" type="button" data-img="${esc(e.img)}" data-cap="${esc(e.label)}"><img src="${esc(e.img)}" alt="" loading="lazy" /></button>`);
    if (e?.desc) body += `<p class="desc">${esc(e.desc)}</p>`;
    for (const [head, ids] of model.events.get(en.event)?.links || []) {
      body += `<div class="with"><span class="lbl">${head}</span> ${nameList(model, [...ids].map((id) => ({ id })), 10)}</div>`;
      for (const id of ids) { const a = avatar(model.ent.get(id)); if (a && faces.length < 4) faces.push(a); }
    }
  } else {
    body = `<p class="kind">${k.label}</p><h4 class="names">${nameList(model, items)}</h4>`;
    if (items.length === 1 && model.ent.get(items[0].id)?.desc) body += `<p class="desc">${esc(model.ent.get(items[0].id).desc)}</p>`;
    for (const it of items) { const a = avatar(model.ent.get(it.id)); if (a && faces.length < 4) faces.push(a); }
  }
  const clip = [...en.sources.values()].find((r) => r.img);
  if (clip && !faces.some((f) => f.startsWith("<button"))) faces.push(`<button class="clip" type="button" data-block="${clip.block}" aria-label="Open the advertisement"><img src="${esc(clip.img)}" alt="" loading="lazy" /></button>`);

  en.score = Math.min(en.sources.size, 5) + faces.length * 2 + Math.min(items.length, 6) + (en.event ? 3 : 0) + (/opened|closed|founded/.test(en.kind) ? 100 : 0);
  return `<li class="ev k-${en.kind}${en.extra ? " extra" : ""}" data-year="${en.year}"${en.extra ? " hidden" : ""}>
    <div class="pics">${faces.join("")}</div>
    <div class="card"><time>${esc(when)}</time>${body}${sourceLine(model, en.sources)}</div></li>`;
}

function timelineHTML(model) {
  const tl = model.timeline;
  if (!tl.length) return `<p class="none">No dated entries yet for this place.</p>`;
  const firstYear = tl[0].year, lastYear = tl[tl.length - 1].year;
  const decades = [...new Set(tl.map((e) => Math.floor(e.year / 10) * 10))];
  // A busy year shows its fullest entries first; the rest unfold from a button on the line.
  const byYear = new Map();
  for (const en of tl) (byYear.get(en.year) || byYear.set(en.year, []).get(en.year)).push(en);
  let html = "";
  for (const [year, list] of byYear) {
    html += `<li class="yr${year === firstYear ? " first" : ""}" id="y${year}" data-year="${year}"><span>${year}</span></li>`;
    for (const en of list) en.extra = false;
    let parts = list.map((en) => entryHTML(model, en));
    if (list.length > YEAR_FOLD + 3) {
      const keep = new Set([...list].sort((a, b) => b.score - a.score).slice(0, YEAR_FOLD));
      for (const en of list) en.extra = !keep.has(en);
      parts = list.map((en, i) => (en.extra ? entryHTML(model, en) : parts[i]));
      parts.push(`<li class="fold" data-year="${year}"><button type="button" data-unfold="${year}">${list.length - YEAR_FOLD} more from ${year}</button></li>`);
    }
    html += parts.join("");
  }
  const nav = decades.length > 2 ? `<nav class="decades" aria-label="Jump to a decade">${decades.map((d) => `<button type="button" data-decade="${d}">${d}s</button>`).join("")}</nav>` : "";
  return `${nav}<div class="cap top"><span>${firstYear}</span></div><ol class="tl" id="tl">${html}</ol>
    <div class="cap end"><svg viewBox="0 0 40 26" aria-hidden="true"><path d="M4 4 20 22 36 4" /></svg><span>${lastYear}</span></div>`;
}

function chip(model, it) {
  const e = model.ent.get(it.id);
  return `<a class="chip" href="${itemUrl(it.id)}" target="_blank" rel="noreferrer"${e?.desc ? ` title="${esc(e.desc)}"` : ""}>${avatar(e, "av sm")}<span>${esc(e?.label || it.id)}</span></a>`;
}

function undatedHTML(model) {
  const kinds = [...model.undated.keys()].filter((k) => KIND[k]).sort((a, b) => KIND[a].order - KIND[b].order);
  if (!kinds.length) return "";
  const blocks = kinds.map((k) => {
    const items = [...model.undated.get(k).values()].sort((a, b) => !!(model.ent.get(b.id)?.thumb) - !!(model.ent.get(a.id)?.thumb) || (model.ent.get(a.id)?.label || "").localeCompare(model.ent.get(b.id)?.label || ""));
    const head = KIND[k].undated || (k === "event" ? "Events" : k === "photo" ? "Photographs" : KIND[k].label);
    return `<div class="ugroup"><h4>${head} <small>${items.length}</small></h4><div class="chips">${items.map((it) => chip(model, it)).join("")}</div></div>`;
  });
  return `<section class="undated"><h3>Oral history memories, unknown date</h3>${blocks.join("")}</section>`;
}

function staffHTML(model) {
  if (!model.staff.length) return "";
  const card = (p) => {
    const e = model.ent.get(p.id);
    const years = p.years.length ? (Math.min(...p.years) === Math.max(...p.years) ? `${p.years[0]}` : `${Math.min(...p.years)}–${Math.max(...p.years)}`) : "";
    const initials = (e?.label || "?").split(/\s+/).filter((w) => /^[A-Za-z]/.test(w)).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
    const roles = [...p.roles].join(", ") || "worked here";
    return `<li class="person">${avatar(e, "av lg") || `<span class="av lg blank" aria-hidden="true">${esc(initials)}</span>`}
      <div><h4><a href="${itemUrl(p.id)}" target="_blank" rel="noreferrer">${esc(e?.label || p.id)}</a></h4>
      <p class="role">${esc(roles)}${years ? ` · ${years}` : ""}</p>${e?.desc ? `<p class="desc">${esc(e.desc)}</p>` : ""}${sourceLine(model, p.sources, 1)}</div></li>`;
  };
  const first = model.staff.slice(0, 12), rest = model.staff.slice(12);
  return `<section class="staff"><h3>Who owned, ran and worked here</h3>
    <ul class="people">${first.map(card).join("")}</ul>
    ${rest.length ? `<details class="all"><summary>Show ${rest.length} more</summary><ul class="people">${rest.map(card).join("")}</ul></details>` : ""}</section>`;
}

function adCaption(model, ad) {
  const d = model.docs.get(ad.doc);
  return d ? `${d.date ? fmtDate(d.date) : ""}${d.paper ? " · " + d.paper : ""}` : "";
}

function galleryHTML(model) {
  if (!model.gallery.length) return "";
  const fig = (ad, i) => `<button class="ad" type="button" data-ad="${i}"><img src="${esc(ad.img)}" alt="${esc(model.docs.get(ad.doc)?.label || "Advertisement")}" loading="lazy" /><span>${esc(adCaption(model, ad))}</span></button>`;
  return `<section class="ads"><h3>In the papers <small>${plural(model.gallery.length, "advertisement")}</small></h3>
    <div class="adgrid">${model.gallery.map(fig).join("")}</div></section>`;
}

function headHTML(model) {
  const g = model.group;
  const names = g.members.slice(1).map((m) => m.label);
  const alias = [...new Set(g.members.flatMap((m) => [...m.aliases]))].filter((a) => !g.members.some((m) => m.label === a));
  const addr = [...new Set(g.members.flatMap((m) => [...m.addr]))][0];
  const start = Math.min(...g.members.map((m) => m.start ?? Infinity)), end = Math.max(...g.members.map((m) => m.end ?? -Infinity));
  const years = isFinite(start) || isFinite(end) ? `${isFinite(start) ? start : "?"}–${isFinite(end) ? end : ""}` : "";
  const people = new Set();
  for (const en of model.timeline) en.items.forEach((_, id) => people.add(id));
  for (const list of model.undated.values()) list.forEach((_, id) => people.add(id));
  const papers = [...model.docs.values()].filter((d) => !d.interviewee).length, talks = [...model.docs.values()].filter((d) => d.interviewee).length;
  const stats = [
    model.timeline.length && plural(model.timeline.length, "timeline entry", "timeline entries"),
    people.size && plural(people.size, "performer, work or event", "performers, works and events"),
    model.staff.length && plural(model.staff.length, "owner or staff member", "owners and staff"),
    model.gallery.length && plural(model.gallery.length, "advertisement"),
    papers && plural(papers, "newspaper item"),
    talks && plural(talks, "oral history", "oral histories"),
  ].filter(Boolean);
  const desc = g.members.map((m) => m.desc).find((d) => d && !/^predecessor|^successor/i.test(d));
  return `<header class="shrine">
    <h2>${esc(g.label)}</h2>
    ${names.length ? `<p class="aka">Same building, other names: ${g.members.slice(1).map((m) => `<a href="${itemUrl(m.id)}" target="_blank" rel="noreferrer">${esc(m.label)}</a>`).join(", ")}</p>` : ""}
    <p class="meta">${[addr && esc(addr), years && `active ${years}`, alias.length && `also called ${esc(alias.join(", "))}`].filter(Boolean).join(" · ")}</p>
    ${desc ? `<p class="about">${esc(desc)}</p>` : ""}
    <p class="stats">${stats.map((s) => `<span>${s}</span>`).join("")}<a href="${itemUrl(g.id)}" target="_blank" rel="noreferrer">Wikibase item ${g.id}</a></p>
  </header>`;
}

function render(model) {
  state.gallery = model.gallery.map((ad) => ({ img: ad.img, block: ad.block, cap: adCaption(model, ad), title: model.docs.get(ad.doc)?.label || "", doc: ad.doc, url: model.docs.get(ad.doc)?.url || "" }));
  $("detail").innerHTML = `${headHTML(model)}<section class="time">${timelineHTML(model)}</section>${undatedHTML(model)}${staffHTML(model)}${galleryHTML(model)}`;
  layout();
}

async function showGroup(group) {
  const token = ++state.token;
  const detail = $("detail");
  if (!state.cache.has(group.id)) detail.innerHTML = `<div class="loading"><img src="assets/record.svg" alt="" /><p>Asking the wikibase about ${esc(group.label)}…</p></div>`;
  try {
    // Stepping quickly along the street: with live queries, only ask about the shrine the reader stops on.
    if (!state.built && !state.cache.has(group.id)) { await pause(350); if (token !== state.token) return; }
    const model = await loadGroup(group);
    if (token !== state.token) return;
    if (model.portraits === "pending") {
      const job = loadPortraits(model).catch(() => 0);
      const quick = await Promise.race([job, new Promise((r) => setTimeout(() => r("late"), 900))]);
      if (token !== state.token) return;
      render(model);
      if (quick === "late") job.then((found) => { if (found && token === state.token) render(model); });
    } else render(model);
    window.scrollTo({ top: 0 });
  } catch (err) {
    if (token !== state.token) return;
    detail.innerHTML = `<div class="loading"><p>The wikibase did not answer (${esc(err.message)}).</p><button type="button" id="retry">Try again</button></div>`;
    $("retry").onclick = () => showGroup(group);
  }
}

// Two columns either side of the line. Each entry goes to the shorter side, never above the one before it.
function layout() {
  const tl = $("tl");
  if (!tl) return;
  const narrow = tl.clientWidth < 720;
  tl.classList.toggle("flow", narrow);
  if (narrow) { for (const el of tl.children) el.style.top = ""; tl.style.height = ""; return; }
  let L = 0, R = 0, prev = -40;
  for (const el of tl.children) {
    if (el.hidden) continue;
    if (el.classList.contains("yr") || el.classList.contains("fold")) {
      const y = el.classList.contains("first") ? 0 : Math.max(L, R, prev + 30) + (el.classList.contains("yr") ? 34 : 10);
      el.style.top = `${y}px`;
      L = R = y + (el.classList.contains("first") ? 0 : el.offsetHeight + (el.classList.contains("yr") ? 22 : 12));
      prev = y;
      continue;
    }
    const right = R <= L;
    el.classList.toggle("r", right);
    el.classList.toggle("l", !right);
    const y = Math.max(right ? R : L, prev + 46);
    el.style.top = `${y}px`;
    if (right) R = y + el.offsetHeight + 26; else L = y + el.offsetHeight + 26;
    prev = y;
  }
  tl.style.height = `${Math.max(L, R) + 10}px`;
}

// ---------- lightbox ----------

function openLightbox(i, single) {
  const lb = $("lightbox");
  state.lbSingle = single || null;
  state.lb = i;
  const it = single || state.gallery[i];
  $("lbImg").src = it.img;
  $("lbImg").alt = it.title || "";
  const links = [it.doc && `<a href="${itemUrl(it.doc)}" target="_blank" rel="noreferrer">Wikibase record</a>`, it.url && `<a href="${esc(it.url)}" target="_blank" rel="noreferrer">Newspaper page</a>`].filter(Boolean).join(" · ");
  $("lbCap").innerHTML = `<strong>${esc(it.title || "")}</strong><span>${esc(it.cap || "")}</span><span>${links}</span>`;
  const many = !single && state.gallery.length > 1;
  $("lbPrev").hidden = $("lbNext").hidden = !many;
  if (!lb.open) lb.showModal();
}
const lbStep = (d) => { const n = state.gallery.length; if (n && !state.lbSingle) openLightbox((state.lb + d + n) % n); };

// ---------- wiring ----------

// Grab the street with the mouse and pull it sideways; it coasts a little when let go. Touch and trackpad
// scroll natively. A pull of more than a few pixels is a drag, not a click on a building.
let dragged = false;
function dragScroll(strip) {
  let startX = 0, startLeft = 0, down = false, lastX = 0, lastT = 0, speed = 0, coast = 0;
  strip.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    cancelAnimationFrame(coast);
    down = true; dragged = false; speed = 0;
    startX = lastX = e.clientX; startLeft = strip.scrollLeft; lastT = e.timeStamp;
  });
  window.addEventListener("pointermove", (e) => {
    if (!down) return;
    const dx = e.clientX - startX;
    if (!dragged && Math.abs(dx) < 5) return;
    if (!dragged) { dragged = true; strip.classList.add("grabbing"); }
    strip.scrollLeft = startLeft - dx;
    const dt = e.timeStamp - lastT;
    if (dt > 0) speed = 0.7 * speed + 0.3 * ((lastX - e.clientX) / dt);
    lastX = e.clientX; lastT = e.timeStamp;
    e.preventDefault();
  });
  const release = (e) => {
    if (!down) return;
    down = false;
    if (!dragged) return;
    if (e.timeStamp - lastT > 80) speed = 0;
    let v = Math.max(-45, Math.min(45, speed * 16)), left = strip.scrollLeft;   // coasts 750px at most
    const glide = () => {
      if (Math.abs(v) < 0.4) { strip.classList.remove("grabbing"); return; }
      left += v; strip.scrollLeft = left; v *= 0.94;
      coast = requestAnimationFrame(glide);
    };
    glide();
    // a release outside the strip sends no click, so clear the flag for the next real click
    if (!strip.contains(e.target)) dragged = false; else setTimeout(() => { dragged = false; }, 0);
  };
  window.addEventListener("pointerup", release);
  window.addEventListener("pointercancel", release);
  strip.addEventListener("dragstart", (e) => e.preventDefault());
}

function wire() {
  $("strip").addEventListener("click", (e) => {
    if (dragged) { dragged = false; return; }
    const b = e.target.closest(".bldg");
    if (b) select(state.byMember.get(b.dataset.id), { scroll: true });
  });
  dragScroll($("strip"));
  $("prev").onclick = () => step(-1);
  $("next").onclick = () => step(1);
  document.addEventListener("keydown", (e) => {
    if (e.target.matches("input, textarea")) return;
    if ($("lightbox").open) { if (e.key === "ArrowLeft") lbStep(-1); if (e.key === "ArrowRight") lbStep(1); return; }
    if (e.key === "ArrowLeft") step(-1);
    if (e.key === "ArrowRight") step(1);
  });
  $("find").addEventListener("change", (e) => {
    const q = e.target.value.trim().toLowerCase();
    if (!q) return;
    const all = [...state.shrines.values()];
    const hit = all.find((s) => s.label.toLowerCase() === q) || all.find((s) => [...s.aliases].some((a) => a.toLowerCase() === q)) || all.find((s) => s.label.toLowerCase().includes(q));
    if (hit) { select(state.byMember.get(hit.id)); e.target.value = ""; e.target.blur(); }
  });
  $("detail").addEventListener("click", (e) => {
    const ad = e.target.closest("[data-ad]");
    if (ad) return openLightbox(+ad.dataset.ad);
    const clip = e.target.closest(".clip");
    if (clip) {
      const i = state.gallery.findIndex((g) => g.block === clip.dataset.block);
      return i >= 0 ? openLightbox(i) : openLightbox(0, { img: clip.dataset.img || clip.querySelector("img").src, title: clip.dataset.cap || "", cap: "" });
    }
    const show = e.target.closest(".showmore");
    if (show) {
      show.nextElementSibling.hidden = false;
      show.remove();
      return layout();
    }
    const more = e.target.closest("[data-unfold]");
    if (more) {
      for (const el of document.querySelectorAll(`#tl .ev.extra[data-year="${more.dataset.unfold}"]`)) el.hidden = false;
      more.closest(".fold").remove();
      return layout();
    }
    const dec = e.target.closest("[data-decade]");
    if (dec) {
      const target = [...document.querySelectorAll("#tl .yr")].find((y) => +y.dataset.year >= +dec.dataset.decade);
      if (target) window.scrollTo({ top: target.getBoundingClientRect().top + window.scrollY - $("street").offsetHeight - 50, behavior: "smooth" });
    }
  });
  $("detail").addEventListener("toggle", layout, true);
  document.addEventListener("error", (e) => { if (e.target.tagName === "IMG" && e.target.closest("#detail")) { (e.target.closest(".clip, .ad") || e.target).remove(); layout(); } }, true);
  let timer;
  new ResizeObserver(() => { clearTimeout(timer); timer = setTimeout(layout, 80); }).observe($("detail"));
  const street = $("street");
  new ResizeObserver(() => document.documentElement.style.setProperty("--street", `${street.offsetHeight}px`)).observe(street);
  window.addEventListener("scroll", () => {
    if (window.scrollY > 420) street.classList.add("compact");
    else if (window.scrollY < 80) street.classList.remove("compact");
  }, { passive: true });
  $("lbClose").onclick = () => $("lightbox").close();
  $("lbPrev").onclick = () => lbStep(-1);
  $("lbNext").onclick = () => lbStep(1);
  $("lightbox").addEventListener("click", (e) => { if (e.target === $("lightbox")) $("lightbox").close(); });
  $("aboutButton").onclick = () => $("about").showModal();
  $("closeAbout").onclick = () => $("about").close();
  $("about").addEventListener("click", (e) => { if (e.target === $("about")) $("about").close(); });
  window.addEventListener("hashchange", () => { const g = state.byMember.get(location.hash.slice(1)); if (g && g !== state.active) select(g); });
}

async function main() {
  wire();
  try {
    await loadIndex();
  } catch (err) {
    $("stripStatus").textContent = `The wikibase did not answer (${err.message}). Reload to try again.`;
    return;
  }
  renderStrip();
  $("dataNote").textContent = state.built ? `as it stood on ${fmtDate(parseTime(state.built, 11))}` : "queried live with SPARQL";
  // Start on the linked shrine, else the one with the most dated entries.
  select(state.byMember.get(location.hash.slice(1)) || state.groups[0], { scroll: false });
  $("strip").querySelector(".on")?.scrollIntoView({ inline: "center", block: "nearest" });
}

main();
