// Phase 10 diagnostic: islet (ringed bullseye) land vs region coverage.
const modPath = process.argv[2];
const { getWorldB, WORLD_W, WORLD_H, SCALE, ISLET_IMG } = await import(modPath);
const w = getWorldB();

const CX = ISLET_IMG.cx * SCALE, CY = ISLET_IMG.cy * SCALE;

function inRing(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const xi = ring[i], yi = ring[i + 1], xj = ring[j], yj = ring[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// parse a region d-string into polygon cycles
function parseD(d) {
  const cycles = [];
  for (const sub of d.split("M")) {
    if (!sub.trim()) continue;
    const body = sub.replace(/Z/g, "");
    const pts = [];
    for (const pair of body.split("L")) {
      const [x, y] = pair.trim().split(/\s+/).map(Number);
      if (Number.isFinite(x) && Number.isFinite(y)) pts.push([x, y]);
    }
    if (pts.length >= 3) cycles.push(pts.flat());
  }
  return cycles;
}

const regionRings = w.regions.map((r) => ({ id: r.id, cycles: parseD(r.d) }));
function inPoly(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const xi = ring[i], yi = ring[i + 1], xj = ring[j], yj = ring[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function regionAt(x, y) {
  for (const r of regionRings) {
    let cnt = 0;
    for (const c of r.cycles) if (inPoly(c, x, y)) cnt++;
    if (cnt % 2 === 1) return r.id;
  }
  return null;
}
const isLand = (x, y) => inRing(w.mainRing, x, y) || w.islands.some((i) => inRing(i, x, y));

// which island ring contains the islet centre?
const islandIdx = w.islands.findIndex((i) => inRing(i, CX, CY));
const isl = islandIdx >= 0 ? w.islands[islandIdx] : null;
const ibb = isl ? (() => { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (let i = 0; i < isl.length; i += 2) { x0 = Math.min(x0, isl[i]); x1 = Math.max(x1, isl[i]); y0 = Math.min(y0, isl[i + 1]); y1 = Math.max(y1, isl[i + 1]); } return [Math.round(x0), Math.round(y0), Math.round(x1), Math.round(y1)]; })() : null;

// radial probe: for each direction, find the max land radius and max region radius
const DIRS = 72;
const out = { centre: [CX, CY], islandIdx, islandBBox: ibb, islandVerts: isl ? isl.length / 2 : 0,
  decoRingRadiiImg: ISLET_IMG.r, decoRingRadiiWorld: ISLET_IMG.r.map((r) => r * SCALE),
  rays: [], landOnlyBands: 0, landTotal: 0, regionTotal: 0 };

let samplesNoRegionButLand = 0, samplesLand = 0, samplesRegion = 0;
const bandNoRegion = [];
for (let d = 0; d < DIRS; d++) {
  const a = (d / DIRS) * Math.PI * 2;
  const c = Math.cos(a), s = Math.sin(a);
  let maxLand = -1, maxRegion = -1;
  const gaps = [];
  let prevLand = false, prevRegion = false;
  for (let r = 0; r <= 140; r += 1) {
    const x = CX + c * r, y = CY + s * r;
    const land = isLand(x, y);
    const reg = land ? regionAt(x, y) : null;
    samplesLand += land ? 1 : 0; if (land) samplesLand = samplesLand; // noop keep counters simple
    if (land) maxLand = r;
    if (reg) maxRegion = r;
    if (r === 0 || true) { /* count below */ }
    if (land) { samplesLand++; if (reg) samplesRegion++; else { samplesNoRegionButLand++; if (gaps.length < 3) gaps.push(r); } }
    prevLand = land; prevRegion = !!reg;
  }
  out.rays.push({ dir: d, maxLand, maxRegion, gapRadii: gaps });
}

// per-radius summary table (r=0..130 step 5): fraction of directions that are land / region
const table = [];
for (let r = 0; r <= 130; r += 5) {
  let land = 0, reg = 0;
  for (let d = 0; d < DIRS; d++) {
    const a = (d / DIRS) * Math.PI * 2;
    const x = CX + Math.cos(a) * r, y = CY + Math.sin(a) * r;
    if (isLand(x, y)) { land++; if (regionAt(x, y)) reg++; }
  }
  table.push({ r, landPct: Math.round((100 * land) / DIRS), regionPct: Math.round((100 * reg) / DIRS) });
}

console.log(JSON.stringify({
  centre: out.centre, islandIdx: out.islandIdx, islandBBox: out.islandBBox, islandVerts: out.islandVerts,
  ringRadiiWorld: out.decoRingRadiiWorld,
  radial: { landSamples: samplesLand, regionSamples: samplesRegion, landNoRegion: samplesNoRegionButLand },
  table,
  // outermost radii per direction (compact)
  maxLandRange: [Math.min(...out.rays.map(r=>r.maxLand)), Math.max(...out.rays.map(r=>r.maxLand))],
  maxRegionRange: [Math.min(...out.rays.map(r=>r.maxRegion)), Math.max(...out.rays.map(r=>r.maxRegion))],
  raysWithLandGaps: out.rays.filter(r => r.gapRadii.length).slice(0, 10),
}, null, 1));
