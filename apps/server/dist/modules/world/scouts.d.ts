export type RegionScoutMissionView = {
    id: string;
    originRegionKey: string;
    targetRegionKey: string;
    route: string[];
    routeIndex: number;
    startFraction: number;
    status: string;
    departsAt: string;
    arrivesAt: string;
    discoveryEndsAt: string;
    completedAt: string | null;
    cancelledAt: string | null;
};
export type RegionScoutStateView = {
    hq: {
        regionKey: string;
        level: number;
    } | null;
    scout: {
        regionKey: string;
        status: string;
    } | null;
    mission: RegionScoutMissionView | null;
    discoveredRegionKeys: string[];
    candidates: {
        targetRegionKey: string;
        steps: number;
        fromRegionKey: string;
    }[];
    canLaunch: boolean;
    reason: "NO_SCOUT_HQ" | "SCOUT_BUSY" | "NO_FRONTIER" | null;
    recall: {
        previousRegionKey: string | null;
        canReturnToPrevious: boolean;
        previousReason: string | null;
        canReturnToHq: boolean;
        hqReason: string | null;
        returningTo: RecallDestination | null;
    };
};
type RecallDestination = "hq" | "previous";
/** Lazy advancement on every authenticated scout/regionmap read. */
export declare function advanceRegionScoutForPlayer(playerId: string, now?: number): Promise<{
    completed: number;
    moved: number;
}>;
/** Worker sweep: idempotent, safe with overlapping processes. */
export declare function advanceRegionScoutMissions(now?: number): Promise<{
    completed: number;
    moved: number;
}>;
/** GET /api/world/scout — server-confirmed scout state + frontier options. */
export declare function getRegionScoutState(userId: string, now?: number): Promise<RegionScoutStateView>;
/** POST /api/world/scout/missions — launch a sequential frontier mission. */
export declare function launchRegionScoutMission(userId: string, targetRegionKey: string, now?: number): Promise<{
    mission: RegionScoutMissionView;
}>;
/**
 * Phase 28.1 / recall fix - POST /api/world/scout/recall.
 *
 * Recall is a real timed return, never a teleport, and it now requires an
 * explicit `destination`:
 *  - `hq`: the Scout HQ, as in Phase 28.1;
 *  - `previous`: the region the scout actually occupied before its current
 *    one, derived from the persisted mission history (or the active mission's
 *    origin). It is never the current region, a waypoint, the spawn, or a
 *    client-supplied region id.
 *
 * An ACTIVE MOVING/DISCOVERING mission is converted in place to RETURNING,
 * keeping its row and starting from the scout's current interpolated spot. An
 * IDLE scout starts one fresh RETURNING mission. A scout already at the
 * requested destination is an idempotent no-op; a mission already RETURNING to
 * the same destination is returned as-is. A different destination while
 * RETURNING is refused with SCOUT_RETURN_LOCKED instead of silently re-routing.
 *
 * The route is discovered-only (plus the scout's current frontier segment), so
 * a return can never cross or reveal unknown regions. Arrival grants no
 * discovery. Every timestamp is server-side.
 */
export declare function recallRegionScout(userId: string, destination: RecallDestination, now?: number): Promise<{
    id: string;
    status: "IDLE" | "RETURNING";
    regionKey: string;
    recalled: boolean;
    destination: RecallDestination;
    targetRegionKey: string;
    mission: RegionScoutMissionView | null;
}>;
/**
 * POST /api/world/scout/missions/:id/cancel — "cancel the outward trip and head
 * to an explicit destination". Phase 28.1 converts the active mission into the
 * same timed RETURNING trip as recall; it never teleports the scout. The recall fix
 * requires `destination`:
 *  - `hq`: the Scout HQ;
 *  - `previous`: the region this mission departed (`originRegionKey`), which is
 *    the authoritative previous region for an active leg.
 * Cancelling an already-returning mission is idempotent for the same target and
 * locked (`SCOUT_RETURN_LOCKED`) for a different one.
 */
export declare function cancelRegionScoutMission(userId: string, missionId: string, destination: RecallDestination, now?: number): Promise<{
    id: string;
    status: string;
    destination: RecallDestination;
    targetRegionKey: string;
    mission: RegionScoutMissionView | null;
}>;
export {};
//# sourceMappingURL=scouts.d.ts.map