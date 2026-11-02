// Phase 21: boss lair placement. Pure + deterministic from the world seed: the
// seeding script, tests and (later) clients all agree without a DB round-trip.
//
// Three WORLD bosses sit on the difficulty gradient (MID, INNER, CORE) and
// three BLACKSMITH bosses hold recipe unlocks (MID + two INNER). Every lair
// lands on holdable, unowned-feeling wilderness (ownership is checked live at
// seed time, never stored here), spaced apart so each reads as a destination.

import { mulberry32, seedToInt } from "./prng.js";
import { chebyshev, type Coord } from "./coords.js";
import { isConquerableTerrain } from "../territory/conquest.js";
import { difficultyAt, type DifficultyBand } from "../difficulty.js";
import { nearestLand } from "./regions.js";
import { terrainAt } from "./terrain.js";

export type LairSpec = {
  key: string;
  name: string;
  kind: "WORLD" | "BLACKSMITH";
  /** Desired difficulty band; the placed tile's real band sets power. */
  band: DifficultyBand;
  recipeId: string | null;
  baseHp: number;
};

export const LAIR_SPECS: LairSpec[] = [
  { key: "wyrm-core", name: "Ancient Wyrm", kind: "WORLD", band: "CORE", recipeId: null, baseHp: 2000 },
  { key: "king-inner", name: "The Mountain King", kind: "WORLD", band: "INNER", recipeId: null, baseHp: 2000 },
  { key: "tyrant-mid", name: "Fen Tyrant", kind: "WORLD", band: "MID", recipeId: null, baseHp: 2000 },
  { key: "smith-ember", name: "Ember Smith", kind: "BLACKSMITH", band: "INNER", recipeId: "runeblade", baseHp: 1200 },
  { key: "smith-deep", name: "The Deep Smith", kind: "BLACKSMITH", band: "MID", recipeId: "dragonscale_armor", baseHp: 1200 },
  { key: "smith-frost", name: "Hilda Frostforge", kind: "BLACKSMITH", band: "INNER", recipeId: "wyrmeye_amulet", baseHp: 1200 },
];

export type LairSeed = LairSpec & { x: number; y: number; powerMult: number; maxHp: number };

const MIN_GAP = 10;

/** Centrality band approximated without the world: 0 rim .. 1 heart. */
function bandOf(size: number, x: number, y: number): DifficultyBand {
  return difficultyAt(size, x, y).band;
}

/**
 * Deterministic lair scatter. Each spec wants its difficulty band; candidates
 * are drawn from a seeded RNG and snapped to holdable land, rejecting lairs
 * too close to an already-placed one. Pure: same (seed, size) → same lairs.
 */
export function generateLairs(seed: string, size: number): LairSeed[] {
  const rng = mulberry32(seedToInt(`${seed}:lairs`));
  const placed: Coord[] = [];
  const out: LairSeed[] = [];
  for (const spec of LAIR_SPECS) {
    let spot: Coord | null = null;
    for (let attempt = 0; attempt < 60 && !spot; attempt++) {
      const x = 4 + Math.floor(rng() * (size - 8));
      const y = 4 + Math.floor(rng() * (size - 8));
      if (bandOf(size, x, y) !== spec.band) continue;
      const land = nearestLand(`${seed}:lair:${spec.key}`, size, { x, y }, 12);
      if (!isConquerableTerrain(terrainAt(seed, size, land.x, land.y))) continue;
      if (placed.some((p) => chebyshev(p, land) < MIN_GAP)) continue;
      spot = land;
    }
    if (!spot) continue; // budget, not promise: a crowded map yields fewer lairs
    placed.push(spot);
    const powerMult = difficultyAt(size, spot.x, spot.y).enemyPowerMult;
    out.push({ ...spec, x: spot.x, y: spot.y, powerMult, maxHp: Math.round(spec.baseHp * powerMult) });
  }
  return out;
}
