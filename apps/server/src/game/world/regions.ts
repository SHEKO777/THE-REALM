import { mulberry32, seedToInt } from "./prng.js";
import { isLand, terrainAt } from "./terrain.js";
import { chebyshev, type Coord } from "./coords.js";

export type StartingRegion = {
  index: number;
  name: string;
  center: Coord;
  radius: number;
};

const REGION_NAMES = [
  "Ashvale March",
  "Stormcoast Reach",
  "Ironwood Hollow",
  "Sunken Fen",
  "Highmoor Cantred",
  "Greywater Shelf",
  "Ember Downs",
  "Northrend Bailiwick",
];

export const REGION_COUNT = 5;
export const REGION_RADIUS = 12;

// Deterministic outward spiral from a seed point until land is found.
// Bounded so a fully-water world resolves instead of hanging.
export function nearestLand(seed: string, size: number, from: Coord, maxRadius = 96): Coord {
  const clamp = (v: number) => Math.max(1, Math.min(size - 2, v));
  const start = { x: clamp(from.x), y: clamp(from.y) };
  if (isLand(terrainAt(seed, size, start.x, start.y))) return start;
  for (let r = 1; r <= maxRadius; r++) {
    const rng = mulberry32(seedToInt(`${seed}:land:${start.x}:${start.y}:${r}`));
    const steps = Math.max(8, r * 8);
    const offset = Math.floor(rng() * steps);
    for (let i = 0; i < steps; i++) {
      const ang = ((offset + i) / steps) * Math.PI * 2;
      const x = clamp(Math.round(start.x + Math.cos(ang) * r));
      const y = clamp(Math.round(start.y + Math.sin(ang) * r));
      if (isLand(terrainAt(seed, size, x, y))) return { x, y };
    }
  }
  return start;
}

// The homelands: `count` evenly spaced points on a ring around the map center,
// each snapped to the nearest land tile. Pure + deterministic for a seed/size,
// so server, client, and tests always agree.
export function startingRegions(
  seed: string,
  size: number,
  count = REGION_COUNT,
  ringFraction = 0.34,
): StartingRegion[] {
  const radius = Math.max(8, Math.round(size * ringFraction));
  const center = (size - 1) / 2;
  const out: StartingRegion[] = [];
  const taken: Coord[] = [];
  for (let i = 0; i < count; i++) {
    const ang = (i / count) * Math.PI * 2 - Math.PI / 2;
    const target = {
      x: Math.round(center + Math.cos(ang) * radius),
      y: Math.round(center + Math.sin(ang) * radius),
    };
    let spot = nearestLand(seed, size, target);
    // Nudge apart any two homelands that collapsed onto the same land mass.
    for (let guard = 0; guard < 8 && taken.some((t) => chebyshev(spot, t) < REGION_RADIUS); guard++) {
      spot = nearestLand(`${seed}:nudge${i}:${guard}`, size, {
        x: spot.x + REGION_RADIUS + 2,
        y: spot.y + (guard % 2 === 0 ? 0 : REGION_RADIUS + 2),
      });
    }
    taken.push(spot);
    out.push({ index: i, name: REGION_NAMES[i % REGION_NAMES.length]!, center: spot, radius: REGION_RADIUS });
  }
  return out;
}

// Region index for a new ruler: the homeland with the fewest current rulers.
// Ties break toward the lowest index.
export function pickRegionForSlot(existingCounts: number[]): number {
  let best = 0;
  for (let i = 1; i < existingCounts.length; i++) {
    if ((existingCounts[i] ?? 0) < (existingCounts[best] ?? 0)) best = i;
  }
  return best;
}

// Counters per region from a list of already-assigned indices.
export function regionCounts(assigned: readonly number[], count: number): number[] {
  const out = new Array<number>(count).fill(0);
  for (const i of assigned) {
    if (i >= 0 && i < count) out[i] = (out[i] ?? 0) + 1;
  }
  return out;
}
