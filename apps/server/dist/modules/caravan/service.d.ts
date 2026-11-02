import { Prisma } from "@prisma/client";
export declare const CARAVAN_MS_PER_COST = 30000;
export declare const CARAVAN_MIN_MS = 60000;
export declare const CARAVAN_MAX_MS: number;
/** How close an interceptor's army must be to the caravan's position. */
export declare const INTERCEPT_RANGE = 8;
/** Paper escort for an unescorted caravan (a driver with a cudgel). */
export declare const UNESCORTED_DEFENSE = 5;
/**
 * Capture distribution after a WON interception. Sums to exactly 1:
 *  - 0.333 captured: the cargo changes hands, exactly once;
 *  - 0.333 destroyed: scattered and burned, gone for everyone;
 *  - 0.334 survives: the caravan limps on with its cargo intact.
 */
export declare const CAPTURE_SHARE: number;
export declare const DESTROY_SHARE: number;
export type CargoInput = {
    gold?: number;
    resources?: Record<string, number>;
    items?: string[];
};
export type Cargo = {
    gold: number;
    resources: Record<string, number>;
    items: string[];
};
/** Route-aware caravan time: terrain cost along the path, slower than armies. */
export declare function caravanDurationMs(routeCost: number): number;
/**
 * Shared route planner for anything that rolls: returns the waypoint path,
 * its cost, and the caravan travel time. Read-only (tiles are never written).
 */
export declare function planCaravanRoute(worldId: string, size: number, from: {
    x: number;
    y: number;
}, to: {
    x: number;
    y: number;
}): Promise<{
    path: {
        x: number;
        y: number;
    }[];
    cost: number;
    durationMs: number;
} | null>;
export type DispatchInput = {
    toX: number;
    toY: number;
    cargo: CargoInput;
    escort?: boolean;
    kind?: string;
    missionType?: string;
    missionId?: string;
};
/**
 * Dispatch a caravan. Reserves everything up front, in ONE transaction:
 * gold + resources are deducted, item rows are locked, and the caravan is
 * created TRAVELING. Nothing the caravan carries can be spent twice.
 */
export declare function dispatchCaravan(userId: string, input: DispatchInput, now?: number): Promise<{
    id: string;
    from: {
        x: number;
        y: number;
    };
    to: {
        x: number;
        y: number;
    };
    departsAt: Date;
    arrivesAt: Date;
    durationMs: number;
    escortPower: number;
    escortedBy: string | null;
}>;
/** Same reservation + creation, joinable to a caller's transaction. */
export declare function dispatchCaravanInTx(tx: Prisma.TransactionClient, userId: string, input: DispatchInput, now?: number): Promise<{
    id: string;
    from: {
        x: number;
        y: number;
    };
    to: {
        x: number;
        y: number;
    };
    departsAt: Date;
    arrivesAt: Date;
    durationMs: number;
    escortPower: number;
    escortedBy: string | null;
}>;
export type CaravanView = {
    id: string;
    kind: string;
    status: string;
    from: {
        x: number;
        y: number;
    };
    to: {
        x: number;
        y: number;
    };
    departsAt: Date;
    arrivesAt: Date;
    progress: number;
    position: {
        x: number;
        y: number;
    } | null;
    escorted: boolean;
    escortedBy: string | null;
    cargo?: Cargo;
    missionType: string | null;
    missionId: string | null;
    result: unknown;
};
export declare function listCaravans(userId: string, now?: number): Promise<CaravanView[]>;
/** Public markers for the map: position and status, never cargo. */
export declare function listCaravanMarkers(now?: number, viewerId?: string): Promise<{
    owner: string;
    id: string;
    kind: string;
    status: string;
    from: {
        x: number;
        y: number;
    };
    to: {
        x: number;
        y: number;
    };
    departsAt: Date;
    arrivesAt: Date;
    progress: number;
    position: {
        x: number;
        y: number;
    } | null;
    escorted: boolean;
    escortedBy: string | null;
    cargo?: Cargo;
    missionType: string | null;
    missionId: string | null;
    result: unknown;
}[]>;
export declare function getCaravan(userId: string, id: string, now?: number): Promise<CaravanView>;
export declare function resolveDueCaravans(now?: number): Promise<{
    arrived: number;
    completed: number;
}>;
export type InterceptRolls = [battle: number, capture: number];
export declare function interceptCaravan(userId: string, caravanId: string, rolls?: InterceptRolls, now?: number): Promise<{
    outcome: "REPELLED";
    losses: import("../../game/army/config.js").ArmyComposition;
} | {
    outcome: "DESTROYED";
    losses?: undefined;
} | {
    outcome: "CAPTURED";
    losses?: undefined;
} | {
    outcome: "SURVIVED";
    losses?: undefined;
}>;
//# sourceMappingURL=service.d.ts.map