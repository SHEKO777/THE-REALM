import { isAdjacent } from "../world/coords.js";

// Terrain allowlist for claims. Water/mountain blocked; unblocks later
// without schema change. Centralized here, never in route logic.
const CLAIMABLE = new Set(["plains", "forest", "hill"]);

export function isClaimableTerrain(terrain: string): boolean {
  return CLAIMABLE.has(terrain);
}

export type ClaimCheck =
  | { ok: true }
  | { ok: false; code: "BLOCKED_TERRAIN" | "ALREADY_OWNED" | "ALREADY_CLAIMED" | "NOT_ADJACENT"; message: string };

// Pure pre-checks shared by claim-info (UI guidance) and the claim tx.
// The tx re-runs these against fresh DB state and never trusts this output.
export function checkClaimable(args: {
  terrain: string;
  ownerPlayerId: string | null;
  requesterPlayerId: string;
  target: { x: number; y: number };
  ownedTiles: { x: number; y: number }[];
}): ClaimCheck {
  if (!isClaimableTerrain(args.terrain)) {
    return { ok: false, code: "BLOCKED_TERRAIN", message: `${args.terrain} cannot be claimed.` };
  }
  if (args.ownerPlayerId === args.requesterPlayerId) {
    return { ok: false, code: "ALREADY_OWNED", message: "You already own this tile." };
  }
  if (args.ownerPlayerId !== null) {
    return { ok: false, code: "ALREADY_CLAIMED", message: "This tile is already claimed." };
  }
  const adjacent = args.ownedTiles.some((t) => isAdjacent(t, args.target));
  if (!adjacent) {
    return { ok: false, code: "NOT_ADJACENT", message: "Tiles must be adjacent to your territory." };
  }
  return { ok: true };
}
