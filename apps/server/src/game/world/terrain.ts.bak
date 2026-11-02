import { gameConfig } from "../config.js";
import { tileHash } from "./prng.js";

export const TERRAINS = ["plains", "forest", "hill", "mountain", "water", "desert"] as const;
export type Terrain = (typeof TERRAINS)[number];

/**
 * How "equatorial" a row is: 1 at the middle of the map, 0 at either edge.
 * Phase A uses this to place a hot, dry belt of desert around the dangerous
 * heart of the world while keeping the polar margins free of it.
 */
export function equatorial(size: number, y: number): number {
  const half = (size - 1) / 2;
  if (half <= 0) return 1;
  return 1 - Math.abs(y - half) / half;
}

// Two-octave value noise from deterministic tile hashes, smoothed by
// averaging each octave with a neighbor-offset sample.
function noise2(seedInt: number, x: number, y: number, salt: number): number {
  const a = tileHash(seedInt, x, y, salt);
  const b = tileHash(seedInt, x + 13, y + 29, salt);
  const c = tileHash(seedInt, x * 2 + 5, y * 2 + 11, salt + 1000);
  return (a + b) / 4 + c / 2;
}

export function terrainAt(seed: string, size: number, x: number, y: number): Terrain {
  const t = gameConfig.world.terrain;
  // Readable map edge: outermost ring is always water.
  if (x === 0 || y === 0 || x === size - 1 || y === size - 1) return "water";
  const seedInt = tileHashSeed(seed);
  const elevation = noise2(seedInt, x, y, 7);
  const moisture = noise2(seedInt, x, y, 77);
  if (elevation < t.waterBelow) return "water";
  if (elevation > t.mountainAbove) return "mountain";
  if (elevation > t.hillAbove) return "hill";
  if (moisture > t.forestMoistureAbove) return "forest";
  // Phase A: hot AND dry lowland near the middle of the world reads as desert
  // rather than grass. Both gates are required, so the cold margins never grow
  // a desert and the wet middle never does either.
  if (moisture < t.desertBelow && equatorial(size, y) > t.desertWarmth) return "desert";
  return "plains";
}

function tileHashSeed(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function isLand(terrain: Terrain): boolean {
  return terrain !== "water";
}
