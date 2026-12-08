// Vague street-front silhouettes, one per shrine. The shape is drawn from the item id, so a shrine always
// gets the same building; the name only nudges the type (a theatre gets a marquee, a ballroom a wide hall).

function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const n = (v) => Math.round(v * 10) / 10;
const rect = (x, y, w, h, cls = "b", rx = 0) => `<rect class="${cls}" x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}"${rx ? ` rx="${n(rx)}"` : ""}/>`;
const poly = (pts, cls = "b") => `<polygon class="${cls}" points="${pts.map((p) => p.map(n).join(",")).join(" ")}"/>`;

function typeOf(name, r) {
  const s = name.toLowerCase();
  if (/theat|paramount|apollo|\bfox\b|loew|regent|academy|cinema/.test(s)) return "theater";
  if (/ballroom|palace|manor|hall|armory|elks|central|casino|garden|college|museum|center|centre|church|school|library|park|aquarium|plaza/.test(s)) return "hall";
  const roll = r();
  return roll < 0.4 ? "brownstone" : roll < 0.75 ? "bar" : "tenement";
}

export function buildingSVG(id, name) {
  const r = rng(hash(id));
  const pick = (a, b) => a + Math.floor(r() * (b - a + 1));
  const type = typeOf(name, r);
  const H = 176;
  const spec = {
    theater: { W: pick(128, 152), bh: pick(112, 130), floors: 2, cols: pick(4, 5), gh: 40 },
    hall: { W: pick(116, 144), bh: pick(92, 116), floors: pick(1, 2), cols: pick(4, 5), gh: 36 },
    bar: { W: pick(88, 106), bh: pick(72, 92), floors: pick(1, 2), cols: 3, gh: 34 },
    tenement: { W: pick(80, 92), bh: pick(128, 148), floors: pick(4, 5), cols: 3, gh: 34 },
    brownstone: { W: pick(82, 96), bh: pick(106, 128), floors: 3, cols: 3, gh: 36 },
  }[type];
  const { W, bh, floors, cols, gh } = spec;
  const x0 = 10, x1 = W - 10, bw = x1 - x0, top = H - bh;
  const body = [rect(x0, top, bw, bh)];
  const win = [];

  // upper floors
  const upTop = top + 12, fh = (bh - gh - 12) / floors;
  const ww = Math.min(15, bw / cols - 9), wh = Math.min(24, fh - 9);
  const arched = type === "hall" || (type === "brownstone" && r() < 0.5);
  for (let f = 0; f < floors; f++) {
    for (let c = 0; c < cols; c++) {
      const x = x0 + (bw / cols) * (c + 0.5) - ww / 2, y = upTop + fh * f + (fh - wh) / 2;
      win.push(rect(x, y, ww, wh, r() < 0.22 ? "w dim" : "w", arched ? ww / 2 : 1));
    }
  }

  // street level: door, shop window, awning
  const doorLeft = r() < 0.5;
  const dx = doorLeft ? x0 + 9 : x1 - 23;
  win.push(rect(dx, H - 27, 14, 27, "w", 1));
  const sx = doorLeft ? dx + 22 : x0 + 9, sw = bw - 22 - 18;
  win.push(rect(sx, H - 27, sw, 17, "w", 1));
  if (type === "bar" || type === "brownstone" || type === "tenement") {
    body.push(poly([[x0 - 5, H - gh + 12], [x1 + 5, H - gh + 12], [x1, H - gh + 3], [x0, H - gh + 3]]));
  }

  // roofline
  if (type === "brownstone" || type === "tenement") {
    body.push(rect(x0 - 4, top - 5, bw + 8, 7), rect(x0 - 2, top + 2, bw + 4, 3));
  }
  if (type === "brownstone") {
    const sxs = doorLeft ? x0 - 6 : x1 - 16;
    body.push(rect(sxs, H - 8, 22, 8), rect(sxs + (doorLeft ? 4 : 0), H - 15, 18, 7));
    if (r() < 0.6) body.push(rect(x0 + pick(6, 20), top - 16, 9, 12));
  }
  if (type === "tenement") {
    const tx = x0 + pick(8, bw - 34);
    body.push(rect(tx, top - 32, 24, 17, "b", 2), poly([[tx - 2, top - 32], [tx + 12, top - 41], [tx + 26, top - 32]]), rect(tx + 2, top - 15, 2.5, 11), rect(tx + 19.5, top - 15, 2.5, 11));
  }
  if (type === "bar") {
    body.push(rect(x0 - 2, top - 3, bw + 4, 5));
    const side = r() < 0.5 ? x1 : x0 - 14;
    body.push(rect(side, top + 16, 14, 3), rect(side + 2, top + 19, 10, 22, "b", 2));
    win.push(rect(side + 4, top + 22, 6, 16, "w", 1));
    if (r() < 0.5) body.push(rect(x1 - pick(18, 30), top - 14, 8, 12));
  }
  if (type === "hall") {
    body.push(rect(x0 - 3, top - 4, bw + 6, 6), rect(x0 + bw * 0.24, top - 12, bw * 0.52, 9), rect(x0 + bw * 0.38, top - 19, bw * 0.24, 8));
    if (r() < 0.6) body.push(rect(x0 + bw / 2 - 1, top - 40, 2, 22), poly([[x0 + bw / 2 + 1, top - 40], [x0 + bw / 2 + 15, top - 35], [x0 + bw / 2 + 1, top - 30]]));
    body.push(poly([[x0 - 5, H - gh + 11], [x1 + 5, H - gh + 11], [x1, H - gh + 3], [x0, H - gh + 3]]));
  }
  if (type === "theater") {
    body.push(rect(x0 - 3, top - 4, bw + 6, 6), poly([[x0 + bw * 0.2, top - 4], [x0 + bw / 2, top - 22], [x0 + bw * 0.8, top - 4]]));
    const bx = r() < 0.5 ? x0 + 4 : x1 - 16;
    body.push(rect(bx, top - 30, 12, 78, "b", 2));
    for (let i = 0; i < 5; i++) win.push(rect(bx + 3, top - 25 + i * 14, 6, 9, "w", 1));
    body.push(rect(x0 - 8, H - gh - 4, bw + 16, 15, "b", 2));
    for (let i = 0; i < Math.floor((bw + 8) / 9); i++) win.push(`<circle class="w" cx="${n(x0 - 3 + i * 9)}" cy="${n(H - gh + 3.5)}" r="1.9"/>`);
  }

  return `<svg class="house" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true">${body.join("")}${win.join("")}</svg>`;
}
