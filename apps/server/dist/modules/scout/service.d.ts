import { difficultyAt } from "../../game/difficulty.js";
export type ScoutTarget = {
    x: number;
    y: number;
};
export type ScoutDiscovery = {
    target: {
        x: number;
        y: number;
        terrain: string;
        isCapital: boolean;
        heldBy: string | null;
        landmark: {
            kind: string;
            name: string;
        } | null;
        difficulty: ReturnType<typeof difficultyAt>;
    };
    nearbyLandmarks: {
        x: number;
        y: number;
        kind: string;
        name: string;
        distance: number;
    }[];
    armiesSighted: {
        displayName: string;
        mine: boolean;
        band: string;
        distance: number;
    }[];
    nearbyBosses: {
        name: string;
        kind: string;
        x: number;
        y: number;
        distance: number;
    }[];
    exploredTiles: number;
};
/** March of the scouts: base + per-tile, quickened by the ruler's bonus. */
export declare function scoutDurationMs(distanceTiles: number, scoutMult: number): number;
export declare function strengthBand(strength: number): string;
/** Where this ruler's scouts ride from: the garrison when placed, else the seat. */
export declare function scoutOrigin(playerId: string): Promise<{
    x: number;
    y: number;
}>;
export declare function launchScout(userId: string, toX: number, toY: number, now?: number): Promise<{
    id: string;
    from: {
        x: number;
        y: number;
    };
    to: {
        x: number;
        y: number;
    };
    distanceTiles: number;
    departsAt: Date;
    arrivesAt: Date;
    durationMs: number;
}>;
export declare function listScouts(userId: string): Promise<{
    id: string;
    from: {
        x: number;
        y: number;
    };
    to: {
        x: number;
        y: number;
    };
    status: string;
    departsAt: Date;
    arrivesAt: Date;
    resolvedAt: Date | null;
    result: ScoutDiscovery | null;
}[]>;
/**
 * Resolve due missions. Claims each row conditionally (SCOUTING -> RESOLVING)
 * so N workers still complete every mission exactly once, then records the
 * discoveries and the explored ground in the same transaction.
 */
export declare function resolveDueScouts(now?: number): Promise<{
    resolved: number;
}>;
/** Tiles this ruler has explored: owned ground, home ground around it, and scouted tiles. */
export declare function exploredSet(playerId: string, worldId: string, minX: number, maxX: number, minY: number, maxY: number): Promise<Set<string>>;
//# sourceMappingURL=service.d.ts.map