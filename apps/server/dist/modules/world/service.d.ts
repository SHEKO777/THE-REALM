import { mainWorld } from "./resolve.js";
/**
 * The region world (Map Phase 13). Seeded once from the frozen map geometry;
 * `kind` guards against accidentally serving a grid world under this name.
 */
export declare function regionWorld(): Promise<{
    id: string;
    createdAt: Date;
    name: string;
    size: number;
    seed: string;
    kind: string;
}>;
/**
 * Phase 23: protected trade-castle tiles, as a "x,y" set. Deliberately
 * uncached (at most five rows; one indexed query): castles are seeded once,
 * and every conquest check must see the truth, including in tests that seed
 * mid-suite.
 */
export declare function castleTileSet(worldId: string): Promise<Set<string>>;
export declare function isCastleTile(worldId: string, x: number, y: number): Promise<boolean>;
/**
 * Phase 23: the protected neutral trade castles. Permanent public locations —
 * every ruler may know and use them, so no scouting gate applies. Map Phase 13:
 * grid-only feature; region-world rulers get a clear refusal.
 */
export declare function listTradeCastles(userId: string): Promise<{
    id: string;
    name: string;
    x: number;
    y: number;
}[]>;
export declare function getWorldMeta(userId: string): Promise<{
    id: string;
    name: string;
    kind: string;
    size: number;
    tileCount: number;
    myCapital: {
        x: number;
        y: number;
    } | null;
    chunkSize: 16;
    maxViewportTiles: 4096;
    startingRegionCount: 5;
}>;
export declare function getTiles(userId: string, minX: number, maxX: number, minY: number, maxY: number): Promise<{
    world: {
        size: number;
    };
    tiles: {
        x: number;
        y: number;
        terrain: string;
        isCapital: boolean;
        buildingCount: number;
        buildings: {
            type: string;
            level: number;
        }[];
        landmark: {
            name: string;
            x: number;
            y: number;
            kind: string;
            radius: number;
        } | null;
        owner: {
            id: string;
            displayName: string;
            archetype: string;
        } | null;
        explored: boolean;
    }[];
}>;
export declare function getLandmarks(userId: string): Promise<{
    world: {
        size: number;
    };
    myPlayerId: string | null;
    landmarks: {
        x: number;
        y: number;
        kind: string;
        name: string;
        radius: number;
        terrain: string;
        isCapital: boolean;
        heldBy: {
            id: string;
            displayName: string;
        } | null;
    }[];
}>;
export declare function getArmyPositions(userId: string): Promise<{
    myPlayerId: string | null;
    armies: {
        playerId: string;
        displayName: string;
        x: number;
        y: number;
        strength: number;
    }[];
}>;
export declare function getMinimap(userId: string): Promise<{
    size: number;
    terrain: string;
    owners: string;
    ownerIds: string[];
    ownerNames: string[];
    myPlayerSlot: string | null;
    capitals: {
        x: number;
        y: number;
    }[];
}>;
/**
 * The ten approved starting areas with their six frozen regions each. Public
 * geometry (the map draws the blue outlines from exactly this); `reservedBy`
 * is the only per-ruler datum.
 */
export declare function getSpawns(userId?: string): Promise<{
    world: {
        name: string;
        kind: string;
    };
    spawns: {
        index: number;
        name: string;
        center: {
            x: number;
            y: number;
        };
        radius: number;
        castleRegionKey: string;
        regionKeys: string[];
        reservedBy: {
            playerId: string;
            displayName: string;
        } | null;
    }[];
}>;
/**
 * Sparse region-world state for the map: only regions that carry something
 * (an owner, a capital flag, buildings, or an army standing on them) are
 * listed. All ownership here is read from the tile rows themselves — the map
 * can never disagree with what the server actually granted.
 */
export declare function getRegionMap(userId: string): Promise<{
    world: {
        name: string;
        kind: string;
        regionCount: number;
    };
    myPlayerId: string | null;
    players: {
        id: string;
        displayName: string;
    }[];
    regions: {
        regionKey: string;
        ownerId: string | null;
        isCapital: boolean;
        buildings: {
            type: string;
            level: number;
        }[];
        landmark: {
            kind: string;
            name: string;
        } | null;
    }[];
    armies: {
        id: string;
        playerId: string;
        regionKey: string;
        strength: number;
    }[];
    discoveredRegionKeys: string[];
}>;
export { mainWorld };
//# sourceMappingURL=service.d.ts.map