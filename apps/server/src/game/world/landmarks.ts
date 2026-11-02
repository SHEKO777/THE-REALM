import { gameConfig } from "../config.js";
import { chebyshev, inBounds, type Coord } from "./coords.js";
import { mulberry32, seedToInt } from "./prng.js";
import { isConquerableTerrain } from "../territory/conquest.js";
import { nearestLand, startingRegions } from "./regions.js";
import { terrainAt } from "./terrain.js";

// Phase 17: strategic locations. Pure + deterministic from the world seed, so
// server, seeding script and tests always agree without a DB round-trip.
//
// A landmark is only ever an ANCHOR TILE plus a footprint radius. Ownership is
// read from the anchor tile, never stored here â€” see prisma/schema.prisma.

export const LANDMARK_KINDS = ["CAPITAL", "FORTRESS", "STRONGHOLD", "OUTPOST", "MINE_SITE"] as const;
export type LandmarkKind = (typeof LANDMARK_KINDS)[number];

/** A generated site, exactly as the seeding script writes it. */
export type LandmarkSeed = { x: number; y: number; kind: LandmarkKind; name: string; radius: number };

export const LANDMARK_SPECS: Record<LandmarkKind, { radius: number; fortification: number }> = {
  // A ruler's seat: the biggest footprint and the toughest walls.
  CAPITAL: { radius: 3, fortification: 12 },
  FORTRESS: { radius: 2, fortification: 8 },
  STRONGHOLD: { radius: 2, fortification: 4 },
  OUTPOST: { radius: 1, fortification: 2 },
  MINE_SITE: { radius: 1, fortification: 1 },
};

export function landmarkSpec(kind: string): { radius: number; fortification: number } {
  return LANDMARK_SPECS[(LANDMARK_KINDS as readonly string[]).includes(kind) ? (kind as LandmarkKind) : "OUTPOST"];
}

// Deterministic medieval name parts. Combined by index so two clients naming the
// same landmark never disagree.
const NAME_HEAD = [
  "Ash", "Iron", "Storm", "Grim", "Raven", "Dawn", "Black", "High",
  "Ember", "Wolf", "Thorn", "Grey", "Cold", "Bright", "Deep", "Red",
];
const NAME_BODY = [
  "fen", "mere", "fell", "ridge", "wood", "gate", "wall", "ford",
  "hollow", "crag", "vale", "moor", "strand", "reach", "hold", "spire",
];
const NAME_TAIL = [
  "Keep", "Castle", "Fastness", "Bastion", "Tower", "Fort", "Citadel", "Redoubt",
  "Hold", "Ward", "Bulwark", "Shield", "Watch", "Stack", "Rock", "Crown",
];
const MINE_NAMES = [
  "Deepvein Mine", "Goldshaft Delve", "Cold Quarry", "Ironmouth Pit",
  "Sunglint Mine", "Blackrock Delve", "Stonereach Pit", "Emberseam Mine",
];

function nameFor(kind: LandmarkKind, pick: number): string {
  if (kind === "MINE_SITE") return MINE_NAMES[pick % MINE_NAMES.length]!;
  // Coprime strides through head/body/tail so the first sixteen names do not
  // all share one body and one suffix (stride 1 would give "Ashfen Keep",
  // "Ironfen Keep", "Stormfen Keep" ...).
  const head = NAME_HEAD[pick % NAME_HEAD.length]!;
  const body = NAME_BODY[(pick * 3) % NAME_BODY.length]!;
  const tail = NAME_TAIL[(pick * 7) % NAME_TAIL.length]!;
  return `${head}${body} ${tail}`;
}

// How many neutral landmarks a world of `size` carries. Scaled but bounded: a
// 256-wide realm gets ~28, which reads as a populated strategic map without
// turning every tile into a target.
export function landmarkBudget(size: number): number {
  return Math.max(8, Math.min(40, Math.round(size / 9)));
}

// Kind mix, ordered so the first entries are the rarest/most valuable.
function kindForSlot(i: number): LandmarkKind {
  if (i % 9 === 0) return "FORTRESS";
  if (i % 4 === 0) return "STRONGHOLD";
  if (i % 3 === 0) return "MINE_SITE";
  return "OUTPOST";
}

