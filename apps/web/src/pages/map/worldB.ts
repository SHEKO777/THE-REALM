/**
 * Version B world — geography traced from the reference fantasy map.
 *
 * Source of truth: the attached reference image (1939x1185 px). The
 * coastline, Void, inland lakes and every island were AUTO-TRACED from that
 * image at 1px fidelity (classifier -> morphology -> pixel-contour chaining ->
 * Douglas-Peucker) and embedded in `worldBTraced.ts` as flat rings already
 * scaled by SCALE (=2) into world units, so geography, proportions and
 * landmark positions match the reference rather than any invention.
 *
 * Pipeline (deterministic, computed once per app session and memoized):
 *   1. traced rings  -> densified coastline polylines (already smooth from
 *      the pixel trace — no Chaikin, which would shift the coastline)
 *   2. land polygons -> ear-clipped triangulation (exact cover of land,
 *      with the central Void and the four inland lakes keyed out as holes)
 *   3. seeds         -> 4,000 blue-noise points sampled ON LAND only
 *      (deterministic PRNG, grid minimum separation) — Phase 10 count over
 *      the traced landmass. Phase 12 adds 3,482 more seeds over the new
 *      expansion polygons only (see the Phase 12 note below)
 *   4. cells         -> exact Voronoi via half-plane clipping bounded by the
 *      world rect — the same construction as the verified Phase 7 cells
 *   5. coastal clip  -> cell ∩ land computed as the union of convex
 *      cell∩triangle pieces; shared piece edges cancel (directed pairs),
 *      the remaining edges stitch into exact region boundary cycles
 *      (outer rings + holes) — no gaps and no overlaps by construction
 *   6. color         -> nearest realm capital + per-region shade variants +
 *      deterministic scatter, reproducing the reference's political mosaic
 *
 * Region ids: `region-0` … `region-3999` (traced land, seed order — Phase
 * 10) and `region-4000` … `region-7481` (Phase 12 expansion land) — stable
 * across reloads. These are PRESENTATION ids only: the server keeps its own
 * 5-homeland / 256x256 grid model (`startRegionIndex`), which is untouched.
 *
 * Phase 12 (expansion, see docs/PROGRESS_MAP_PHASE12.md): four authored coast
 * chains (EXT_B in worldBTraced.ts) are attached to the existing coastline —
 * north, south (the lagoon is a NOTCH of the land boundary, so the southern
 * islet + rocks stay separate islands surrounded by water) and a west lobe —
 * bringing the playable boundary out to ~1650 wu from the Void centre on the
 * short bearings (32-ray spread 61.7% -> 7.87%). The 4,000 traced regions
 * are byte-identical (FNV-1a over id:d:color = 3543538630); all new geometry
 * is deterministic and flows through the same clip/stitch/triangulate path.
 */

export type Pt = { x: number; y: number };

/** Reference image pixels -> world units. */
export const SCALE = 2;
export const IMG_W = 1939;
export const IMG_H = 1185;
export const WORLD_W = IMG_W * SCALE; // 3878
export const WORLD_H = IMG_H * SCALE; // 2370

/** Phase 12: playable-world vertical bounds after the expansion. X is
 *  unchanged (0..WORLD_W — the new coasts stay inside it). The traced map's
 *  own rect stays 0..WORLD_H (all legacy constants below keep using it);
 *  these extended bounds are what the camera/sea/minimap must cover now
 *  that the north coast reaches y≈-562 and the south coast y≈2851.
 *  Values are asserted against the real generated bbox in the build (see
 *  `ext.bbox`). */
export const WORLD_MIN_Y = -580;
export const WORLD_MAX_Y = 2870;
export const WORLD_SPAN_H = WORLD_MAX_Y - WORLD_MIN_Y; // 3450

const SEED = 20261016;
/** Phase 10: exactly 4,000 selectable land regions (restored from the Phase 9
 *  value of 1,500). Only the SUBDIVISION COUNT changes — the same traced
 *  landmass is divided into more, smaller Voronoi cells over the SAME world.
 *  World size, coastline, Void, land area and camera parameters are untouched
 *  (verified: identical WORLD_W/H, landBBox, mainRingBBox, voidBBox,
 *  landArea and fit viewBox before/after — see docs/qa/map-phase10). */
const REGION_COUNT = 4000;
/** Max coastline segment after densification (world units). */
const COAST_STEP = 26;

// ---------------------------------------------------------------------------
// Traced geography: the auto-generated `worldBTraced` module holds the big
// rings (coastline, Void + lakes, islands) already in WORLD units.
// Landmarks/decorations below are in REFERENCE IMAGE PIXELS and are scaled by
// SCALE when exported (see `decorations` in buildWorldB).
// ---------------------------------------------------------------------------

import { MAIN_B, HOLES_B, ISLANDS_B, VOID_B, EXT_B } from "./worldBTraced";
import { bboxOfRings, interiorPointOfRings, type BBox } from "./regionGeometry";

/** Central Void portal — pixel-measured geometry from the reference, shared
 *  with the auto-trace via VOID_B: dark core r 100-108, dark masonry 108-128,
 *  light masonry 128-158, outer rim 160. The centre matches HOLES_B[0], the
 *  traced Void hole, so the portal decoration sits exactly over the keyed-out
 *  region. Bands reuse portalRing's harmonics: pure geometry, so nothing
 *  distorts on zoom, pan or resize. */
export const VOID_IMG = { cx: VOID_B.cx, cy: VOID_B.cy, r: [...VOID_B.r, 160] };

/** Ringed circular islet at the reference bottom (miniature portal) — measured
 *  bullseye centre (1012,1092): brown rock arc r≈54, blue ring 37, green 24,
 *  gray core 10. It is physically part of ISLANDS_B[0] (rocks chain into it). */
export const ISLET_IMG = { cx: 1012, cy: 1092, r: [54, 37, 24, 10] };

// ---------------------------------------------------------------------------
// Terrain decoration traced from the reference (image pixels).
// ---------------------------------------------------------------------------

/** Dead-tree / root mountain structure across the dark northern land. */
const BRANCHES_IMG: { w: number; pts: number[] }[] = [
  { w: 11, pts: [830, 158, 842, 130, 848, 104, 846, 78] },
  { w: 8, pts: [846, 78, 820, 60, 790, 48, 758, 40, 726, 36, 700, 34] },
  { w: 6, pts: [790, 48, 776, 30, 768, 20] },
  { w: 7, pts: [848, 104, 818, 92, 788, 84, 756, 82] },
  { w: 5, pts: [818, 92, 806, 74, 798, 62] },
  { w: 7, pts: [846, 78, 874, 58, 906, 44, 940, 36, 976, 34, 1010, 36] },
  { w: 5, pts: [940, 36, 958, 24] },
  { w: 7, pts: [848, 104, 886, 90, 924, 82, 962, 80, 998, 84] },
  { w: 5, pts: [924, 82, 948, 66, 962, 54] },
  { w: 7, pts: [842, 130, 886, 122, 930, 120, 974, 124, 1012, 132] },
  { w: 5, pts: [930, 120, 954, 134, 978, 144] },
  { w: 7, pts: [830, 158, 798, 148, 766, 142, 736, 140, 712, 142] },
  { w: 5, pts: [798, 148, 786, 132] },
  { w: 6, pts: [842, 130, 812, 116, 788, 104, 770, 94] },
  { w: 6, pts: [848, 104, 862, 82, 870, 62] },
  { w: 6, pts: [974, 124, 1014, 116, 1052, 102, 1086, 86, 1118, 74] },
  { w: 4, pts: [1052, 102, 1066, 82] },
  { w: 4, pts: [1086, 86, 1102, 66] },
  { w: 6, pts: [1118, 74, 1156, 64, 1196, 60, 1236, 64] },
  { w: 4, pts: [1196, 60, 1216, 46] },
  { w: 6, pts: [1012, 132, 1054, 140, 1096, 146, 1136, 146] },
  { w: 4, pts: [1096, 146, 1114, 158] },
  { w: 5, pts: [1236, 64, 1268, 72, 1296, 86] },
  { w: 4, pts: [1296, 86, 1330, 96, 1364, 104] },
];

/** Phase 9 (Phase 5): the snow patches, the white snow dot and the pink
 *  border strips were REMOVED from the source data — they rendered as the
 *  unwanted white dots / pink oval dots over the land. Nothing replaced
 *  them (no dots pattern); legitimate terrain and landmarks (branches,
 *  ridge, the lavender city marker, the ringed islet) are preserved below. */

