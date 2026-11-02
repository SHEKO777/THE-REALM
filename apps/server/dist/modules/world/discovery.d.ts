import type { Prisma } from "@prisma/client";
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
export declare const INITIAL_ADJACENT_REVEALS = 4;
export declare const REGION_KEY_RE: RegExp;
type Db = Pick<Prisma.TransactionClient, "regionDiscovery" | "kingdomSpawnTile" | "tile" | "tileEdge">;
type DiscoveryPlayer = {
    id: string;
    worldId: string | null;
    spawnId: string | null;
};
export declare function regionIndexOf(regionKey: string): number;
export declare function sortRegionKeys(keys: Iterable<string>): string[];
/**
 * Insert the initial reveal rows. Safe to call inside the registration
 * transaction; concurrent retries dedupe through the composite primary key.
 */
export declare function initializeRegionDiscovery(db: Db, playerId: string, worldId: string, spawnId: string | null): Promise<string[]>;
/**
 * Ensure this ruler has a discovery state and return every visible region key.
 * This is the only entry point map/scout reads use; it initialises exactly once
 * (empty state) and then keeps owned regions visible.
 */
export declare function ensureDiscoveredRegionKeys(player: DiscoveryPlayer): Promise<string[]>;
export declare function ensureDiscoveredRegionSet(player: DiscoveryPlayer): Promise<Set<string>>;
export declare function isRegionDiscovered(playerId: string, worldId: string, regionKey: string): Promise<boolean>;
/**
 * A region is visible to its owner even before a lazy discovery row exists.
 * Callers pass the tile's ownerId when they already loaded the tile, avoiding
 * an extra query for the common "I own this" case.
 */
export declare function canReadRegion(playerId: string, worldId: string, regionKey: string, ownerId: string | null): Promise<boolean>;
export {};
//# sourceMappingURL=discovery.d.ts.map