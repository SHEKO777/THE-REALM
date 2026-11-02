import { describe, expect, it } from "vitest";
import { gameConfig } from "../src/game/config.js";
import { isLand, terrainAt } from "../src/game/world/terrain.js";
import {
  REGION_COUNT,
  REGION_RADIUS,
  nearestLand,
  pickRegionForSlot,
  regionCounts,
  startingRegions,
} from "../src/game/world/regions.js";

const SEED = "regions-test-seed";

describe("world size + starting regions (Phase 16)", () => {
  it("ships a 50x50 realm split into 5 homelands", () => {
    // Phase A: the playable world was reduced from 256x256 (65536 tiles) to
    // 50x50 (2500 tiles) -- a fraction of the tiles, same generation rules.
    expect(gameConfig.world.defaultSize).toBe(50);
    expect(gameConfig.world.defaultSize ** 2).toBe(2500);
    expect(gameConfig.world.chunkSize).toBe(16);
    expect(gameConfig.world.maxViewportTiles).toBe(4096);
    expect(gameConfig.world.startingRegionCount).toBe(REGION_COUNT);
    expect(REGION_COUNT).toBe(5);
  });

  it("produces 5 deterministic homelands on land, inside the realm", () => {
    const a = startingRegions(SEED, 256, 5);
    const b = startingRegions(SEED, 256, 5);
    expect(a).toEqual(b);
    expect(a).toHaveLength(5);
    expect(a.map((r) => r.index)).toEqual([0, 1, 2, 3, 4]);

    const names = new Set(a.map((r) => r.name));
    expect(names.size).toBe(5);

    const seen = new Set<string>();
    for (const r of a) {
      expect(r.radius).toBe(REGION_RADIUS);
      expect(r.center.x).toBeGreaterThanOrEqual(1);
      expect(r.center.y).toBeGreaterThanOrEqual(1);
      expect(r.center.x).toBeLessThanOrEqual(254);
      expect(r.center.y).toBeLessThanOrEqual(254);
      expect(isLand(terrainAt(SEED, 256, r.center.x, r.center.y))).toBe(true);
      const key = `${r.center.x},${r.center.y}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
  });

  it("scales the ring with the realm so homelands stay spread out", () => {
    const small = startingRegions(SEED, 64, 5);
    const large = startingRegions(SEED, 256, 5);
    // Both land inside their own bounds.
    for (const r of small) {
      expect(r.center.x).toBeLessThan(64);
      expect(r.center.y).toBeLessThan(64);
    }
    // The bigger realm places them on a wider ring, not the same coordinates.
    expect(JSON.stringify(small)).not.toBe(JSON.stringify(large));
  });

  it("nearestLand snaps a water target onto reachable land, bounded", () => {
    // A deliberately silly target still resolves to something on land.
    const spot = nearestLand(SEED, 256, { x: 0, y: 0 });
    expect(spot.x).toBeGreaterThanOrEqual(1);
    expect(spot.y).toBeGreaterThanOrEqual(1);
    expect(isLand(terrainAt(SEED, 256, spot.x, spot.y))).toBe(true);
    // Deterministic.
    expect(nearestLand(SEED, 256, { x: 0, y: 0 })).toEqual(spot);
  });
});

describe("homeland assignment", () => {
  it("regionCounts tallies only in-range indices", () => {
    expect(regionCounts([], 5)).toEqual([0, 0, 0, 0, 0]);
    expect(regionCounts([0, 0, 2, -1, 9], 5)).toEqual([2, 0, 1, 0, 0]);
    expect(regionCounts([4, 4, 4], 5)).toEqual([0, 0, 0, 0, 3]);
  });

  it("pickRegionForSlot always fills the emptiest homeland, ties to lowest index", () => {
    expect(pickRegionForSlot([0, 0, 0, 0, 0])).toBe(0);
    expect(pickRegionForSlot([3, 1, 1, 1, 1])).toBe(1);
    expect(pickRegionForSlot([2, 2, 0, 5, 5])).toBe(2);
    expect(pickRegionForSlot([1, 1, 1, 1, 0])).toBe(4);
  });

  it("distributes 12 new rulers evenly across 5 homelands", () => {
    const counts = new Array<number>(5).fill(0);
    const chosen: number[] = [];
    for (let i = 0; i < 12; i++) {
      const slot = pickRegionForSlot(counts);
      counts[slot] = (counts[slot] ?? 0) + 1;
      chosen.push(slot);
    }
    expect(chosen).toHaveLength(12);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(12);
    // Greedy min-fill: the spread is never wider than 1 between homelands.
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
    expect(counts).toEqual([3, 3, 2, 2, 2]);
  });
});