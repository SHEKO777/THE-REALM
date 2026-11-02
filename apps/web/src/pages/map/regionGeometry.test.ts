import { describe, expect, it } from "vitest";
import { getWorldB } from "./worldB";
import {
  bboxOfRings,
  centroidOfRings,
  geometryFromPath,
  geometryFromRings,
  interiorPointOfRings,
  parseRegionPath,
  regionContainsPoint,
} from "./regionGeometry";

/**
 * Anchoring tests for the real Version B geometry. The old `cx/cy` formula
 * (vertex sum / area) failed every region, so these tests assert the actual
 * rendered path and the marker anchor agree, not merely that a function runs.
 */

function fnv1a(parts: Iterable<string>): number {
  let h = 2166136261 >>> 0;
  for (const s of parts) {
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
  }
  return h >>> 0;
}

describe("polygon anchor math", () => {
  it("parses every ring of a multi-cycle path (outer ring + hole)", () => {
    const rings = parseRegionPath("M0 0L100 0L100 100L0 100ZM40 40L60 40L60 60L40 60Z");
    expect(rings).toHaveLength(2);
    expect(rings[0]).toHaveLength(4);
    expect(rings[1]![0]).toEqual({ x: 40, y: 40 });
    expect(parseRegionPath("not a path")).toEqual([]);
  });

  it("computes the true area centroid, not a vertex sum", () => {
    const square = parseRegionPath("M0 0L100 0L100 100L0 100Z");
    expect(centroidOfRings(square)).toEqual({ x: 50, y: 50 });
    const offset = parseRegionPath("M700 1200L744 1200L744 1265L700 1265Z");
    const offsetCentroid = centroidOfRings(offset)!;
    expect(offsetCentroid.x).toBeCloseTo(722, 9);
    expect(offsetCentroid.y).toBeCloseTo(1232.5, 9);
  });

  it("moves the anchor inside a concave region whose centroid falls outside", () => {
    // L-shape: the true centroid is in the missing upper-right quadrant.
    const rings = parseRegionPath("M0 0L100 0L100 20L20 20L20 100L0 100Z");
    const centroid = centroidOfRings(rings)!;
    expect(regionContainsPoint(rings, centroid.x, centroid.y)).toBe(false);
    const anchor = interiorPointOfRings(rings);
    expect(regionContainsPoint(rings, anchor.x, anchor.y)).toBe(true);
  });

  it("moves the anchor out of a polygon hole", () => {
    const rings = parseRegionPath("M0 0L100 0L100 100L0 100ZM40 40L60 40L60 60L40 60Z");
    const centroid = centroidOfRings(rings)!;
    expect(centroid).toEqual({ x: 50, y: 50 });
    expect(regionContainsPoint(rings, centroid.x, centroid.y)).toBe(false);
    const anchor = interiorPointOfRings(rings);
    expect(regionContainsPoint(rings, anchor.x, anchor.y)).toBe(true);
    expect(ringContainsHole(rings, anchor)).toBe(false);
  });

  it("parses a rendered region path exactly as geometryFromRings does", () => {
    const d = "M10.25 -4.5L30 8L12 20Z";
    const fromPath = geometryFromPath(d);
    const fromRings = geometryFromRings(parseRegionPath(d));
    expect(fromPath).toEqual(fromRings);
    expect(bboxOfRings(fromPath.rings)).toEqual({ minX: 10.25, minY: -4.5, maxX: 30, maxY: 20 });
  });
});

describe("real Version B region anchors", () => {
  it(
    "anchors all 7,482 markers inside their own rendered polygons and keeps geometry unchanged",
    () => {
      const world = getWorldB();
      expect(world.regions).toHaveLength(7482);

      // Geometry/ids/colours must be byte-identical to the approved map; only
      // the derived anchor fields are corrected by this task.
      expect(fnv1a(world.regions.map((r) => `${r.id}:${r.d}:${r.color}`))).toBe(1907404460);
      expect(fnv1a(world.regions.slice(0, 4000).map((r) => `${r.id}:${r.d}:${r.color}`))).toBe(3543538630);

      const anchors = new Set<string>();
      let outside = 0;
      let mismatched = 0;
      for (const r of world.regions) {
        const geometry = geometryFromPath(r.d);
        const rings = geometry.rings;
        if (!regionContainsPoint(rings, r.cx, r.cy)) outside++;
        if (Math.abs(geometry.anchor.x - r.cx) > 1e-9 || Math.abs(geometry.anchor.y - r.cy) > 1e-9) {
          mismatched++;
        }
        const b = geometry.bbox;
        if (r.cx < b.minX || r.cx > b.maxX || r.cy < b.minY || r.cy > b.maxY) outside++;
        anchors.add(`${r.cx},${r.cy}`);
      }
      expect(outside).toBe(0); // the old implementation failed all 7,482
      expect(mismatched).toBe(0); // world anchors are exactly the rendered-path anchors
      expect(anchors.size).toBe(7482); // every region has its own position
    },
    30_000,
  );

  it("places adjacent real regions at distinct positions inside their own shapes", () => {
    const world = getWorldB();
    const a = geometryFromPath(world.regions[0]!.d);
    const b = geometryFromPath(world.regions[1]!.d);
    expect(Math.hypot(a.anchor.x - b.anchor.x, a.anchor.y - b.anchor.y)).toBeGreaterThan(10);
    expect(regionContainsPoint(a.rings, a.anchor.x, a.anchor.y)).toBe(true);
    expect(regionContainsPoint(b.rings, b.anchor.x, b.anchor.y)).toBe(true);
    expect(regionContainsPoint(a.rings, b.anchor.x, b.anchor.y)).toBe(false);
    expect(regionContainsPoint(b.rings, a.anchor.x, a.anchor.y)).toBe(false);
  });
});

function ringContainsHole(rings: ReturnType<typeof parseRegionPath>, p: { x: number; y: number }): boolean {
  return rings.length > 1 && regionContainsPoint([rings[1]!], p.x, p.y);
}