/**
 * Deterministic scatter of NEUTRAL strategic locations.
 *
 * Landmarks are seeded inside and around the homelands (so every ruler has
 * real targets within reach) and across the open map, always on holdable land,
 * always at least `minGap` tiles from each other so each reads as a distinct
 * place rather than a blob.
 */
export function generateLandmarks(
  seed: string,
  size: number,
  opts: { count?: number; minGap?: number } = {},
): LandmarkSeed[] {
  const count = opts.count ?? landmarkBudget(size);
  const minGap = opts.minGap ?? Math.max(6, Math.round(size / 28));
  const regions = startingRegions(seed, size, gameConfig.world.startingRegionCount);
  const rng = mulberry32(seedToInt(`${seed}:landmarks`));
  const placed: Coord[] = [];
  const out: LandmarkSeed[] = [];

  const tryPlace = (target: Coord, kind: LandmarkKind, index: number): boolean => {
    const spot = nearestLand(`${seed}:lm${index}`, size, target);
    if (!inBounds(size, spot.x, spot.y)) return false;
    if (!isConquerableTerrain(terrainAt(seed, size, spot.x, spot.y))) return false;
    if (placed.some((p) => chebyshev(p, spot) < minGap)) return false;
    const spec = LANDMARK_SPECS[kind];
    placed.push(spot);
    out.push({ x: spot.x, y: spot.y, kind, name: nameFor(kind, index), radius: spec.radius });
    return true;
  };

  for (let i = 0; i < count; i++) {
    const kind = kindForSlot(i);
    // Two thirds of the budget orbits the homelands (targets a ruler can reach
    // early); the rest wanders the wider realm.
    const region = regions[i % regions.length]!;
    const ring = region.radius + 3 + Math.floor(rng() * (size / 12));
    const ang = rng() * Math.PI * 2;
    const nearRegion = i % 3 !== 2;
    const target: Coord = nearRegion
      ? { x: region.center.x + Math.round(Math.cos(ang) * ring), y: region.center.y + Math.round(Math.sin(ang) * ring) }
      : { x: 2 + Math.floor(rng() * (size - 4)), y: 2 + Math.floor(rng() * (size - 4)) };
    // A couple of nudges in case the first spot was taken or is unholdable.
    if (!tryPlace(target, kind, i)) {
      if (!tryPlace({ x: target.x + minGap, y: target.y }, kind, i)) {
        tryPlace({ x: target.x, y: target.y + minGap }, kind, i);
      }
    }
  }
  return out;
}

/**
 * Footprint of a landmark: the tiles a conquest transfers with it.
 *
 * Rules keep this safe and readable:
 *  - only holdable terrain (never water/mountain, never a capital tile),
 *  - never the requester's own tiles,
 *  - only land belonging to the holder being defeated â€” a third ruler's tile
 *    sitting inside the radius is never swept up,
 *  - the anchor itself is always included.
 *
 * The caller still applies the ownership write conditionally on the pre-battle
 * owner, so a rival arriving later cannot cause a lost update.
 */
export function footprintTiles<
  T extends Coord & { terrain: string; isCapital: boolean; ownerPlayerId: string | null },
>(
  anchor: Coord,
  radius: number,
  tiles: T[],
  requesterPlayerId: string,
  defenderPlayerId: string | null,
  exclude: Set<string> = new Set(),
): T[] {
  const out: T[] = [];
  for (const t of tiles) {
    if (chebyshev(t, anchor) > radius) continue;
    if (!isConquerableTerrain(t.terrain)) continue;
    if (t.isCapital) continue;
    if (exclude.has(`${t.x},${t.y}`)) continue;
    if (t.ownerPlayerId === requesterPlayerId) continue;
    if (t.ownerPlayerId !== null && t.ownerPlayerId !== defenderPlayerId) continue;
    out.push(t);
  }
  if (!out.some((c) => c.x === anchor.x && c.y === anchor.y)) {
    const self = tiles.find((c) => c.x === anchor.x && c.y === anchor.y);
    if (self) out.push(self);
  }
  return out;
}
