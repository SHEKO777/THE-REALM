import { Prisma } from "@prisma/client";
import { prisma } from "../../app.js";

// Map Phase 13: players live in exactly one world. `Player.worldId == null`
// means the legacy grid world (`main`) — every pre-13 account — so legacy
// code paths resolve byte-identically. Region-world players resolve to their
// own world row, and grid-only features are refused with a clear code.

function coded(message: string, code: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

type Db = Prisma.TransactionClient | typeof prisma;

export async function mainWorld(db: Db = prisma) {
  const world = await db.world.findUnique({ where: { name: "main" } });
  if (!world) throw coded("World not seeded yet.", "NO_WORLD");
  return world;
}

/** The world a ruler's kingdom lives in (NULL → legacy `main`). */
export async function worldOfPlayer(db: Db, player: { worldId: string | null }) {
  if (!player.worldId) return mainWorld(db);
  const world = await db.world.findUnique({ where: { id: player.worldId } });
  if (!world) throw coded("World not seeded yet.", "NO_WORLD");
  return world;
}

/** Clear refusal for grid-only features called from a region world. */
export function notAvailableInWorld(): never {
  throw coded("This feature is not available in the new world yet.", "NOT_AVAILABLE_IN_WORLD");
}

/**
 * Resolve a ruler's world, refusing grid-shaped features (raw x/y viewports,
 * marches, scouting, caravans, …) inside the region world. Region-keyed
 * equivalents (Map Phase 13B+) are the supported path there.
 */
export async function gridWorldOf(db: Db, player: { worldId: string | null }) {
  const world = await worldOfPlayer(db, player);
  if (world.kind === "region") notAvailableInWorld();
  return world;
}

/** The world a march belongs to (NULL → legacy `main`, pre-13 rows only). */
export async function worldOfAttack(db: Db, attack: { worldId: string | null }) {
  if (!attack.worldId) return mainWorld(db);
  const world = await db.world.findUnique({ where: { id: attack.worldId } });
  if (!world) throw coded("World not seeded yet.", "NO_WORLD");
  return world;
}

/**
 * A ruler's region world (Map Phase 13B). Region-keyed gameplay surfaces
 * (marches, conquest guidance) require the kingdom to actually live in a
 * region world; a grid ruler is refused directly with the clear code — never
 * with a confusing NO_WORLD or NOT_FOUND.
 */
export async function regionWorldOf(db: Db, player: { worldId: string | null }) {
  if (!player.worldId) throw coded("This ruler's kingdom is not in the region world.", "NO_REGION_WORLD");
  const world = await db.world.findUnique({ where: { id: player.worldId } });
  if (!world || world.kind !== "region") throw coded("This ruler's kingdom is not in the region world.", "NO_REGION_WORLD");
  return world;
}
