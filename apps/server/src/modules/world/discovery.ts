import type { Prisma } from "@prisma/client";
import { prisma } from "../../app.js";

/**
 * Phase 25 — per-player fog of war for the Version B region world.
 *
 * A region is visible to a ruler only while a `RegionDiscovery` row exists for
 * (player, world, regionKey). Seeding is deliberately narrow and real:
 *
 *   - every region the ruler actually owns (their six spawn regions), plus
 *   - at most four deterministic, genuinely edge-adjacent regions.
 *
 * No radius, ring or synthetic reveal is ever applied. The four adjacent
 * regions come from the frozen TileEdge geometry, ordered by region index, so
 * the same starting area always opens the same frontier. Existing region-world
 * players are initialised lazily on their first authenticated map/scout read.
 */

export const INITIAL_ADJACENT_REVEALS = 4;
export const REGION_KEY_RE = /^region-\d{1,6}$/;

type Db = Pick<
  Prisma.TransactionClient,
  "regionDiscovery" | "kingdomSpawnTile" | "tile" | "tileEdge"
>;

type DiscoveryPlayer = {
  id: string;
  worldId: string | null;
  spawnId: string | null;
};

export function regionIndexOf(regionKey: string): number {
  const n = Number.parseInt(regionKey.slice("region-".length), 10);
  return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER;
}

export function sortRegionKeys(keys: Iterable<string>): string[] {
  return [...new Set(keys)].filter((k) => REGION_KEY_RE.test(k)).sort((a, b) => regionIndexOf(a) - regionIndexOf(b));
}

/**
 * Build the initial reveal set from REAL rows only. `seedTileIds` are the
 * ruler's spawn/owned regions; the extra four are one shared-boundary step
 * away (TileEdge), never a coordinate radius.
 */
async function initialRevealKeys(
  db: Db,
  playerId: string,
  worldId: string,
  spawnId: string | null,
): Promise<string[]> {
  const spawnTiles = spawnId
    ? await db.kingdomSpawnTile.findMany({
        where: { spawnId },
        select: { tile: { select: { id: true, regionKey: true } } },
      })
    : [];
  const ownedTiles = await db.tile.findMany({
    where: { worldId, ownerPlayerId: playerId },
    select: { id: true, regionKey: true },
  });

  const seedTiles = new Map<string, string>();
  for (const t of spawnTiles) {
    if (t.tile.regionKey) seedTiles.set(t.tile.id, t.tile.regionKey);
  }
  for (const t of ownedTiles) {
    if (t.regionKey) seedTiles.set(t.id, t.regionKey);
  }
  if (seedTiles.size === 0) return [];

  const seedTileIds = [...seedTiles.keys()];
  const edges = await db.tileEdge.findMany({
    where: { worldId, OR: [{ aTileId: { in: seedTileIds } }, { bTileId: { in: seedTileIds } }] },
    select: { aTileId: true, bTileId: true },
  });
  const neighbourIds = new Set<string>();
  const seedSet = new Set(seedTileIds);
  for (const e of edges) {
    if (seedSet.has(e.aTileId)) neighbourIds.add(e.bTileId);
    if (seedSet.has(e.bTileId)) neighbourIds.add(e.aTileId);
  }
  const neighbours = neighbourIds.size
    ? await db.tile.findMany({
        where: { worldId, id: { in: [...neighbourIds] } },
        select: { regionKey: true },
      })
    : [];

  const known = new Set(seedTiles.values());
  const frontier = sortRegionKeys(
    neighbours.map((t) => t.regionKey ?? "").filter((k) => !known.has(k)),
  ).slice(0, INITIAL_ADJACENT_REVEALS);

  return sortRegionKeys([...known, ...frontier]);
}

/**
 * Insert the initial reveal rows. Safe to call inside the registration
 * transaction; concurrent retries dedupe through the composite primary key.
 */
export async function initializeRegionDiscovery(
  db: Db,
  playerId: string,
  worldId: string,
  spawnId: string | null,
): Promise<string[]> {
  const keys = await initialRevealKeys(db, playerId, worldId, spawnId);
  if (keys.length === 0) return [];
  await db.regionDiscovery.createMany({
    data: keys.map((regionKey) => ({ playerId, worldId, regionKey })),
    skipDuplicates: true,
  });
  return keys;
}

/**
 * Owned regions are always known to their ruler. This covers conquests that
 * happen after initialisation and old accounts whose discovery rows predate a
 * newly acquired region. Only real ownership rows are read.
 */
async function syncOwnedRegionDiscoveries(db: Db, playerId: string, worldId: string): Promise<void> {
  const owned = await db.tile.findMany({
    where: { worldId, ownerPlayerId: playerId },
    select: { regionKey: true },
  });
  const keys = sortRegionKeys(owned.map((t) => t.regionKey ?? ""));
  if (keys.length === 0) return;
  await db.regionDiscovery.createMany({
    data: keys.map((regionKey) => ({ playerId, worldId, regionKey })),
    skipDuplicates: true,
  });
}

/**
 * Ensure this ruler has a discovery state and return every visible region key.
 * This is the only entry point map/scout reads use; it initialises exactly once
 * (empty state) and then keeps owned regions visible.
 */
export async function ensureDiscoveredRegionKeys(player: DiscoveryPlayer): Promise<string[]> {
  if (!player.worldId) return [];
  const worldId = player.worldId;
  const existing = await prisma.regionDiscovery.count({ where: { playerId: player.id, worldId } });
  if (existing === 0) {
    await initializeRegionDiscovery(prisma, player.id, worldId, player.spawnId);
  }
  await syncOwnedRegionDiscoveries(prisma, player.id, worldId);
  const rows = await prisma.regionDiscovery.findMany({
    where: { playerId: player.id, worldId },
    select: { regionKey: true },
  });
  return sortRegionKeys(rows.map((r) => r.regionKey));
}

export async function ensureDiscoveredRegionSet(player: DiscoveryPlayer): Promise<Set<string>> {
  return new Set(await ensureDiscoveredRegionKeys(player));
}

export async function isRegionDiscovered(playerId: string, worldId: string, regionKey: string): Promise<boolean> {
  if (!REGION_KEY_RE.test(regionKey)) return false;
  const row = await prisma.regionDiscovery.findUnique({
    where: { playerId_worldId_regionKey: { playerId, worldId, regionKey } },
    select: { regionKey: true },
  });
  return !!row;
}

/**
 * A region is visible to its owner even before a lazy discovery row exists.
 * Callers pass the tile's ownerId when they already loaded the tile, avoiding
 * an extra query for the common "I own this" case.
 */
export async function canReadRegion(
  playerId: string,
  worldId: string,
  regionKey: string,
  ownerId: string | null,
): Promise<boolean> {
  if (ownerId === playerId) return true;
  return isRegionDiscovered(playerId, worldId, regionKey);
}
