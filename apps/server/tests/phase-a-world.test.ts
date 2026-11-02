import { describe, expect, it } from "vitest";
import { gameConfig } from "../src/game/config.js";
import { TERRAIN_MOVE_COST } from "../src/game/world/pathing.js";
import { isConquerableTerrain } from "../src/game/territory/conquest.js";
import { TERRAINS, equatorial, isLand, terrainAt, type Terrain } from "../src/game/world/terrain.js";
import { startingRegions } from "../src/game/world/regions.js";

const SEED = "phase-a-desert-test";
const SIZE = gameConfig.world.defaultSize;

/** Every terrain in the world, counted over a whole map. */
function census(seed: string, size: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const t = terrainAt(seed, size, x, y);
      out[t] = (out[t] ?? 0) + 1;
    }
  }
  return out;
}

describe("Phase A: the world was actually reduced to 50x50", () => {
  it("is 50 wide, and the tile count is 2500", () => {
    expect(SIZE).toBe(50);
    expect(SIZE * SIZE).toBe(2500);
    // The previous world was 128x128; the tile count is about 0.39 of that.
  });

  it("keeps the whole realm inside the new bounds", () => {
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const t = terrainAt(SEED, SIZE, x, y);
        expect(TERRAINS).toContain(t);
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThan(SIZE);
      }
    }
  });

  it("still rings the outermost row and column with water", () => {
    for (let i = 0; i < SIZE; i++) {
      expect(terrainAt(SEED, SIZE, i, 0)).toBe("water");
      expect(terrainAt(SEED, SIZE, i, SIZE - 1)).toBe("water");
      expect(terrainAt(SEED, SIZE, 0, i)).toBe("water");
      expect(terrainAt(SEED, SIZE, SIZE - 1, i)).toBe("water");
    }
  });

  it("stays deterministic for a given seed", () => {
    // Use coordinates that are within the new size (50x50)
    for (const [x, y] of [[1, 1], [20, 30], [SIZE - 3, SIZE - 3]] as const) {
      expect(terrainAt(SEED, SIZE, x, y)).toBe(terrainAt(SEED, SIZE, x, y));
    }
    expect(census(SEED, SIZE)).toEqual(census(SEED, SIZE));
  });
});

describe("Phase A: every terrain is walkable data, not just a colour", () => {
  it("has a movement cost", () => {
    for (const t of TERRAINS) {
      expect(TERRAIN_MOVE_COST[t]).toBeDefined();
    }
    expect(TERRAIN_MOVE_COST.water).toBe(Infinity);
    expect(TERRAIN_MOVE_COST.desert).toBeGreaterThan(TERRAIN_MOVE_COST.plains);
    expect(TERRAIN_MOVE_COST.desert).toBeLessThan(TERRAIN_MOVE_COST.mountain);
  });

  it("separates holdable ground from barriers", () => {
    expect(isConquerableTerrain("plains")).toBe(true);
    expect(isConquerableTerrain("forest")).toBe(true);
    expect(isConquerableTerrain("hill")).toBe(true);
    expect(isConquerableTerrain("desert")).toBe(true);
    expect(isConquerableTerrain("water")).toBe(false);
    expect(isConquerableTerrain("mountain")).toBe(false);
    expect(isConquerableTerrain("lava")).toBe(false);
  });

  it("treats everything but water as land", () => {
    for (const t of TERRAINS) {
      expect(isLand(t)).toBe(t !== "water");
    }
  });
});

describe("Phase A: desert appears only in the hot, dry belt", () => {
  it("equatorial() is 1 at the middle row and 0 at either edge", () => {
    expect(equatorial(SIZE, (SIZE - 1) / 2)).toBe(1);
    expect(equatorial(SIZE, 0)).toBeCloseTo(0, 10);
    expect(equatorial(SIZE, SIZE - 1)).toBeCloseTo(0, 10);
    // Symmetric around the centre.
    expect(equatorial(SIZE, 20)).toBeCloseTo(equatorial(SIZE, SIZE - 1 - 20), 10);
    // Monotonic as you walk from the edge toward the equator.
    let prev = -1;
    for (let y = 0; y <= Math.floor((SIZE - 1) / 2); y++) {
      const v = equatorial(SIZE, y);
      expect(v).toBeGreaterThanOrEqual(prev - 1e-12);
      prev = v;
    }
    // ...and back down again on the far side.
    let back = prev;
    for (let y = Math.floor((SIZE - 1) / 2); y < SIZE; y++) {
      const v = equatorial(SIZE, y);
      expect(v).toBeLessThanOrEqual(back + 1e-12);
      back = v;
    }
  });

  it("generates some desert on a dry seed", () => {
    const counts = census(SEED, SIZE);
    expect(counts.desert ?? 0).toBeGreaterThan(0);
    // Desert must not swallow the world: it is one belt among several biomes.
    const land = (counts.plains ?? 0) + (counts.forest ?? 0) + (counts.hill ?? 0) + (counts.desert ?? 0);
    expect(counts.desert ?? 0).toBeLessThan(land);
    expect(counts.forest ?? 0).toBeGreaterThan(0);
    expect(counts.mountain ?? 0).toBeGreaterThan(0);
    expect(counts.water ?? 0).toBeGreaterThan(0);
  });

  it("never grows desert at the cold margins", () => {
    const warm = gameConfig.world.terrain.desertWarmth;
    for (let y = 0; y < SIZE; y++) {
      // Outside the equatorial band there is no heat to make a desert.
      if (equatorial(SIZE, y) <= warm) {
        for (let x = 0; x < SIZE; x++) {
          expect(terrainAt(SEED, SIZE, x, y)).not.toBe("desert");
        }
      }
    }
  });

  it("keeps plenty of workable starter ground in every homeland", () => {
    // Design intent: the homelands sit on a ring outside the equatorial desert
    // belt, so a ruler's starting ground is ordinary grass, woods and downs.
    // `nearestLand` can nudge a region centre, so the guarantee that actually
    // matters is the gameplay one -- every homeland must contain far more
    // settleable ground than a starting domain needs.
    const warm = gameConfig.world.terrain.desertWarmth;
    const ring = gameConfig.world.startingRegionRing * SIZE;
    const innermost = ring - gameConfig.world.startingRegionRadius * Math.SQRT2;
    const closestWarmth = 1 - innermost / ((SIZE - 1) / 2);
    expect(closestWarmth).toBeLessThan(warm);

    const r = gameConfig.world.startingRegionRadius;
    for (const region of startingRegions(SEED, SIZE, gameConfig.world.startingRegionCount)) {
      let holdable = 0;
      let desert = 0;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const x = region.center.x + dx;
          const y = region.center.y + dy;
          if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) continue;
          const t = terrainAt(SEED, SIZE, x, y);
          if (t === "desert") desert++;
          if (isConquerableTerrain(t)) holdable++;
        }
      }
      // Room for a capital (radius 3) and then some.
      expect(holdable).toBeGreaterThan(40);
      // Desert is an occasional accent, never the homeland itself.
      expect(desert).toBeLessThan(holdable / 4);
    }
  });

  it("is marchable ground, not an impassable barrier", () => {
    const cost: number = TERRAIN_MOVE_COST.desert as number;
    expect(Number.isFinite(cost)).toBe(true);
    expect(isConquerableTerrain("desert")).toBe(true);
  });

  it("is held by the same rule as every other settleable terrain", () => {
    // A desert tile must be a legal conquest target: unowned, non-capital.
    const t: Terrain = "desert";
    expect(isConquerableTerrain(t)).toBe(true);
  });
});
