import { Prisma } from "@prisma/client";
import type { RegionArmyReturnAck } from "@the-realm/shared";
import { type ArmyComposition } from "../../game/army/config.js";
/** Stored on Attack.units: raised units + mercenary units, kept apart. */
export type StoredUnits = {
    roster: ArmyComposition;
    mercenary: ArmyComposition;
};
export declare function normalizeStoredUnits(raw: unknown): StoredUnits;
export type MarchPlan = {
    route: {
        x: number;
        y: number;
    }[];
    cost: number;
    steps: number;
    distanceTiles: number;
    speed: number;
    arrivesAtMs: number;
};
export declare function marchDurationMs(routeCost: number, slowestSpeed: number, marchSpeedMult: number, minimumMs?: 30000, msPerCost?: 20000): number;
export declare function planMarch(worldId: string, size: number, from: {
    x: number;
    y: number;
}, to: {
    x: number;
    y: number;
}, composition: ArmyComposition, marchSpeedMult: number): Promise<MarchPlan>;
/** Map Phase 13B: the same march plan, computed over the region graph. */
export type RegionMarchPlan = {
    /** Region ids from staging to target, inclusive. */
    path: string[];
    cost: number;
    steps: number;
    distanceTiles: number;
    speed: number;
    arrivesAtMs: number;
};
/**
 * Map Phase 13B: route-aware march planning on the region graph (Dijkstra over
 * TileEdge). Phase 25 changes ONLY the region-world clock: each crossed
 * boundary costs 30 seconds, independent of terrain or unit composition. The
 * grid formula, combat, conquest and route validation are untouched. Throws
 * NO_ROUTE when the endpoints are not connected (islands exist in the frozen
 * geometry).
 */
export declare function planRegionMarch(worldId: string, fromRegionKey: string, toRegionKey: string, composition: ArmyComposition, marchSpeedMult: number): Promise<RegionMarchPlan>;
/** Phase 17: ATTACK fights for the target; MOVE relocates the whole garrison. */
export type MarchKind = "ATTACK" | "MOVE";
/**
 * Map Phase 13B: one launch entry point for both worlds. The body carries
 * exactly one addressing style (the shared schema guarantees it); it is
 * resolved against the ruler's OWN world, so cross-world marches are
 * structurally impossible: a region ruler cannot use coordinates
 * (NOT_AVAILABLE_IN_WORLD), a grid ruler cannot use region ids
 * (NO_REGION_WORLD), and region ids resolve only inside that world.
 */
export type LaunchBody = {
    fromX?: number;
    fromY?: number;
    toX?: number;
    toY?: number;
    fromRegion?: string;
    toRegion?: string;
    kind?: MarchKind;
    units?: unknown;
};
/**
 * Phase 28.1 — extra guards used by the kingdom-return command only.
 *
 * `lockPlayer` serializes concurrent return launches on the Player row;
 * `requireArmyAt` makes sure the standing garrison is still exactly where the
 * caller saw it (a due march may have landed in between); and
 * `requireNoActiveMarch` refuses a return while any other outgoing march is in
 * the air, so troops are never duplicated or reported home prematurely.
 */
export type LaunchOptions = {
    now?: number;
    lockPlayer?: boolean;
    requireArmyAt?: {
        x: number;
        y: number;
    };
    requireNoActiveMarch?: boolean;
};
export declare function launchAttack(userId: string, body: LaunchBody, opts?: LaunchOptions): Promise<{
    status: string;
    path: unknown;
    distanceTiles: number;
    speed: number;
    departsAt: string;
    arrivesAt: string;
    fromRegion?: string | null | undefined;
    toRegion?: string | null | undefined;
    id: string;
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
    units: ArmyComposition;
}>;
export declare function returnArmyToCapital(userId: string, input?: {
    armyId?: string;
}, now?: number): Promise<RegionArmyReturnAck>;
export declare function cancelAttack(userId: string, attackId: string): Promise<{
    id: string;
    status: string;
}>;
export declare function listAttacks(userId: string): Promise<{
    path: {
        x: number;
        y: number;
    }[] | null;
    id: string;
    outgoing: boolean;
    kind: string;
    attacker: string;
    defender: string | null;
    attackerPlayerId: string;
    defenderPlayerId: string | null;
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
    units: ArmyComposition;
    distanceTiles: number;
    speed: number;
    status: string;
    departsAt: string;
    arrivesAt: string;
    resolvedAt: string | null;
    result: Prisma.JsonValue;
}[] | {
    fromRegion: string | null;
    toRegion: string | null;
    path: string[] | null;
    id: string;
    outgoing: boolean;
    kind: string;
    attacker: string;
    defender: string | null;
    attackerPlayerId: string;
    defenderPlayerId: string | null;
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
    units: ArmyComposition;
    distanceTiles: number;
    speed: number;
    status: string;
    departsAt: string;
    arrivesAt: string;
    resolvedAt: string | null;
    result: Prisma.JsonValue;
}[]>;
export declare function resolveDueAttacks(now?: number): Promise<{
    resolved: number;
}>;
//# sourceMappingURL=service.d.ts.map