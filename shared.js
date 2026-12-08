// Pure helpers used by both the page (app.js) and the build step (build.mjs).

export const ENTITY = "http://base.semlab.io/entity/";
export const INDEX_QUERIES = ["shrines", "aliases", "succession", "counts", "adCounts"];
export const GROUP_QUERIES = ["incoming", "outgoing", "quals", "refs", "entities", "events", "eventEntities", "ads", "docs"];

// SPARQL JSON results -> plain rows, with wikibase item URIs cut down to their Q ids.
export function toRows(json) {
  return json.results.bindings.map((b) => {
    const row = {};
    for (const k in b) row[k] = b[k].value.startsWith(ENTITY) ? b[k].value.slice(ENTITY.length) : b[k].value;
    return row;
  });
}

// The row of buildings: every shrine, with shrines that are one building under several names grouped
// together ("succeeded by" / "preceded by"), most dated records first.
export function buildIndex(R) {
  const S = new Map();
  for (const r of R.shrines) {
    const s = S.get(r.s) || { id: r.s, label: r.label, desc: r.desc || "", addr: new Set(), start: null, end: null, aliases: new Set(), stmts: 0, dated: 0, ads: 0 };
    if (r.addr) s.addr.add(r.addr);
    if (r.start) s.start = s.start ?? +r.start.slice(0, 4);
    if (r.end) s.end = s.end ?? +r.end.slice(0, 4);
    S.set(r.s, s);
  }
  for (const r of R.aliases) S.get(r.s)?.aliases.add(r.alt);
  for (const r of R.counts) if (S.has(r.s)) Object.assign(S.get(r.s), { stmts: +r.stmts, dated: +r.dated });
  for (const r of R.adCounts) if (S.has(r.s)) S.get(r.s).ads = +r.ads;

  const parent = new Map([...S.keys()].map((k) => [k, k]));
  const find = (k) => (parent.get(k) === k ? k : (parent.set(k, find(parent.get(k))), parent.get(k)));
  const hasSuccessor = new Set();
  for (const r of R.succession) {
    if (!S.has(r.a) || !S.has(r.b)) continue;
    parent.set(find(r.a), find(r.b));
    hasSuccessor.add(r.a);
  }
  const buckets = new Map();
  for (const k of S.keys()) (buckets.get(find(k)) || buckets.set(find(k), []).get(find(k))).push(S.get(k));
  const groups = [...buckets.values()].map((members) => {
    members.sort((a, b) => hasSuccessor.has(a.id) - hasSuccessor.has(b.id) || b.stmts - a.stmts || a.id.localeCompare(b.id));
    const main = members[0];
    const sum = (f) => members.reduce((n, m) => n + m[f], 0);
    return { id: main.id, label: main.label, members, ids: members.map((m) => m.id), dated: sum("dated"), stmts: sum("stmts"), ads: sum("ads") };
  });
  groups.sort((a, b) => b.dated - a.dated || b.stmts - a.stmts || a.label.localeCompare(b.label));
  const byMember = new Map();
  for (const g of groups) for (const m of g.members) byMember.set(m.id, g);
  return { shrines: S, groups, byMember };
}
