import { describe, expect, it } from "vitest";
import { gameConfig } from "../src/game/config.js";
import { chebyshev, inBounds, isAdjacent, manhattan, neighbors } from "../src/game/world/coords.js";
import { generateGrid, landTilesOf, pickSpreadStarts } from "../src/game/world/layout.js";
import { seedToInt } from "../src/game/world/prng.js";
import { isLand, terrainAt } from "../src/game/world/terrain.js";

const SEED = "the-realm-test-world-v1";
const SIZE = 40;

describe("deterministic generation", () => {
  it("same seed produces the same grid", () => {
    const a = generateGrid(SEED, SIZE);
    const b = generateGrid(SEED, SIZE);
    expect(a).toEqual(b);
    expect(a).toHaveLength(SIZE * SIZE);
  });

  it("different seeds produce different grids", () => {
    const a = generateGrid(SEED, SIZE);
    const b = generateGrid("another-seed", SIZE);
    expect(a).not.toEqual(b);
  });

  it("seed hashing is stable", () => {
    expect(seedToInt(SEED)).toBe(seedToInt(SEED));
  });

  it("border ring is always water, interior varies", () => {
    expect(terrainAt(SEED, SIZE, 0, 0)).toBe("water");
    expect(terrainAt(SEED, SIZE, SIZE - 1, SIZE - 1)).toBe("water");
    const terrains = new Set(generateGrid(SEED, SIZE).map((t) => t.terrain));
    expect(terrains.has("plains")).toBe(true);
    expect(terrains.size).toBeGreaterThan(2);
  });

  it("capital picks are deterministic and on land", () => {
    const land = landTilesOf(generateGrid(SEED, SIZE));
    const a = pickSpreadStarts(SEED, SIZE, 5, 6, land);
    const b = pickSpreadStarts(SEED, SIZE, 5, 6, land);
    expect(a).toEqual(b);
    expect(a).toHaveLength(5);
    for (const p of a) {
      expect(isLand(terrainAt(SEED, SIZE, p.x, p.y))).toBe(true);
    }
  });

  it("capitals on a real-size realm honour the configured minimum spacing", () => {
    // The configured spacing is written for the shipped 256x256 realm, so this
    // runs against a world of that class rather than a toy grid.
    const S = 256;
    const land = landTilesOf(generateGrid(SEED, S));
    expect(land.length).toBeGreaterThan(1000);
    const starts = pickSpreadStarts(SEED, S, 5, gameConfig.world.capitalMinDistance, land);
    expect(starts).toHaveLength(5);
    for (const p of starts) {
      expect(p.x).toBeGreaterThanOrEqual(1);
      expect(p.y).toBeGreaterThanOrEqual(1);
      expect(p.x).toBeLessThanOrEqual(S - 2);
      expect(p.y).toBeLessThanOrEqual(S - 2);
      expect(isLand(terrainAt(SEED, S, p.x, p.y))).toBe(true);
    }
    for (let i = 0; i < starts.length; i++) {
      for (let j = i + 1; j < starts.length; j++) {
        expect(chebyshev(starts[i]!, starts[j]!)).toBeGreaterThanOrEqual(gameConfig.world.capitalMinDistance);
      }
    }
  });
});

describe("coordinates and 8-direction adjacency", () => {
  it("all 8 surrounding tiles are adjacent, center is not", () => {
    const c = { x: 5, y: 5 };
    const expected = [
      [-1, -1], [0, -1], [1, -1],
      [-1, 0], [1, 0],
      [-1, 1], [0, 1], [1, 1],
    ];
    for (const [dx, dy] of expected) {
      expect(isAdjacent(c, { x: 5 + dx!, y: 5 + dy! })).toBe(true);
    }
    expect(isAdjacent(c, c)).toBe(false);
    expect(isAdjacent(c, { x: 7, y: 5 })).toBe(false);
    expect(isAdjacent(c, { x: 5, y: 8 })).toBe(false);
  });

  it("distances", () => {
    expect(chebyshev({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(4);
    expect(manhattan({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(7);
  });

  it("neighbors() clips to bounds", () => {
    expect(neighbors(SIZE, 0, 0)).toHaveLength(3);
    expect(neighbors(SIZE, 20, 20)).toHaveLength(8);
    expect(inBounds(SIZE, -1, 0)).toBe(false);
    expect(inBounds(SIZE, SIZE, 0)).toBe(false);
    expect(inBounds(SIZE, 0, 0)).toBe(true);
  });
});