/** Brown mountain ridge crossing the inland barren plain (east). */
const RIDGE_IMG = [
  1240, 606, 1290, 612, 1340, 616, 1390, 618, 1440, 616, 1490, 610, 1540, 604,
];

/** Lavender city marker on the east lands — measured at (1677,517) r≈7.5
 *  (the previously hand-traced grey dot had no counterpart in the reference
 *  and was removed: no invented features). */
const DOTS_IMG = [{ cx: 1677, cy: 517, r: 7.5, fill: "#c7bfe6" }];

/** Cracks in the Void's black center (image pixels, relative offsets). */
const CRACKS_IMG: number[][] = [
  [964, 573, 1000, 548, 1032, 540],
  [964, 573, 932, 598, 916, 628],
  [964, 573, 986, 610, 992, 642],
  [964, 573, 922, 544, 898, 534],
  [964, 573, 946, 534, 948, 508],
  [1000, 548, 1012, 574, 1006, 598],
  [916, 628, 894, 642],
  [898, 534, 884, 554],
];

// ---------------------------------------------------------------------------
// Realm capitals: nearest-capital coloring reproduces the reference's
// contiguous political color groups (greens west, tans north, golds east…).
// ---------------------------------------------------------------------------

type Family =
  | "green"
  | "darkGreen"
  | "mint"
  | "lime"
  | "gold"
  | "cream"
  | "salmon"
  | "brown"
  | "purple"
  | "sage"
  | "blue"
  | "olive";

const PALETTE: Record<Family, string[]> = {
  green: ["#2fb452", "#2aa549", "#35c05d", "#269c44"],
  darkGreen: ["#1d6d2f", "#185c29", "#237a37"],
  mint: ["#a9ddb7", "#bde7c8", "#96d2a6"],
  lime: ["#b9de2e", "#c9ee3c", "#a7cc24"],
  gold: ["#f5c518", "#ffd514", "#e8b810", "#f2cd30"],
  cream: ["#e9e5d5", "#f2efe3", "#ddd7c3"],
  salmon: ["#d3996e", "#cb8f66", "#dda278"],
  brown: ["#6d4527", "#5c3a24", "#7c5030", "#8b5a32"],
  purple: ["#6a3f9e", "#5c3490", "#7c50af"],
  sage: ["#4c5446", "#525a4c", "#454d40"],
  blue: ["#8ab8d2", "#9cc5db", "#79abc6"],
  olive: ["#47503f", "#414a3a"],
};

const REALMS_IMG: { x: number; y: number; f: Family }[] = [
  { x: 300, y: 470, f: "green" },
  { x: 332, y: 236, f: "mint" },
  { x: 560, y: 410, f: "purple" },
  { x: 312, y: 562, f: "brown" },
  { x: 505, y: 655, f: "brown" },
  { x: 640, y: 290, f: "salmon" },
  { x: 860, y: 330, f: "mint" },
  { x: 760, y: 500, f: "green" },
  { x: 700, y: 600, f: "purple" },
  { x: 950, y: 190, f: "salmon" },
  { x: 900, y: 90, f: "sage" },
  { x: 1170, y: 320, f: "brown" },
  { x: 976, y: 402, f: "mint" },
  { x: 940, y: 760, f: "darkGreen" },
  { x: 1125, y: 660, f: "lime" },
  { x: 1130, y: 760, f: "lime" },
  { x: 820, y: 950, f: "green" },
  { x: 700, y: 820, f: "brown" },
  { x: 1400, y: 560, f: "sage" },
  { x: 1433, y: 451, f: "cream" },
  { x: 1650, y: 500, f: "gold" },
  { x: 1540, y: 660, f: "gold" },
  { x: 1700, y: 515, f: "green" },
  { x: 1492, y: 839, f: "blue" },
  { x: 1738, y: 752, f: "olive" },
  { x: 1300, y: 250, f: "salmon" },
  { x: 832, y: 682, f: "darkGreen" },
  { x: 640, y: 780, f: "lime" },
  { x: 1270, y: 440, f: "green" },
  { x: 470, y: 360, f: "mint" },
];

/** Sea base colour — Phase 9: a calm deep-teal fantasy sea (the Phase 8
 *  flat taupe `#968d88` sampled from the reference was replaced per the
 *  Phase 9 design: sea-coloured background + subtle animated water in
 *  MapPageB). */
export const SEA_COLOR = "#0f3d47";
export const COAST_INK = "#171717";

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a — per-region scatter + whole-geometry signature. */
function fnv1a(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

const scaleRing = (img: number[]): number[] => {
  const out = new Array<number>(img.length);
  for (let i = 0; i < img.length; i++) out[i] = img[i] * SCALE;
  return out;
};

/** Insert vertices so no edge exceeds maxStep (linear interpolation). */
function densify(ring: number[], maxStep: number): number[] {
  const n = ring.length / 2;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const ax = ring[i * 2];
    const ay = ring[i * 2 + 1];
    const j = (i + 1) % n;
    const bx = ring[j * 2];
    const by = ring[j * 2 + 1];
    out.push(ax, ay);
    const d = Math.hypot(bx - ax, by - ay);
    const steps = Math.floor(d / maxStep);
    for (let s = 1; s < steps; s++) {
      const t = s / (steps + 1);
      out.push(ax + (bx - ax) * t, ay + (by - ay) * t);
    }
  }
  return out;
}

function signedArea(ring: number[]): number {
  let a = 0;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    a += ring[j * 2] * ring[i * 2 + 1] - ring[i * 2] * ring[j * 2 + 1];
  }
  return a / 2;
}

/** Normalize winding: outers positive, holes negative. */
function orient(ring: number[], positive: boolean): number[] {
  const a = signedArea(ring);
  if ((a > 0) === positive) return ring;
  const out: number[] = [];
  for (let i = ring.length - 2; i >= 0; i -= 2) out.push(ring[i], ring[i + 1]);
  return out;
}

