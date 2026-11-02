import { mulberry32, seedToInt } from "./prng.js";
import { isLand, terrainAt, type Terrain } from "./terrain.js";
import { chebyshev, type Coord } from "./coords.js";

export type TileSeed = Coord & { terrain: Terrain };

// Full deterministic grid for a world (dev 40x40 = 1600 tiles).
export function generateGrid(seed: string, size: number): TileSeed[] {
  const tiles: TileSeed[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      tiles.push({ x, y, terrain: terrainAt(seed, size, x, y) });
    }
  }
  return tiles;
}

// Spread-out land picks for capitals/spawns. Seeded shuffle + greedy
// min-Chebyshev spacing. Deterministic for the same input order.
export function pickSpreadStarts(
  seed: string,
  size: number,
  count: number,
  minDistance: number,
  landTiles: Coord[],
): Coord[] {
  const rng = mulberry32(seedToInt(`${seed}:starts`));
  const shuffled = [...landTiles];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
  }
  // Bias the first pick toward the map center (fair first capital).
  const center = { x: (size - 1) / 2, y: (size - 1) / 2 };
  const picked: Coord[] = [];
  // First pick: land tile nearest the center (deterministic, order-independent).
  let first: Coord | null = null;
  let firstDist = Infinity;
  for (const t of shuffled) {
    const d = chebyshev(t, center);
    if (d < firstDist) {
      firstDist = d;
      first = t;
    }
  }
  if (first) picked.push(first);
  for (const t of shuffled) {
    if (picked.length >= count) break;
    if (picked.some((p) => p.x === t.x && p.y === t.y)) continue;
    if (picked.every((p) => chebyshev(p, t) >= minDistance)) picked.push(t);
  }
  // Fallback: relax spacing rather than fail when the map is crowded.
  for (const t of shuffled) {
    if (picked.length >= count) break;
    if (picked.some((p) => p.x === t.x && p.y === t.y)) continue;
    picked.push(t);
  }
  return picked.slice(0, count);
}

export function landTilesOf(grid: TileSeed[]): Coord[] {
  return grid.filter((t) => isLand(t.terrain)).map(({ x, y }) => ({ x, y }));
}
