/**
 * Region polygon geometry for map-space markers.
 *
 * Why this exists: `RegionPath.cx/cy` used to be produced by a broken
 * "centroid" loop that summed every vertex coordinate and divided by the
 * polygon area, so no region anchor actually landed inside its region (a
 * marker would be drawn far outside the map). Anchors are now computed from
 * the exact polygon that is rendered (`RegionPath.d`) and, when the true
 * area centroid falls outside a concave region or into a hole, moved to the
 * midpoint of an interior scanline span.
 *
 * All values are in Version B world units — the same coordinate space as the
 * `d` path data, the SVG viewBox and the map transforms. Nothing here is
 * screen-relative, so markers stay attached while panning/zooming.
 */

export type Pt = { x: number; y: number };
export type Ring = Pt[];

export type BBox = {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
};

export type RegionGeometry = {
  /** Exact rings parsed from the rendered path (outer ring + any holes). */
  rings: Ring[];
  bbox: BBox;
  /** Point guaranteed to be inside the rendered region for valid polygons. */
  anchor: Pt;
};

const NUMBER_RE = /-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;

/**
 * Parse the path format the map generators emit:
 * `M x y L x y … Z` per cycle. Parsing the rendered path (instead of using
 * generation-time vertices) guarantees the anchor is inside the geometry the
 * browser actually draws, including its printed precision.
 */
export function parseRegionPath(d: string): Ring[] {
  const rings: Ring[] = [];
  for (const segment of d.split("Z")) {
    const nums = segment.match(NUMBER_RE);
    if (!nums || nums.length < 6) continue;
    const ring: Ring = [];
    for (let i = 0; i + 1 < nums.length; i += 2) {
      const x = Number(nums[i]);
      const y = Number(nums[i + 1]);
      if (Number.isFinite(x) && Number.isFinite(y)) ring.push({ x, y });
    }
    if (ring.length >= 3) rings.push(ring);
  }
  return rings;
}

export function bboxOfRings(rings: Ring[]): BBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const ring of rings) {
    for (const p of ring) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  }
  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  return { minX, minY, maxX, maxY };
}

/** Standard even-odd ray casting; winding order does not matter. */
export function ringContainsPoint(ring: Ring, x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if ((a.y > y) !== (b.y > y)) {
      const crossX = b.x + ((y - b.y) / (a.y - b.y)) * (a.x - b.x);
      if (x < crossX) inside = !inside;
    }
  }
  return inside;
}

/** Even-odd test across every ring, so holes (lakes/Void cuts) are excluded. */
export function regionContainsPoint(rings: Ring[], x: number, y: number): boolean {
  let inside = false;
  for (const ring of rings) {
    if (ringContainsPoint(ring, x, y)) inside = !inside;
  }
  return inside;
}

/**
 * Correct area centroid over all rings (holes have opposite winding and
 * therefore contribute negatively). Returns null for degenerate polygons.
 * This is only a candidate anchor: it can fall outside concave shapes or
 * into a hole, which is why `interiorPointOfRings` verifies containment.
 */
export function centroidOfRings(rings: Ring[]): Pt | null {
  let twiceArea = 0;
  let sx = 0;
  let sy = 0;
  for (const ring of rings) {
    let ringTwiceArea = 0;
    let ringSx = 0;
    let ringSy = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[j]!;
      const b = ring[i]!;
      const cross = a.x * b.y - b.x * a.y;
      ringTwiceArea += cross;
      ringSx += (a.x + b.x) * cross;
      ringSy += (a.y + b.y) * cross;
    }
    twiceArea += ringTwiceArea;
    sx += ringSx;
    sy += ringSy;
  }
  if (Math.abs(twiceArea) < 1e-12) return null;
  const x = sx / (3 * twiceArea);
  const y = sy / (3 * twiceArea);
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

type Span = { x0: number; x1: number; y: number };

/** All inside intervals of a horizontal line, using even-odd pairing. */
function interiorSpansAtY(rings: Ring[], y: number): Span[] {
  const xs: number[] = [];
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[j]!;
      const b = ring[i]!;
      if ((a.y > y) !== (b.y > y)) {
        xs.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
      }
    }
  }
  xs.sort((a, b) => a - b);
  const spans: Span[] = [];
  for (let i = 0; i + 1 < xs.length; i += 2) {
    const x0 = xs[i]!;
    const x1 = xs[i + 1]!;
    if (x1 - x0 > 1e-9) spans.push({ x0, x1, y });
  }
  return spans;
}

/**
 * Compute a point that is actually inside the region. It prefers the true
 * centroid; for concave regions / ring holes whose centroid falls outside,
 * it evaluates horizontal scanlines across the bbox and picks the widest
 * interior span (midpoint). A 16×16 interior grid is the last-resort guard.
 */
export function interiorPointOfRings(rings: Ring[]): Pt {
  const bbox = bboxOfRings(rings);
  const center = {
    x: (bbox.minX + bbox.maxX) / 2,
    y: (bbox.minY + bbox.maxY) / 2,
  };
  const centroid = centroidOfRings(rings);
  if (centroid && regionContainsPoint(rings, centroid.x, centroid.y)) return centroid;

  const target = centroid ?? center;
  const height = bbox.maxY - bbox.minY;
  const width = bbox.maxX - bbox.minX;
  let best: { x: number; y: number; score: number } | null = null;
  const samples = 24;
  for (let i = 0; i < samples; i++) {
    const y = bbox.minY + ((i + 0.5) / samples) * height;
    for (const span of interiorSpansAtY(rings, y)) {
      const x = (span.x0 + span.x1) / 2;
      if (!regionContainsPoint(rings, x, y)) continue;
      // Widest span wins; proximity to the true centroid breaks ties.
      const score =
        span.x1 - span.x0 - Math.abs(y - target.y) * 0.01 - Math.abs(x - target.x) * 0.001;
      if (!best || score > best.score) best = { x, y, score };
    }
  }
  if (best) return { x: best.x, y: best.y };

  // Degenerate scanlines (all vertices on sampled lines): try a grid.
  for (let iy = 1; iy < 16; iy++) {
    for (let ix = 1; ix < 16; ix++) {
      const x = bbox.minX + (ix / 16) * width;
      const y = bbox.minY + (iy / 16) * height;
      if (regionContainsPoint(rings, x, y)) return { x, y };
    }
  }

  // Should be unreachable for the map's area-filtered polygons.
  return center;
}

export function geometryFromRings(rings: Ring[]): RegionGeometry {
  return { rings, bbox: bboxOfRings(rings), anchor: interiorPointOfRings(rings) };
}

export function geometryFromPath(d: string): RegionGeometry {
  return geometryFromRings(parseRegionPath(d));
}