/** Even-odd point-in-ring on a flat array. */
function inRing(ring: number[], x: number, y: number): boolean {
  let inside = false;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[i * 2];
    const yi = ring[i * 2 + 1];
    const xj = ring[j * 2];
    const yj = ring[j * 2 + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/** Wobbly portal ring: harmonics reproduce the reference Void's lumpy,
 *  non-circular silhouette — identical phases at every radius keep the
 *  bands concentric and zoom-proof. */
export function portalRing(cx: number, cy: number, radius: number, steps = 180): number[] {
  const out: number[] = [];
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const w =
      1 +
      0.05 * Math.sin(3 * a + 0.7) +
      0.032 * Math.sin(5 * a + 2.1) +
      0.018 * Math.sin(8 * a + 4.2);
    out.push(cx + radius * w * Math.cos(a), cy + radius * w * Math.sin(a));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Exact triangulation of the land polygons.
//
// Holes are removed with TWO radial cuts per hole (rightmost + leftmost hole
// vertices ray-cast east/west to the first polygon-boundary crossing). Two
// cuts split an annulus into two simply-connected pieces; the cuts become
// ordinary polygon edges, so every resulting piece is a SIMPLE polygon that
// plain ear clipping triangulates provably exactly (ears of a simple polygon
// never overlap and never leave the polygon). Validated by area conservation.
// ---------------------------------------------------------------------------

export type Triangle = { x: [number, number, number]; y: [number, number, number] };

/** Plain ear clipping of a simple polygon (flat [x0,y0,…], positive winding). */
function earcutSimple(ring: number[]): Triangle[] {
  const n0 = ring.length / 2;
  const idx: number[] = [];
  for (let i = 0; i < n0; i++) idx.push(i);
  const px = (i: number) => ring[i * 2];
  const py = (i: number) => ring[i * 2 + 1];
  const area2 = (a: number, b: number, c: number) =>
    (px(b) - px(a)) * (py(c) - py(a)) - (py(b) - py(a)) * (px(c) - px(a));
  const pointIn = (
    ax: number, ay: number, bx: number, by: number, cx: number, cy: number, p: number,
  ) => {
    const d1 = (px(p) - bx) * (ay - by) - (ax - bx) * (py(p) - by);
    const d2 = (px(p) - cx) * (by - cy) - (bx - cx) * (py(p) - cy);
    const d3 = (px(p) - ax) * (cy - ay) - (cx - ax) * (py(p) - ay);
    return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
  };
  const tris: Triangle[] = [];
  const emit = (a: number, b: number, c: number) =>
    tris.push({
      x: [px(a), px(b), px(c)],
      y: [py(a), py(b), py(c)],
    });
  let guard = idx.length * idx.length + 64;
  let ear = 0;
  while (idx.length > 3 && guard-- > 0) {
    const n = idx.length;
    const a = idx[(ear + n - 1) % n];
    const b = idx[ear % n];
    const c = idx[(ear + 1) % n];
    if (area2(a, b, c) > 1e-9) {
      let ok = true;
      for (const p of idx) {
        if (p === a || p === b || p === c) continue;
        if (pointIn(px(a), py(a), px(b), py(b), px(c), py(c), p)) {
          ok = false;
          break;
        }
      }
      if (ok) {
        emit(a, b, c);
        idx.splice(ear % n, 1);
        ear = 0;
        continue;
      }
    }
    ear++;
    if (ear > n * 3) break; // stuck: bail out (area validation reports it)
  }
  if (idx.length === 3) emit(idx[0], idx[1], idx[2]);
  return tris;
}

/** First boundary crossing of a horizontal ray from (hx,hy). dir=+1 east,
 *  dir=-1 west. Returns the crossing point and the index of the edge's
 *  START vertex; the crossing is strictly visible from (hx,hy). */
function rayCrossing(
  loop: number[], hx: number, hy: number, dir: 1 | -1,
): { x: number; y: number; edgeStart: number } | null {
  const n = loop.length / 2;
  let best = dir > 0 ? Infinity : -Infinity;
  let bestEdge = -1;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ux = loop[j * 2];
    const uy = loop[j * 2 + 1];
    const vx = loop[i * 2];
    const vy = loop[i * 2 + 1];
    if (uy > hy !== vy > hy) {
      const x = ux + ((hy - uy) * (vx - ux)) / (vy - uy);
      if (dir > 0 ? x > hx && x < best : x < hx && x > best) {
        best = x;
        bestEdge = j; // edge (j -> i); the crossing lies on it
      }
    }
  }
  if (bestEdge < 0) return null;
  const i = (bestEdge + 1) % n;
  const t = (hy - loop[bestEdge * 2 + 1]) / (loop[i * 2 + 1] - loop[bestEdge * 2 + 1]);
  return {
    x: loop[bestEdge * 2] + (loop[i * 2] - loop[bestEdge * 2]) * t,
    y: hy,
    edgeStart: bestEdge,
  };
}

const walk = (ring: number[], from: number, to: number): number[] => {
  // vertex indices from..to inclusive, forward with wraparound
  const n = ring.length / 2;
  const out: number[] = [];
  let i = from;
  for (let steps = 0; steps <= n; steps++) {
    out.push(i);
    if (i === to) break;
    i = (i + 1) % n;
  }
  return out;
};

const ringCoords = (ring: number[], indices: number[]): number[] => {
  const out: number[] = [];
  for (const i of indices) out.push(ring[i * 2], ring[i * 2 + 1]);
  return out;
};

/** Split `piece` (positive, simple) around `hole` (negative) using two radial
 *  cuts; returns two hole-free simple polygons (positive winding). */
function splitPieceWithHole(piece: number[], hole: number[]): [number[], number[]] | null {
  const pn = piece.length / 2;
  // hole extreme vertices: rightmost and leftmost
  let hR = 0, hL = 0;
  for (let i = 1; i < hole.length / 2; i++) {
    if (hole[i * 2] > hole[hR * 2]) hR = i;
    if (hole[i * 2] < hole[hL * 2]) hL = i;
  }
  const c1 = rayCrossing(piece, hole[hR * 2], hole[hR * 2 + 1], 1);
  const c2 = rayCrossing(piece, hole[hL * 2], hole[hL * 2 + 1], -1);
  if (!c1 || !c2) return null;
  // loop1: c1 -> piece forward to c2 -> cut to hL -> hole forward to hR -> cut
  // back to c1. loop2 is the complementary walk. Cuts become real edges, so
  // both loops are simple polygons with positive winding.
  const loop1: number[] = [
    c1.x, c1.y,
    ...ringCoords(piece, walk(piece, (c1.edgeStart + 1) % pn, c2.edgeStart)),
    c2.x, c2.y,
    ...ringCoords(hole, walk(hole, hL, hR)),
  ];
  const loop2: number[] = [
    c2.x, c2.y,
    ...ringCoords(piece, walk(piece, (c2.edgeStart + 1) % pn, c1.edgeStart)),
    c1.x, c1.y,
    ...ringCoords(hole, walk(hole, hR, hL)),
  ];
  return [loop1, loop2];
}

/** Triangulate outer (positive) minus holes (negative): each hole is cut out
 *  with two radial cuts, then every resulting simple piece is ear-clipped. */
function triangulate(outer: number[], holes: number[][]): { tris: Triangle[] } {
  const pieces: number[][] = [orient(outer, true)];
  for (const rawHole of holes) {
    const hole = orient(rawHole, false);
    // hole centroid picks the piece that contains it
    let cx = 0, cy = 0;
    const hn = hole.length / 2;
    for (let i = 0; i < hn; i++) {
      cx += hole[i * 2];
      cy += hole[i * 2 + 1];
    }
    cx /= hn;
    cy /= hn;
    let pi = -1;
    for (let i = 0; i < pieces.length; i++) {
      if (inRing(pieces[i], cx, cy)) {
        pi = i;
        break;
      }
    }
    if (pi < 0) continue; // hole outside every piece: validated by area check
    const piece = pieces.splice(pi, 1)[0];
    const split = splitPieceWithHole(piece, hole);
    if (!split) {
      pieces.push(piece);
      continue; // no bridge found: validated by area check
    }
    pieces.push(split[0], split[1]);
  }
  const tris: Triangle[] = [];
  for (const p of pieces) {
    for (const t of earcutSimple(p)) tris.push(t);
  }
  return { tris };
}

// ---------------------------------------------------------------------------
// World assembly
// ---------------------------------------------------------------------------

export type RegionPath = {
  id: string;
  d: string;
  area: number;
  cx: number;
  cy: number;
  /** Exact bounds of the rendered rings (rounded like `d`), used only to
   *  cull off-screen fog cells at close zoom. */
  bbox: BBox;
  color: string;
};

export type WorldB = {
  regions: RegionPath[];
  /** Smoothed + densified coastlines (world units). */
  mainRing: number[];
  /** Phase 12: the VISIBLE coastline ring — mainRing with the expansion
   *  sectors replaced by the authored outer chains (E flank kept as traced).
   *  This is what the coast ink strokes and the minimap silhouette use. */
  coastRing: number[];
  holes: number[][];
  islands: number[][];
  rocks: number[][];
  landArea: number;
  /** Phase 12 expansion statistics (QA + bounds assertions). */
  ext: {
    area: number;
    count: number;
    triError: number;
    polyArea: { north: number; south: number; lobe: number; lagoon: number };
    triArea: { north: number; south: number; lobe: number };
    bbox: { x0: number; y0: number; x1: number; y1: number };
    attachIdx: { north: [number, number]; south: [number, number]; lobe: [number, number]; lagoon: [number, number] };
    chainBoundsOk: boolean;
  };
  metrics: {
    count: number;
    unique: number;
    minArea: number;
    maxArea: number;
    meanArea: number;
    medianArea: number;
    generationMs: number;
    signature: string;
    emptyRegions: number;
    triangulationError: number;
    seedSeparation: number;
  };
  decorations: {
    branches: { w: number; pts: number[] }[];
    ridge: number[];
    dots: { cx: number; cy: number; r: number; fill: string }[];
    cracks: number[][];
  };
};

function buildWorldB(): WorldB {
  const t0 = performance.now();
  const rnd = mulberry32(SEED);

  // --- 1. coastlines (auto-traced from the reference at 1px fidelity) ------
  // Traced rings are already in WORLD units (the auto-tracer scaled image px by
  // SCALE), so no scaleRing here — that would double-scale them to ~8000 units
  // and push the Void off its portal decoration. Already smooth/dense; only
  // densify so no edge exceeds COAST_STEP (keeps Voronoi clip + hit-test exact).
  const prep = (ring: number[], positive: boolean) =>
    orient(densify(ring, COAST_STEP), positive);

  const mainRing = prep(MAIN_B, true);
  // HOLES_B[0] is the Void (matches the portal decoration); the rest are the
  // reference's enclosed inland lakes. All keyed out of the land partition.
  const voidRing = prep(HOLES_B[0], false);
  const lakeRings = HOLES_B.slice(1).map((r) => prep(r, false));
  const holes = [voidRing, ...lakeRings];
  const islands = ISLANDS_B.map((r) => prep(r, true));
  const rocks: number[][] = [];

  const landArea =
    Math.abs(signedArea(mainRing)) -
    holes.reduce((s, r) => s + Math.abs(signedArea(r)), 0) +
    islands.reduce((s, r) => s + Math.abs(signedArea(r)), 0);

  // --- 2. triangulate land (holes cut out with radial splits; each piece is
  //        a simple polygon, so ear clipping is exact) ---------------------
  const mainTris = triangulate(mainRing, holes).tris;
  const islandTris = islands.flatMap((r) => triangulate(r, []).tris);

  let triArea = 0;
  for (const t of mainTris) {
    triArea +=
      ((t.x[1] - t.x[0]) * (t.y[2] - t.y[0]) - (t.y[1] - t.y[0]) * (t.x[2] - t.x[0])) / 2;
  }
  const expectedMain =
    Math.abs(signedArea(mainRing)) -
    holes.reduce((s, r) => s + Math.abs(signedArea(r)), 0);
  const triangulationError = Math.abs(triArea - expectedMain) / expectedMain;

  const landTris: Triangle[] = [...mainTris, ...islandTris];

  // --- spatial indexes (coastline edges + land triangles) ----------------
  const GRID = 64;
  const gk = (cx: number, cy: number) => cx * 4096 + cy;
  const ringStore: number[][] = [mainRing, ...holes, ...islands];
  const edgeGrid = new Map<number, number[]>();
  for (let ri = 0; ri < ringStore.length; ri++) {
    const ring = ringStore[ri];
    const n = ring.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = ring[i * 2];
      const ay = ring[i * 2 + 1];
      const bx = ring[j * 2];
      const by = ring[j * 2 + 1];
      const x0 = Math.floor(Math.min(ax, bx) / GRID);
      const x1 = Math.floor(Math.max(ax, bx) / GRID);
      const y0 = Math.floor(Math.min(ay, by) / GRID);
      const y1 = Math.floor(Math.max(ay, by) / GRID);
      const id = ri * 100000 + i;
      for (let gx = x0; gx <= x1; gx++) {
        for (let gy = y0; gy <= y1; gy++) {
          const k = gk(gx, gy);
          const bucket = edgeGrid.get(k);
          if (bucket) bucket.push(id);
          else edgeGrid.set(k, [id]);
        }
      }
    }
  }
  const triGrid = new Map<number, number[]>();
  for (let t = 0; t < landTris.length; t++) {
    const tr = landTris[t];
    const x0 = Math.floor((Math.min(...tr.x) - 1) / GRID);
    const x1 = Math.floor((Math.max(...tr.x) + 1) / GRID);
    const y0 = Math.floor((Math.min(...tr.y) - 1) / GRID);
    const y1 = Math.floor((Math.max(...tr.y) + 1) / GRID);
    for (let gx = x0; gx <= x1; gx++) {
      for (let gy = y0; gy <= y1; gy++) {
        const k = gk(gx, gy);
        const b = triGrid.get(k);
        if (b) b.push(t);
        else triGrid.set(k, [t]);
      }
    }
  }

  // --- land predicate -----------------------------------------------------
  const isLand = (x: number, y: number): boolean => {
    if (inRing(mainRing, x, y)) {
      for (const h of holes) if (inRing(h, x, y)) return false;
      return true;
    }
    for (const isl of islands) if (inRing(isl, x, y)) return true;
    return false;
  };

  // --- 3. seeds: 1,500 blue-noise points on land --------------------------
  const SGRID = 40;
  const seedGrid = new Map<number, number[]>();
  const sk = (cx: number, cy: number) => cx * 8192 + cy;
  const seeds: Pt[] = [];
  let seedSeparation = Math.round(0.66 * Math.sqrt(landArea / REGION_COUNT));
  const placeSeeds = (minSep: number): boolean => {
    seedGrid.clear();
    seeds.length = 0;
    const sep2 = minSep * minSep;
    for (let attempt = 0; attempt < 3000000 && seeds.length < REGION_COUNT; attempt++) {
      const x = rnd() * WORLD_W;
      const y = rnd() * WORLD_H;
      if (!isLand(x, y)) continue;
      const x0 = Math.floor((x - minSep) / SGRID);
      const x1 = Math.floor((x + minSep) / SGRID);
      const y0 = Math.floor((y - minSep) / SGRID);
      const y1 = Math.floor((y + minSep) / SGRID);
      let ok = true;
      for (let gx = x0; gx <= x1 && ok; gx++) {
        for (let gy = y0; gy <= y1 && ok; gy++) {
          const b = seedGrid.get(sk(gx, gy));
          if (!b) continue;
          for (const j of b) {
            const q = seeds[j];
            const dx = q.x - x;
            const dy = q.y - y;
            if (dx * dx + dy * dy < sep2) {
              ok = false;
              break;
            }
          }
        }
      }
      if (!ok) continue;
      const idx = seeds.length;
      seeds.push({ x, y });
      const k = sk(Math.floor(x / SGRID), Math.floor(y / SGRID));
      const b = seedGrid.get(k);
      if (b) b.push(idx);
      else seedGrid.set(k, [idx]);
    }
    return seeds.length === REGION_COUNT;
  };
  for (let tries = 0; !placeSeeds(seedSeparation); tries++) {
    if (tries >= 6) throw new Error("seed packing failed");
    seedSeparation = Math.floor(seedSeparation * 0.94) - 1;
    if (seedSeparation < 6) throw new Error("seed packing failed");
  }

  // --- 4. exact Voronoi cells (Phase 7 half-plane construction) -----------
  const clipHalfPlane = (poly: Pt[], a: Pt, b: Pt): Pt[] => {
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const side = (p: Pt) => (p.x - mx) * dx + (p.y - my) * dy;
    const out: Pt[] = [];
    for (let i = 0; i < poly.length; i++) {
      const cur = poly[i];
      const prev = poly[(i + poly.length - 1) % poly.length];
      const sc = side(cur);
      const sp = side(prev);
      if (sc <= 0) {
        if (sp > 0) {
          const t = sp / (sp - sc);
          out.push({ x: prev.x + (cur.x - prev.x) * t, y: prev.y + (cur.y - prev.y) * t });
        }
        out.push(cur);
      } else if (sp <= 0) {
        const t = sp / (sp - sc);
        out.push({ x: prev.x + (cur.x - prev.x) * t, y: prev.y + (cur.y - prev.y) * t });
      }
    }
    return out;
  };

  const worldRect: Pt[] = [
    { x: 0, y: 0 },
    { x: WORLD_W, y: 0 },
    { x: WORLD_W, y: WORLD_H },
    { x: 0, y: WORLD_H },
  ];
  const cells: (Pt[] | null)[] = [];
  for (let i = 0; i < seeds.length; i++) {
    const si = seeds[i];
    let cell = worldRect;
    const seen = new Set<number>();
    let searchR = 120;
    let done = false;
    while (!done) {
      const x0 = Math.floor((si.x - searchR) / SGRID);
      const x1 = Math.floor((si.x + searchR) / SGRID);
      const y0 = Math.floor((si.y - searchR) / SGRID);
      const y1 = Math.floor((si.y + searchR) / SGRID);
      const batch: { j: number; d2: number }[] = [];
      for (let gx = x0; gx <= x1; gx++) {
        for (let gy = y0; gy <= y1; gy++) {
          const b = seedGrid.get(sk(gx, gy));
          if (!b) continue;
          for (const j of b) {
            if (j === i || seen.has(j)) continue;
            const q = seeds[j];
            const dx = q.x - si.x;
            const dy = q.y - si.y;
            batch.push({ j, d2: dx * dx + dy * dy });
          }
        }
      }
      batch.sort((a, b) => a.d2 - b.d2);
      let finished = false;
      for (const { j, d2 } of batch) {
        if (cell.length <= 2) {
          finished = true;
          break;
        }
        let maxD2 = 0;
        for (const v of cell) {
          const dx = v.x - si.x;
          const dy = v.y - si.y;
          const dd = dx * dx + dy * dy;
          if (dd > maxD2) maxD2 = dd;
        }
        // every vertex within d/2 of si => the whole convex cell is, so this
        // cut (and every farther one) is a no-op: the cell is complete.
        if (maxD2 * 4 <= d2) {
          finished = true;
          break;
        }
        seen.add(j);
        cell = clipHalfPlane(cell, si, seeds[j]);
      }
      if (!finished) {
        if (searchR >= 2 * WORLD_W + WORLD_H) done = true;
        else searchR *= 2;
      } else done = true;
    }
    cells.push(cell.length >= 3 ? cell : null);
  }

  // --- 5. clip each cell to the actual land -------------------------------
  const R01 = (v: number) => Math.round(v * 100) / 100;
  const kOf = (x: number, y: number) => `${R01(x)},${R01(y)}`;

  const cellBBox = (cell: Pt[]) => {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const v of cell) {
      if (v.x < x0) x0 = v.x;
      if (v.y < y0) y0 = v.y;
      if (v.x > x1) x1 = v.x;
      if (v.y > y1) y1 = v.y;
    }
    return { x0, y0, x1, y1 };
  };

  /** A cell whose bounding box touches no coastline edge is entirely inland
   *  (or entirely at sea) — with a land seed, entirely inland. */
  const cellOverlapsCoast = (cell: Pt[]): boolean => {
    const { x0, y0, x1, y1 } = cellBBox(cell);
    for (let gx = Math.floor(x0 / GRID); gx <= Math.floor(x1 / GRID); gx++) {
      for (let gy = Math.floor(y0 / GRID); gy <= Math.floor(y1 / GRID); gy++) {
        const b = edgeGrid.get(gk(gx, gy));
        if (!b) continue;
        for (const id of b) {
          const ring = ringStore[Math.floor(id / 100000)];
          const i = id % 100000;
          const j = (i + 1) % (ring.length / 2);
          const ax = ring[i * 2];
          const ay = ring[i * 2 + 1];
          const bx = ring[j * 2];
          const by = ring[j * 2 + 1];
          if (Math.max(ax, bx) < x0 || Math.min(ax, bx) > x1) continue;
          if (Math.max(ay, by) < y0 || Math.min(ay, by) > y1) continue;
          return true;
        }
      }
    }
    return false;
  };

  /** Sutherland–Hodgman: keep the positive side of directed edge a->b. */
  const clipHalf = (poly: Pt[], a: Pt, b: Pt): Pt[] => {
    const cross = (p: Pt) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    const out: Pt[] = [];
    for (let i = 0; i < poly.length; i++) {
      const cur = poly[i];
      const prev = poly[(i + poly.length - 1) % poly.length];
      const sc = cross(cur);
      const sp = cross(prev);
      if (sc >= 0) {
        if (sp < 0) {
          const t = sp / (sp - sc);
          out.push({ x: prev.x + (cur.x - prev.x) * t, y: prev.y + (cur.y - prev.y) * t });
        }
        out.push(cur);
      } else if (sp >= 0) {
        const t = sp / (sp - sc);
        out.push({ x: prev.x + (cur.x - prev.x) * t, y: prev.y + (cur.y - prev.y) * t });
      }
    }
    return out;
  };

  /** Union of cell∩triangle pieces -> exact boundary cycles via directed
   *  edge cancellation: shared internal edges vanish, what remains is the
   *  true region boundary (Voronoi bisectors + the actual coastline). */
  const clipToLand = (cell: Pt[]): { cycles: Pt[][]; area: number } => {
    const { x0, y0, x1, y1 } = cellBBox(cell);
    const cand = new Set<number>();
    for (let gx = Math.floor(x0 / GRID); gx <= Math.floor(x1 / GRID); gx++) {
      for (let gy = Math.floor(y0 / GRID); gy <= Math.floor(y1 / GRID); gy++) {
        const b = triGrid.get(gk(gx, gy));
        if (b) for (const t of b) cand.add(t);
      }
    }
    const coord = new Map<string, Pt>();
    const pairCount = new Map<string, number>();
    const addEdge = (a: Pt, b: Pt) => {
      const ka = kOf(a.x, a.y);
      const kb = kOf(b.x, b.y);
      if (ka === kb) return;
      coord.set(ka, { x: R01(a.x), y: R01(a.y) });
      coord.set(kb, { x: R01(b.x), y: R01(b.y) });
      const rev = `${kb}|${ka}`;
      const rc = pairCount.get(rev) ?? 0;
      if (rc !== 0) {
        if (rc === 1) pairCount.delete(rev);
        else pairCount.set(rev, rc - 1);
        return;
      }
      const fwd = `${ka}|${kb}`;
      pairCount.set(fwd, (pairCount.get(fwd) ?? 0) + 1);
    };
    for (const t of cand) {
      const tr = landTris[t];
      let tri: Pt[] = [
        { x: tr.x[0], y: tr.y[0] },
        { x: tr.x[1], y: tr.y[1] },
        { x: tr.x[2], y: tr.y[2] },
      ];
      let ar = 0;
      for (let i = 0, j = 2; i < 3; j = i++) {
        ar += tri[j].x * tri[i].y - tri[i].x * tri[j].y;
      }
      if (ar < 0) tri = [tri[2], tri[1], tri[0]];
      let piece = cell;
      for (let k = 0; k < 3 && piece.length >= 3; k++) {
        piece = clipHalf(piece, tri[k], tri[(k + 1) % 3]);
      }
      if (piece.length < 3) continue;
      for (let k = 0; k < piece.length; k++) {
        addEdge(piece[k], piece[(k + 1) % piece.length]);
      }
    }
    // stitch leftover directed edges into cycles
    const out = new Map<string, string[]>();
    for (const key of pairCount.keys()) {
      const sep = key.indexOf("|");
      const a = key.slice(0, sep);
      const b = key.slice(sep + 1);
      const list = out.get(a);
      if (list) list.push(b);
      else out.set(a, [b]);
    }
    const cycles: Pt[][] = [];
    while (out.size > 0) {
      const startKey = out.keys().next().value as string;
      const cycle: Pt[] = [];
      let cur = startKey;
      let steps = 0;
      while (steps++ < 20000) {
        const pt = coord.get(cur);
        if (pt) cycle.push(pt);
        const nexts = out.get(cur);
        if (!nexts || nexts.length === 0) break;
        const nxt = nexts.pop() as string;
        if (nexts.length === 0) out.delete(cur);
        cur = nxt;
        if (cur === startKey) break;
      }
      if (cycle.length >= 3) cycles.push(cycle);
    }
    let area = 0;
    for (const c of cycles) {
      let a = 0;
      for (let i = 0, j = c.length - 1; i < c.length; j = i++) {
        a += c[j].x * c[i].y - c[i].x * c[j].y;
      }
      area += a / 2;
    }
    return { cycles, area: Math.abs(area) };
  };

  // --- realm coloring -----------------------------------------------------
  const familyOf = (x: number, y: number): Family => {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < REALMS_IMG.length; i++) {
      const r = REALMS_IMG[i];
      const dx = r.x * SCALE - x;
      const dy = r.y * SCALE - y;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return REALMS_IMG[best].f;
  };

  const SCATTER: Family[] = ["brown", "salmon", "darkGreen"];
  const colorFor = (i: number, x: number, y: number): string => {
    const id = `region-${i}`;
    const h = fnv1a(`${SEED}:${id}`);
    let fam = familyOf(x, y);
    if (
      (fam === "green" ||
        fam === "lime" ||
        fam === "gold" ||
        fam === "mint" ||
        fam === "darkGreen") &&
      h % 100 < 8
    ) {
      fam = SCATTER[(h >>> 7) % SCATTER.length];
    }
    const shades = PALETTE[fam];
    return shades[(h >>> 4) % shades.length];
  };

  // --- build region paths -------------------------------------------------
  const regions: RegionPath[] = [];
  let emptyRegions = 0;
  for (let i = 0; i < seeds.length; i++) {
    const cell = cells[i];
    if (!cell) {
      emptyRegions++;
      continue;
    }
    let cycles: Pt[][];
    let area: number;
    if (!cellOverlapsCoast(cell)) {
      cycles = [cell.map((p) => ({ x: R01(p.x), y: R01(p.y) }))];
      let a = 0;
      for (let k = 0, j = cell.length - 1; k < cell.length; j = k++) {
        a += cell[j].x * cell[k].y - cell[k].x * cell[j].y;
      }
      area = Math.abs(a / 2);
    } else {
      const clipped = clipToLand(cell);
      cycles = clipped.cycles;
      area = clipped.area;
    }
    if (cycles.length === 0 || area <= 0.5) {
      emptyRegions++;
      continue;
    }
    const d = cycles.map((c) => `M${c.map((p) => `${p.x} ${p.y}`).join("L")}Z`).join("");
    // Marker anchor: true interior point of the rendered polygon (not a
    // vertex sum - the old formula put every marker outside its region).
    const anchor = interiorPointOfRings(cycles);
    regions.push({
      id: `region-${i}`,
      d,
      area,
      cx: anchor.x,
      cy: anchor.y,
      bbox: bboxOfRings(cycles),
      color: colorFor(i, seeds[i].x, seeds[i].y),
    });
  }

  // --- 6. Phase 12 expansion: authored outer coast -------------------------
  // New land that extends the short radial directions toward the reference
  // radius, spliced EXACTLY onto existing mainRing vertices so nothing
  // existing moves (the legacy path above is untouched):
  //   - chain endpoints reuse the traced vertices chosen by ray-cast at the
  //     authored attach bearings (exact coordinates, no rounding);
  //   - ext land = north ∪ south ∪ lobe MINUS the lagoon polygon; the lagoon
  //     is triangulated with reversed edge emission, so its shared coast arc
  //     cancels against the south polygon's boundary and the remaining
  //     cycles are plain land cycles (same format as legacy regions);
  //   - "cell ∩ ext land" is cut with the same directed-edge cancellation
  //     as the legacy clip (own triangle grid, own seed stream/ids).
  const VOID_C = { x: VOID_B.cx * SCALE, y: VOID_B.cy * SCALE };
  const ringN = mainRing.length / 2;
  const bearingOfIdx = (i: number): number =>
    ((Math.atan2(mainRing[i * 2 + 1] - VOID_C.y, mainRing[i * 2] - VOID_C.x) * 180) / Math.PI +
      90 +
      360) %
    360;
  const radiusOfIdx = (i: number): number =>
    Math.hypot(mainRing[i * 2] - VOID_C.x, mainRing[i * 2 + 1] - VOID_C.y);

  /** Nearest mainRing vertex at the farthest crossing of the ray at
   *  `bearing` (deg from the Void centre) — a splice anchor. */
  const ringVertexAt = (bearing: number): number => {
    const a = ((bearing - 90) * Math.PI) / 180;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    let bestT = -1;
    let bestI = 0;
    let bestS = 0;
    for (let i = 0; i < ringN; i++) {
      const j = (i + 1) % ringN;
      const ax = mainRing[i * 2] - VOID_C.x;
      const ay = mainRing[i * 2 + 1] - VOID_C.y;
      const ex = mainRing[j * 2] - mainRing[i * 2];
      const ey = mainRing[j * 2 + 1] - mainRing[i * 2 + 1];
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-9) continue;
      const t = (ax * ey - ex * ay) / den;
      const s = (ax * dy - dx * ay) / den;
      if (t > 0 && s >= 0 && s <= 1 && t > bestT) {
        bestT = t;
        bestI = i;
        bestS = s;
      }
    }
    return bestS < 0.5 ? bestI : (bestI + 1) % ringN;
  };

  /** mainRing vertices [iFrom..iTo] forward (inclusive; wraps if needed). */
  const ringSlice = (iFrom: number, iTo: number): number[] => {
    const out: number[] = [];
    let i = iFrom;
    for (let guard = 0; guard <= ringN; guard++) {
      out.push(mainRing[i * 2], mainRing[i * 2 + 1]);
      if (i === iTo) break;
      i = (i + 1) % ringN;
    }
    return out;
  };

  type ExtChainSpec = {
    a: number;
    b: number;
    step: number;
    taper: number;
    dir?: number;
    ctrl: number[];
    wig: number[];
  };

  /** Deterministic polar chain: piecewise-linear radius profile through the
   *  exact attach vertices + authored control points, plus a harmonic wiggle
   *  tapered to zero at the attaches (organic detail that never moves the
   *  splice points). */
  const buildChain = (spec: ExtChainSpec) => {
    const aIdx = ringVertexAt(spec.a);
    const bIdx = ringVertexAt(spec.b);
    const dir = spec.dir ?? 1;
    const bA = bearingOfIdx(aIdx);
    let bB = bearingOfIdx(bIdx);
    if (dir > 0 && bB <= bA) bB += 360;
    if (dir < 0 && bB >= bA) bB -= 360;
    const span = Math.abs(bB - bA);
    const prof: [number, number][] = [[0, radiusOfIdx(aIdx)]];
    for (let i = 0; i < spec.ctrl.length; i += 2) {
      let th = spec.ctrl[i];
      if (dir > 0) {
        while (th < bA - 1e-9) th += 360;
        while (th > bB + 1e-9) th -= 360;
      } else {
        while (th > bA + 1e-9) th -= 360;
        while (th < bB - 1e-9) th += 360;
      }
      // travel-distance offset (always positive; ascending along the chain)
      prof.push([Math.abs(th - bA), spec.ctrl[i + 1]]);
    }
    prof.push([span, radiusOfIdx(bIdx)]);
    prof.sort((p, q) => p[0] - q[0]);
    const rAt = (d: number): number => {
      let k = 1;
      while (k < prof.length - 1 && prof[k][0] < d) k++;
      const p0 = prof[k - 1];
      const p1 = prof[k];
      const f =
        p1[0] > p0[0] ? Math.min(1, Math.max(0, (d - p0[0]) / (p1[0] - p0[0]))) : 0;
      return p0[1] + (p1[1] - p0[1]) * f;
    };
    const wigAt = (th: number): number => {
      const rad = ((th - 90) * Math.PI) / 180;
      let w = 0;
      for (let i = 0; i + 2 < spec.wig.length; i += 3) {
        w += spec.wig[i] * Math.sin(spec.wig[i + 1] * rad + spec.wig[i + 2]);
      }
      return w;
    };
    const taperAt = (d: number): number =>
      spec.taper > 0 ? Math.min(1, Math.min(d, span - d) / spec.taper) : 1;
    const steps = Math.max(2, Math.round(span / spec.step));
    const ring: number[] = [mainRing[aIdx * 2], mainRing[aIdx * 2 + 1]];
    let rMin = Infinity;
    let rMax = -Infinity;
    for (let k = 1; k < steps; k++) {
      const d = (span * k) / steps;
      const th = bA + dir * d;
      const r = rAt(d) + taperAt(d) * wigAt(th);
      if (r < rMin) rMin = r;
      if (r > rMax) rMax = r;
      const rad = ((th - 90) * Math.PI) / 180;
      ring.push(
        R01(VOID_C.x + r * Math.cos(rad)),
        R01(VOID_C.y + r * Math.sin(rad)),
      );
    }
    ring.push(mainRing[bIdx * 2], mainRing[bIdx * 2 + 1]);
    return { ring, aIdx, bIdx, rMin, rMax };
  };

  const northChain = buildChain(EXT_B.north);
  const southChain = buildChain(EXT_B.south);
  const lobeChain = buildChain(EXT_B.lobe);
  const lagoonShore = buildChain(EXT_B.lagoon);

  /** The chain's interior samples (both endpoints excluded), walked reversed. */
  const revInterior = (ring: number[]): number[] => {
    const rev: number[] = [];
    for (let i = ring.length - 4; i >= 2; i -= 2) rev.push(ring[i], ring[i + 1]);
    return rev;
  };

  /** Closed polygon from a coast arc (a→b) plus its chain: the chain's
   *  interior samples are walked REVERSED (b→a) so the loop closes cleanly
   *  at the attach vertices (both endpoints reused exactly). */
  const closePoly = (coast: number[], chain: number[]): number[] =>
    [...coast, ...revInterior(chain)];

  /** The full ring walked backwards (all points, both endpoints included). */
  const revRing = (ring: number[]): number[] => {
    const out: number[] = [];
    for (let i = ring.length - 2; i >= 0; i -= 2) out.push(ring[i], ring[i + 1]);
    return out;
  };

  /** Drop consecutive duplicate vertices (R01 precision) so ear clipping
   *  never meets a zero-length edge / degenerate ear. Attach vertices are
   *  exact ring coordinates and survive unchanged. */
  const cleanRing = (ring: number[]): number[] => {
    const out: number[] = [];
    for (let i = 0; i < ring.length; i += 2) {
      const x = R01(ring[i]);
      const y = R01(ring[i + 1]);
      const n = out.length;
      if (n >= 2 && out[n - 2] === x && out[n - 1] === y) continue;
      out.push(x, y);
    }
    while (
      out.length >= 4 &&
      out[0] === out[out.length - 2] &&
      out[1] === out[out.length - 1]
    ) {
      out.length -= 2;
    }
    return out;
  };
  const northPoly = cleanRing(closePoly(ringSlice(northChain.aIdx, northChain.bIdx), northChain.ring));
  const lobePoly = cleanRing(closePoly(ringSlice(lobeChain.aIdx, lobeChain.bIdx), lobeChain.ring));
  // The south land polygon keeps the lagoon as a NOTCH of its boundary:
  // coast arc [eastAttach..cornerE], the SHORE walked back [cornerE..cornerW]
  // (the shore's stored direction is cornerW→cornerE), coast arc
  // [cornerW..westAttach], then the south chain reversed. The lagoon is
  // excluded by the boundary itself — no holes, no reversed triangle sets,
  // no cancellation (overlapping triangulations leave T-junction slivers
  // that render as stray strokes over the water).
  const southPoly = cleanRing([
    ...ringSlice(southChain.aIdx, lagoonShore.bIdx),
    ...revRing(lagoonShore.ring),
    ...ringSlice(lagoonShore.aIdx, southChain.bIdx),
    ...revInterior(southChain.ring),
  ]);
  // Lagoon ring for strokes and world data: coast slice + shore interior.
  const lagoonPoly = cleanRing([
    ...ringSlice(lagoonShore.bIdx, lagoonShore.aIdx),
    ...lagoonShore.ring.slice(2, -2),
  ]);

  const extTriList: Triangle[] = [];
  const extFlip: boolean[] = [];
  const extTriGroups: { north: number; south: number; lobe: number } = {
    north: 0,
    south: 0,
    lobe: 0,
  };
  const pushTris = (
    name: "north" | "south" | "lobe",
    tris: Triangle[],
    flip: boolean,
  ) => {
    let a = 0;
    for (const t of tris) {
      a += Math.abs(
        ((t.x[1] - t.x[0]) * (t.y[2] - t.y[0]) - (t.y[1] - t.y[0]) * (t.x[2] - t.x[0])) / 2,
      );
      extTriList.push(t);
      extFlip.push(flip);
    }
    extTriGroups[name] = a;
  };
  pushTris("north", triangulate(northPoly, []).tris, false);
  pushTris("south", triangulate(southPoly, []).tris, false);
  pushTris("lobe", triangulate(lobePoly, []).tris, false);

  const extArea =
    Math.abs(signedArea(northPoly)) +
    Math.abs(signedArea(southPoly)) +
    Math.abs(signedArea(lobePoly));
  const extPolyArea = {
    north: Math.abs(signedArea(northPoly)),
    south: Math.abs(signedArea(southPoly)),
    lobe: Math.abs(signedArea(lobePoly)),
    lagoon: Math.abs(signedArea(lagoonPoly)),
  };
  let extTriArea = 0;
  for (let t = 0; t < extTriList.length; t++) {
    const tr = extTriList[t];
    const a2 =
      ((tr.x[1] - tr.x[0]) * (tr.y[2] - tr.y[0]) -
        (tr.y[1] - tr.y[0]) * (tr.x[2] - tr.x[0])) /
      2;
    extTriArea += extFlip[t] ? -a2 : a2;
  }
  const extTriError = Math.abs(extTriArea - extArea) / extArea;

  const extTriGrid = new Map<number, number[]>();
  for (let t = 0; t < extTriList.length; t++) {
    const tr = extTriList[t];
    const x0 = Math.floor((Math.min(tr.x[0], tr.x[1], tr.x[2]) - 1) / GRID);
    const x1 = Math.floor((Math.max(tr.x[0], tr.x[1], tr.x[2]) + 1) / GRID);
    const y0 = Math.floor((Math.min(tr.y[0], tr.y[1], tr.y[2]) - 1) / GRID);
    const y1 = Math.floor((Math.max(tr.y[0], tr.y[1], tr.y[2]) + 1) / GRID);
    for (let gx = x0; gx <= x1; gx++) {
      for (let gy = y0; gy <= y1; gy++) {
        const k = gk(gx, gy);
        const b = extTriGrid.get(k);
        if (b) b.push(t);
        else extTriGrid.set(k, [t]);
      }
    }
  }

  const extIsLand = (x: number, y: number): boolean => {
    if (inRing(lagoonPoly, x, y)) return false;
    return inRing(northPoly, x, y) || inRing(southPoly, x, y) || inRing(lobePoly, x, y);
  };

  const EXT_COUNT = Math.max(1, Math.round(extArea / (landArea / REGION_COUNT)));
  const extRnd = mulberry32((SEED ^ 0x9e3779b9) >>> 0);
  const extSeedGrid = new Map<number, number[]>();
  const extSeeds: Pt[] = [];
  let extSep = Math.max(6, Math.round(0.66 * Math.sqrt(extArea / EXT_COUNT)));
  const placeExtSeeds = (minSep: number): boolean => {
    extSeedGrid.clear();
    extSeeds.length = 0;
    const sep2 = minSep * minSep;
    for (let attempt = 0; attempt < 5000000 && extSeeds.length < EXT_COUNT; attempt++) {
      const x = extRnd() * WORLD_W;
      const y = WORLD_MIN_Y + extRnd() * WORLD_SPAN_H;
      if (!extIsLand(x, y)) continue;
      const x0 = Math.floor((x - minSep) / SGRID);
      const x1 = Math.floor((x + minSep) / SGRID);
      const y0 = Math.floor((y - minSep) / SGRID);
      const y1 = Math.floor((y + minSep) / SGRID);
      let ok = true;
      for (let gx = x0; gx <= x1 && ok; gx++) {
        for (let gy = y0; gy <= y1 && ok; gy++) {
          const b = extSeedGrid.get(sk(gx, gy));
          if (!b) continue;
          for (const j of b) {
            const q = extSeeds[j];
            const dx = q.x - x;
            const dy = q.y - y;
            if (dx * dx + dy * dy < sep2) {
              ok = false;
              break;
            }
          }
        }
      }
      if (!ok) continue;
      const idx = extSeeds.length;
      extSeeds.push({ x, y });
      const k = sk(Math.floor(x / SGRID), Math.floor(y / SGRID));
      const b = extSeedGrid.get(k);
      if (b) b.push(idx);
      else extSeedGrid.set(k, [idx]);
    }
    return extSeeds.length === EXT_COUNT;
  };
  for (let tries = 0; !placeExtSeeds(extSep); tries++) {
    if (tries >= 6 || extSep < 6) throw new Error("ext seed packing failed");
    extSep = Math.floor(extSep * 0.94) - 1;
  }

  const extCells: (Pt[] | null)[] = [];
  for (let i = 0; i < extSeeds.length; i++) {
    const si = extSeeds[i];
    let cell: Pt[] = [
      { x: -40, y: WORLD_MIN_Y - 60 },
      { x: WORLD_W + 40, y: WORLD_MIN_Y - 60 },
      { x: WORLD_W + 40, y: WORLD_MAX_Y + 40 },
      { x: -40, y: WORLD_MAX_Y + 40 },
    ];
    const seen = new Set<number>();
    let searchR = 120;
    let done = false;
    while (!done) {
      const x0 = Math.floor((si.x - searchR) / SGRID);
      const x1 = Math.floor((si.x + searchR) / SGRID);
      const y0 = Math.floor((si.y - searchR) / SGRID);
      const y1 = Math.floor((si.y + searchR) / SGRID);
      const batch: { j: number; d2: number }[] = [];
      for (let gx = x0; gx <= x1; gx++) {
        for (let gy = y0; gy <= y1; gy++) {
          const b = extSeedGrid.get(sk(gx, gy));
          if (!b) continue;
          for (const j of b) {
            if (j === i || seen.has(j)) continue;
            const q = extSeeds[j];
            const dx = q.x - si.x;
            const dy = q.y - si.y;
            batch.push({ j, d2: dx * dx + dy * dy });
          }
        }
      }
      batch.sort((a, b) => a.d2 - b.d2);
      let finished = false;
      for (const { j, d2 } of batch) {
        if (cell.length <= 2) {
          finished = true;
          break;
        }
        let maxD2 = 0;
        for (const v of cell) {
          const dx = v.x - si.x;
          const dy = v.y - si.y;
          const dd = dx * dx + dy * dy;
          if (dd > maxD2) maxD2 = dd;
        }
        if (maxD2 * 4 <= d2) {
          finished = true;
          break;
        }
        seen.add(j);
        cell = clipHalfPlane(cell, si, extSeeds[j]);
      }
      if (!finished) {
        if (searchR >= 2 * WORLD_W + WORLD_SPAN_H) done = true;
        else searchR *= 2;
      } else done = true;
    }
    extCells.push(cell.length >= 3 ? cell : null);
  }

  /** cell ∩ ext land via the same union-of-pieces edge cancellation; lagoon
   *  pieces emit reversed edges so the lagoon is subtracted exactly. */
  const clipToExt = (cell: Pt[]): { cycles: Pt[][]; area: number } => {
    const { x0, y0, x1, y1 } = cellBBox(cell);
    const cand = new Set<number>();
    for (let gx = Math.floor(x0 / GRID); gx <= Math.floor(x1 / GRID); gx++) {
      for (let gy = Math.floor(y0 / GRID); gy <= Math.floor(y1 / GRID); gy++) {
        const b = extTriGrid.get(gk(gx, gy));
        if (b) for (const t of b) cand.add(t);
      }
    }
    const coord = new Map<string, Pt>();
    const pairCount = new Map<string, number>();
    const addEdge = (a: Pt, b: Pt) => {
      const ka = kOf(a.x, a.y);
      const kb = kOf(b.x, b.y);
      if (ka === kb) return;
      coord.set(ka, { x: R01(a.x), y: R01(a.y) });
      coord.set(kb, { x: R01(b.x), y: R01(b.y) });
      const rev = `${kb}|${ka}`;
      const rc = pairCount.get(rev) ?? 0;
      if (rc !== 0) {
        if (rc === 1) pairCount.delete(rev);
        else pairCount.set(rev, rc - 1);
        return;
      }
      const fwd = `${ka}|${kb}`;
      pairCount.set(fwd, (pairCount.get(fwd) ?? 0) + 1);
    };
    for (const t of cand) {
      const tr = extTriList[t];
      let tri: Pt[] = [
        { x: tr.x[0], y: tr.y[0] },
        { x: tr.x[1], y: tr.y[1] },
        { x: tr.x[2], y: tr.y[2] },
      ];
      let ar = 0;
      for (let i = 0, j = 2; i < 3; j = i++) {
        ar += tri[j].x * tri[i].y - tri[i].x * tri[j].y;
      }
      if (ar < 0) tri = [tri[2], tri[1], tri[0]];
      let piece = cell;
      for (let k = 0; k < 3 && piece.length >= 3; k++) {
        piece = clipHalf(piece, tri[k], tri[(k + 1) % 3]);
      }
      if (piece.length < 3) continue;
      if (extFlip[t]) {
        for (let k = 0; k < piece.length; k++) {
          addEdge(piece[(k + 1) % piece.length], piece[k]);
        }
      } else {
        for (let k = 0; k < piece.length; k++) {
          addEdge(piece[k], piece[(k + 1) % piece.length]);
        }
      }
    }
    const out = new Map<string, string[]>();
    for (const key of pairCount.keys()) {
      const sep = key.indexOf("|");
      const a = key.slice(0, sep);
      const b = key.slice(sep + 1);
      const list = out.get(a);
      if (list) list.push(b);
      else out.set(a, [b]);
    }
    const cycles: Pt[][] = [];
    while (out.size > 0) {
      const startKey = out.keys().next().value as string;
      const cycle: Pt[] = [];
      let cur = startKey;
      let steps = 0;
      while (steps++ < 20000) {
        const pt = coord.get(cur);
        if (pt) cycle.push(pt);
        const nexts = out.get(cur);
        if (!nexts || nexts.length === 0) break;
        const nxt = nexts.pop() as string;
        if (nexts.length === 0) out.delete(cur);
        cur = nxt;
        if (cur === startKey) break;
      }
      if (cycle.length >= 3) cycles.push(cycle);
    }
    let area = 0;
    for (const c of cycles) {
      let a = 0;
      for (let i = 0, j = c.length - 1; i < c.length; j = i++) {
        a += c[j].x * c[i].y - c[i].x * c[j].y;
      }
      area += a / 2;
    }
    return { cycles, area: Math.abs(area) };
  };

  // --- build ext region paths (ids continue after the legacy count) -------
  for (let i = 0; i < extSeeds.length; i++) {
    const cell = extCells[i];
    if (!cell) {
      emptyRegions++;
      continue;
    }
    const clipped = clipToExt(cell);
    const cycles = clipped.cycles;
    const area = clipped.area;
    if (cycles.length === 0 || area <= 0.5) {
      emptyRegions++;
      continue;
    }
    const idx = regions.length;
    const d = cycles.map((c) => `M${c.map((p) => `${p.x} ${p.y}`).join("L")}Z`).join("");
    // Same interior-anchor rule as the legacy cells (see regionGeometry.ts).
    const anchor = interiorPointOfRings(cycles);
    regions.push({
      id: `region-${idx}`,
      d,
      area,
      cx: anchor.x,
      cy: anchor.y,
      bbox: bboxOfRings(cycles),
      color: colorFor(idx, extSeeds[i].x, extSeeds[i].y),
    });
  }

  // --- visible coastline + lagoon ring (rendering exports) ----------------
  const coastRing: number[] = [
    ...ringSlice(northChain.bIdx, southChain.aIdx),
    ...southChain.ring.slice(2, -2),
    ...ringSlice(southChain.bIdx, lobeChain.aIdx),
    ...lobeChain.ring.slice(2, -2),
    ...ringSlice(lobeChain.bIdx, northChain.aIdx),
    ...northChain.ring.slice(2, -2),
  ];
  const lagoonRing: number[] = [
    ...ringSlice(lagoonShore.bIdx, lagoonShore.aIdx),
    ...lagoonShore.ring.slice(2, -2),
  ];

  const extBBox = (() => {
    let bx0 = Infinity;
    let by0 = Infinity;
    let bx1 = -Infinity;
    let by1 = -Infinity;
    for (const ring of [northChain.ring, southChain.ring, lobeChain.ring, lagoonShore.ring]) {
      for (let i = 0; i < ring.length; i += 2) {
        if (ring[i] < bx0) bx0 = ring[i];
        if (ring[i] > bx1) bx1 = ring[i];
        if (ring[i + 1] < by0) by0 = ring[i + 1];
        if (ring[i + 1] > by1) by1 = ring[i + 1];
      }
    }
    return { x0: bx0, y0: by0, x1: bx1, y1: by1 };
  })();
  const chainBoundsOk =
    extBBox.x0 >= 0 &&
    extBBox.x1 <= WORLD_W &&
    extBBox.y0 >= WORLD_MIN_Y &&
    extBBox.y1 <= WORLD_MAX_Y;

  // --- metrics ------------------------------------------------------------
  const areas = regions.map((r) => r.area).sort((a, b) => a - b);
  const sum = areas.reduce((s, a) => s + a, 0);
  const unique = new Set(regions.map((r) => r.id)).size;
  let sig = 2166136261 >>> 0;
  for (const r of regions) {
    sig = fnv1aUpdate(sig, `${r.id}:${r.d}:${r.color}`);
  }

  return {
    regions,
    mainRing,
    coastRing,
    // Phase 12: the lagoon joins the void + lakes as a keyed-out water ring
    // (stroke + minimap silhouette pick it up automatically). Legacy holes
    // ordering is preserved: holes[0] is still the Void.
    holes: [...holes, lagoonRing],
    islands,
    rocks,
    landArea,
    ext: {
      area: extArea,
      count: regions.length - REGION_COUNT,
      triError: extTriError,
      polyArea: extPolyArea,
      triArea: extTriGroups,
      bbox: extBBox,
      attachIdx: {
        north: [northChain.aIdx, northChain.bIdx],
        south: [southChain.aIdx, southChain.bIdx],
        lobe: [lobeChain.aIdx, lobeChain.bIdx],
        lagoon: [lagoonShore.bIdx, lagoonShore.aIdx],
      },
      chainBoundsOk,
    },
    metrics: {
      count: regions.length,
      unique,
      minArea: areas[0] ?? 0,
      maxArea: areas[areas.length - 1] ?? 0,
      meanArea: regions.length ? sum / regions.length : 0,
      medianArea: areas[Math.floor(areas.length / 2)] ?? 0,
      generationMs: Math.round(performance.now() - t0),
      signature: String(sig >>> 0),
      emptyRegions,
      triangulationError,
      seedSeparation,
    },
    decorations: {
      branches: BRANCHES_IMG.map((b) => ({ w: b.w * SCALE, pts: scaleRing(b.pts) })),
      ridge: scaleRing(RIDGE_IMG),
      dots: DOTS_IMG.map((d) => ({
        cx: d.cx * SCALE,
        cy: d.cy * SCALE,
        r: d.r * SCALE,
        fill: d.fill,
      })),
      cracks: CRACKS_IMG.map(scaleRing),
    },
  };
}

function fnv1aUpdate(h0: number, str: string): number {
  let h = h0 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

let cached: WorldB | null = null;

/** Memoized world: geometry is static, computed once per app session. */
export function getWorldB(): WorldB {
  if (!cached) cached = buildWorldB();
  return cached;
}
