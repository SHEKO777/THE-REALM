// Phase 9 BEFORE/AFTER geography metrics — run against compiled worldB.js
const modPath = process.argv[2];
const { getWorldB, WORLD_W, WORLD_H, SCALE, VOID_IMG } = await import(modPath);
const w = getWorldB();

const bbox = (ring) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < ring.length; i += 2) {
    if (ring[i] < x0) x0 = ring[i];
    if (ring[i] > x1) x1 = ring[i];
    if (ring[i + 1] < y0) y0 = ring[i + 1];
    if (ring[i + 1] > y1) y1 = ring[i + 1];
  }
  return [x0, y0, x1, y1];
};

const mainBB = bbox(w.mainRing);
const islBBs = w.islands.map(bbox);
const landBB = [
  Math.min(mainBB[0], ...islBBs.map((b) => b[0])),
  Math.min(mainBB[1], ...islBBs.map((b) => b[1])),
  Math.max(mainBB[2], ...islBBs.map((b) => b[2])),
  Math.max(mainBB[3], ...islBBs.map((b) => b[3])),
];
const voidBB = bbox(w.holes[0]);

console.log(JSON.stringify({
  WORLD_W, WORLD_H, SCALE,
  landBBox: landBB.map((v) => Math.round(v * 100) / 100),
  mainRingBBox: mainBB.map((v) => Math.round(v * 100) / 100),
  voidBBox: voidBB.map((v) => Math.round(v * 100) / 100),
  voidCenter: [VOID_IMG.cx * SCALE, VOID_IMG.cy * SCALE],
  landArea: Math.round(w.landArea),
  regions: w.regions.length,
  islands: w.islands.length,
  holes: w.holes.length,
  mainRingVerts: w.mainRing.length / 2,
  metrics: w.metrics,
  decorations: Object.fromEntries(
    Object.entries(w.decorations).map(([k, v]) => [k, Array.isArray(v) ? v.length : typeof v])
  ),
}, null, 2));
