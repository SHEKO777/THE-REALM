// Standalone geometry validation for Version B (run against compiled worldB.js)
import { readFileSync } from "node:fs";

const modPath = process.argv[2];
const { getWorldB, WORLD_W, WORLD_H, SCALE, VOID_IMG, ISLET_IMG } = await import(modPath);

const t0 = Date.now();
const w = getWorldB();
const buildMs = Date.now() - t0;

// --- parse region d-strings into cycle polygon lists ---
function parseD(d) {
  const cycles = [];
  for (const sub of d.split("M")) {
    if (!sub.trim()) continue;
    const body = sub.replace(/Z$/, "");
    const pts = [];
    for (const pair of body.split("L")) {
      const [x, y] = pair.trim().split(/\s+/).map(Number);
      if (Number.isFinite(x) && Number.isFinite(y)) pts.push([x, y]);
    }
    if (pts.length >= 3) cycles.push(pts);
  }
  return cycles;
}
function inCycles(cycles, x, y) {
  let inside = false;
  for (const c of cycles) {
    for (let i = 0, j = c.length - 1; i < c.length; j = i++) {
      const [xi, yi] = c[i];
      const [xj, yj] = c[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}
function inRing(ring, x, y) {
  let inside = false;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[i * 2], yi = ring[i * 2 + 1];
    const xj = ring[j * 2], yj = ring[j * 2 + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

console.log("=== METRICS ===");
console.log(JSON.stringify(w.metrics, null, 2));
console.log("build wall ms:", buildMs);
console.log("landArea:", Math.round(w.landArea), "world units^2");
console.log("mainRing verts:", w.mainRing.length / 2, "holes:", w.holes.map((h) => h.length / 2).join(","), "islands:", w.islands.length);

const regions = w.regions.map((r) => ({ ...r, cycles: parseD(r.d) }));

// --- region bbox grid for fast membership counting ---
const G = 200;
const grid = new Map();
const gk = (a, b) => a * 10000 + b;
for (let ri = 0; ri < regions.length; ri++) {
  const r = regions[ri];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const c of r.cycles) for (const [x, y] of c) {
    if (x < x0) x0 = x; if (y < y0) y0 = y;
    if (x > x1) x1 = x; if (y > y1) y1 = y;
  }
  r.bbox = [x0, y0, x1, y1];
  for (let gx = Math.floor(x0 / G); gx <= Math.floor(x1 / G); gx++)
    for (let gy = Math.floor(y0 / G); gy <= Math.floor(y1 / G); gy++) {
      const k = gk(gx, gy);
      const b = grid.get(k);
      if (b) b.push(ri); else grid.set(k, [ri]);
    }
}
function hits(x, y) {
  const out = [];
  const b = grid.get(gk(Math.floor(x / G), Math.floor(y / G)));
  if (!b) return out;
  for (const ri of b) {
    const r = regions[ri];
    if (x < r.bbox[0] || x > r.bbox[2] || y < r.bbox[1] || y > r.bbox[3]) continue;
    if (inCycles(r.cycles, x, y)) out.push(ri);
  }
  return out;
}

function signedArea(ring) {
  let a = 0;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) a += ring[j * 2] * ring[i * 2 + 1] - ring[i * 2] * ring[j * 2 + 1];
  return a / 2;
}
function centroid(ring) {
  let x = 0, y = 0;
  const n = ring.length / 2;
  for (let i = 0; i < n; i++) { x += ring[i * 2]; y += ring[i * 2 + 1]; }
  return [x / n, y / n];
}

// --- land predicate (rings) ---
const isLand = (x, y) => {
  if (inRing(w.mainRing, x, y)) {
    for (const h of w.holes) if (inRing(h, x, y)) return false;
    return true;
  }
  for (const isl of w.islands) if (inRing(isl, x, y)) return true;
  return false;
};
const inVoid = (x, y) => inRing(w.holes[0], x, y);

// --- deterministic PRNG for sampling ---
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

console.log("=== COVERAGE (20,000 land samples: must be covered exactly once) ===");
{
  const rnd = mulberry32(42);
  let covered0 = 0, covered1 = 0, covered2 = 0, landN = 0;
  const misses = [];
  let guard = 0;
  while (landN < 20000 && guard++ < 4000000) {
    const x = rnd() * WORLD_W, y = rnd() * WORLD_H;
    if (!isLand(x, y) || inVoid(x, y)) continue;
    landN++;
    const n = hits(x, y).length;
    if (n === 0) { covered0++; if (misses.length < 5) misses.push([x, y]); }
    else if (n === 1) covered1++;
    else covered2++;
  }
  console.log(`land samples: ${landN} | 0-cover: ${covered0} | 1-cover: ${covered1} | 2+-cover: ${covered2}`);
  if (misses.length) console.log("miss examples:", JSON.stringify(misses));
}

console.log("=== SEA + VOID (must never be covered) ===");
{
  const rnd = mulberry32(43);
  let seaN = 0, seaHit = 0, voidN = 0, voidHit = 0;
  let guard = 0;
  while (seaN < 4000 && guard++ < 4000000) {
    const x = rnd() * WORLD_W, y = rnd() * WORLD_H;
    if (inVoid(x, y)) { voidN++; if (hits(x, y).length) voidHit++; continue; }
    if (isLand(x, y)) continue;
    seaN++;
    if (hits(x, y).length) seaHit++;
  }
  console.log(`sea samples: ${seaN} | wrongly covered: ${seaHit} | void samples: ${voidN} | wrongly covered: ${voidHit}`);
}

console.log("=== HOLE STRUCTURE + VOID ALIGNMENT ===");
{
  if (w.holes.length !== 5) throw new Error(`expected 5 holes (Void + 4 lakes), got ${w.holes.length}`);
  // Void hole must sit exactly under the portal decoration centre.
  const vx = VOID_IMG.cx * SCALE, vy = VOID_IMG.cy * SCALE;
  if (!inRing(w.holes[0], vx, vy)) throw new Error("VOID centre is NOT inside the traced Void hole");
  // Traced Void hole area vs the portal rim disc (r=160 img) — should be close.
  const voidArea = Math.abs(signedArea(w.holes[0]));
  const rimDisc = Math.PI * Math.pow(160 * SCALE, 2);
  console.log(`Void hole area ${Math.round(voidArea)} vs rim disc ${Math.round(rimDisc)} | ratio ${(voidArea / rimDisc).toFixed(3)}`);
  // ISLET decoration centre must be inside some island (the ringed islet).
  const ix = ISLET_IMG.cx * SCALE, iy = ISLET_IMG.cy * SCALE;
  const onIsland = w.islands.some((isl) => inRing(isl, ix, iy));
  if (!onIsland) throw new Error("ISLET centre is NOT inside any traced island");
  // Every lake hole must be strictly inside the main ring.
  for (let i = 1; i < w.holes.length; i++) {
    const c = centroid(w.holes[i]);
    if (!inRing(w.mainRing, c[0], c[1])) throw new Error(`lake hole ${i} centroid outside main ring`);
  }
  console.log("hole structure OK: Void aligned, islet on land, 4 lakes inside mainland");
}

console.log("=== AREA CONSERVATION ===");
{
  const regionAreaSum = regions.reduce((s, r) => s + r.area, 0);
  console.log(`sum(region areas): ${Math.round(regionAreaSum)} vs landArea ${Math.round(w.landArea)} | delta: ${(100 * Math.abs(regionAreaSum - w.landArea) / w.landArea).toFixed(4)}%`);
}

console.log("=== AREA DISTRIBUTION ===");
{
  const a = regions.map((r) => r.area).sort((x, y) => x - y);
  const q = (p) => Math.round(a[Math.floor(p * (a.length - 1))]);
  console.log(`min ${Math.round(a[0])} p1 ${q(0.01)} p50 ${q(0.5)} p99 ${q(0.99)} max ${Math.round(a[a.length - 1])}`);
  console.log(`regions < 50 units^2: ${a.filter((v) => v < 50).length} | > 8000: ${a.filter((v) => v > 8000).length}`);
}

console.log("=== DETERMINISM (re-import in child process) ===");
