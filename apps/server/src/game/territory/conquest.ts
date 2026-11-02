import { isAdjacent } from "../world/coords.js";

// Terrain a ruler can actually HOLD. Water and mountains are impassable or
// unconquerable barriers: armies march through mountains but cannot settle them.
// Desert is dry but settled ground, so it is holdable.
const CONQUERABLE = new Set(["plains", "forest", "hill", "desert"]);

export function isConquerableTerrain(terrain: string): boolean {
  return CONQUERABLE.has(terrain);
}

export type ConquestCheck =
  | { ok: true }
  | {
      ok: false;
      code: "BLOCKED_TERRAIN" | "OWN_TARGET" | "CAPITAL_IMMUNE" | "NOT_ADJACENT" | "NO_TERRITORY" | "CASTLE_PROTECTED";
      message: string;
    };

// Pure eligibility check shared by the conquest-info endpoint and the march
// transaction. The transaction re-runs it against fresh DB state.
//
// Map Phase 13B: `adjacent` is caller-supplied. Grid callers pass exactly the
// historical computation (8-direction Chebyshev of `target` against
// `ownedTiles`); region-world callers pass edge-adjacency from the TileEdge
// graph (`anyNeighbourOwned`), because synthetic region coordinates must never
// be measured with grid math. When omitted, the legacy Chebyshev computation
// applies — identical behaviour to Phase 16 for every existing caller/test.
export function checkConquerable(args: {
  terrain: string;
  ownerPlayerId: string | null;
  requesterPlayerId: string;
  isCapital: boolean;
  /** True when the target is a protected trade-castle tile. */
  isCastle?: boolean;
  target: { x: number; y: number };
  ownedTiles: { x: number; y: number }[];
  /** Pre-computed adjacency (region worlds supply edge-adjacency). */
  adjacent?: boolean;
}): ConquestCheck {
  if (args.isCastle) {
    return { ok: false, code: "CASTLE_PROTECTED", message: "Trade castles are protected neutral ground." };
  }
  if (args.ownedTiles.length === 0) {
    return { ok: false, code: "NO_TERRITORY", message: "You hold no land to march from." };
  }
  if (!isConquerableTerrain(args.terrain)) {
    return { ok: false, code: "BLOCKED_TERRAIN", message: `${args.terrain} cannot be held.` };
  }
  if (args.ownerPlayerId === args.requesterPlayerId) {
    return { ok: false, code: "OWN_TARGET", message: "You already hold this tile." };
  }
  if (args.isCapital) {
    return { ok: false, code: "CAPITAL_IMMUNE", message: "Capitals cannot be conquered." };
  }
  const adjacent = args.adjacent ?? args.ownedTiles.some((t) => isAdjacent(t, args.target));
  if (!adjacent) {
    return {
      ok: false,
      code: "NOT_ADJACENT",
      message: "Conquest requires a tile adjacent to land you already hold.",
    };
  }
  return { ok: true };
}
