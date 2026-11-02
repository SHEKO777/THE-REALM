import { z } from "zod";
export declare const RegionKeySchema: z.ZodString;
export declare const RegionParamsSchema: z.ZodObject<{
    regionKey: z.ZodString;
}, "strip", z.ZodTypeAny, {
    regionKey: string;
}, {
    regionKey: string;
}>;
export declare const RegionBuildingParamsSchema: z.ZodObject<{
    regionKey: z.ZodString;
    type: z.ZodString;
}, "strip", z.ZodTypeAny, {
    type: string;
    regionKey: string;
}, {
    type: string;
    regionKey: string;
}>;
/**
 * Map Phase 13B: region-world march launch. Both endpoints are server-owned
 * region ids; the service resolves them against the ruler's own world, so a
 * client can never address another world's regions. (The combined request
 * schema that also accepts grid coordinates lives in combat.ts.)
 */
export declare const RegionAttackSchema: z.ZodObject<{
    fromRegion: z.ZodString;
    toRegion: z.ZodString;
    kind: z.ZodDefault<z.ZodEnum<["ATTACK", "MOVE"]>>;
    units: z.ZodOptional<z.ZodEffects<z.ZodRecord<z.ZodString, z.ZodNumber>, Record<string, number>, Record<string, number>>>;
}, "strip", z.ZodTypeAny, {
    fromRegion: string;
    toRegion: string;
    kind: "ATTACK" | "MOVE";
    units?: Record<string, number> | undefined;
}, {
    fromRegion: string;
    toRegion: string;
    kind?: "ATTACK" | "MOVE" | undefined;
    units?: Record<string, number> | undefined;
}>;
/**
 * Phase 28.1: POST /api/attacks/return. The client may name the standing army
 * for an honest stale-click check, but never names a destination: the server
 * derives the ruler's own capital and the real route itself.
 */
export declare const RegionArmyReturnSchema: z.ZodObject<{
    armyId: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    armyId?: string | undefined;
}, {
    armyId?: string | undefined;
}>;
export type RegionArmyReturnAck = {
    armyId: string;
    /** AT_CAPITAL: nothing to do. LAUNCHED: a new MOVE march. RETURNING: an
     *  already-active return march, returned idempotently. */
    status: "AT_CAPITAL" | "LAUNCHED" | "RETURNING";
    attackId: string | null;
    fromRegion: string | null;
    toRegion: string;
    path: string[] | null;
    departsAt: string | null;
    arrivesAt: string | null;
};
/**
 * Phase 25: a frontier scout mission carries ONLY the target region. The
 * server resolves the scout, route, timing and discovery itself.
 */
export declare const RegionScoutLaunchSchema: z.ZodObject<{
    targetRegionKey: z.ZodString;
}, "strip", z.ZodTypeAny, {
    targetRegionKey: string;
}, {
    targetRegionKey: string;
}>;
export declare const RegionScoutMissionParamsSchema: z.ZodObject<{
    missionId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    missionId: string;
}, {
    missionId: string;
}>;
/**
 * Recall fix: a return must name a destination explicitly. There is no default:
 * a request that omits `destination` is rejected instead of silently riding to
 * the Scout HQ. `previous` is the region the scout actually occupied before its
 * current one, derived from its authoritative mission history; it is never a
 * client-supplied waypoint, spawn or arbitrary region id.
 */
export declare const RegionScoutRecallDestinationSchema: z.ZodEnum<["hq", "previous"]>;
export declare const RegionScoutRecallSchema: z.ZodObject<{
    destination: z.ZodEnum<["hq", "previous"]>;
}, "strip", z.ZodTypeAny, {
    destination: "hq" | "previous";
}, {
    destination: "hq" | "previous";
}>;
export type RegionScoutRecallDestination = z.infer<typeof RegionScoutRecallDestinationSchema>;
/** Phase 28: a scout may be recalled to its Scout HQ or to its previous
 *  region. Phase 28.1: recall is a timed return, so the ack carries the
 *  persisted RETURNING mission (null when the scout is already there). */
export type RegionScoutRecallAck = {
    id: string;
    status: "IDLE" | "RETURNING";
    /** The scout's authoritative region (unchanged until arrival). */
    regionKey: string;
    recalled: boolean;
    /** Explicit destination this acknowledgement belongs to. */
    destination: RegionScoutRecallDestination;
    /** The destination region the server planned (null for an at-destination no-op). */
    targetRegionKey: string | null;
    mission: RegionScoutMissionView | null;
};
/** One of the ten frozen starting areas, as served to the map. */
export type SpawnView = {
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
};
/** Sparse region state for the map: only regions that carry something. */
export type RegionMapRegionView = {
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
};
export type RegionMapArmyView = {
    /** Stable persisted Army row id (additive Phase 28: stationary selection). */
    id: string;
    playerId: string;
    regionKey: string;
    strength: number;
};
export type RegionMapView = {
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
    regions: RegionMapRegionView[];
    armies: RegionMapArmyView[];
    /**
     * Phase 25 fog: every region this authenticated ruler has discovered. Any
     * region id in the local geometry but absent here is drawn as fog and its
     * gameplay fields are not served at all.
     */
    discoveredRegionKeys: string[];
};
/** Phase 25: persisted scout mission lifecycle.
 *  Phase 28.1: RETURNING is an active timed trip home; RETURNED is terminal and
 *  never grants discovery. */
export type RegionScoutMissionStatus = "MOVING" | "DISCOVERING" | "RETURNING" | "RETURNED" | "COMPLETE" | "CANCELLED";
export type RegionScoutMissionView = {
    id: string;
    originRegionKey: string;
    targetRegionKey: string;
    /** Inclusive server-owned region ids, origin first and target last. */
    route: string[];
    routeIndex: number;
    /** 0..1 of `route` already covered when this mission's clock began. */
    startFraction: number;
    status: RegionScoutMissionStatus | string;
    departsAt: string;
    arrivesAt: string;
    discoveryEndsAt: string;
    completedAt: string | null;
    cancelledAt: string | null;
};
/** GET /api/world/scout — the ruler's own scout + real frontier options. */
export type RegionScoutRecallOptions = {
    /** The region the scout actually occupied before its current one. */
    previousRegionKey: string | null;
    /** False when previous is unavailable/unreachable; the UI must explain why. */
    canReturnToPrevious: boolean;
    previousReason: string | null;
    canReturnToHq: boolean;
    hqReason: string | null;
    /** Destination of the active RETURNING trip, if any. */
    returningTo: RegionScoutRecallDestination | null;
};
export type RegionScoutView = {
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
    recall: RegionScoutRecallOptions;
};
/** A march estimate along the region graph (cost/duration as the grid uses). */
export type RegionConquestMarch = {
    fromRegion: string;
    steps: number;
    cost: number;
    estimatedMs: number;
};
/** GET /api/world/regions/:regionKey/conquest-info — read-only guidance. */
export type RegionConquestInfoView = {
    regionKey: string;
    conquerable: boolean;
    /** True when the region touches land you already hold (edge-adjacency). */
    adjacent: boolean;
    reasons: {
        code: string;
        message: string;
    }[];
    march: RegionConquestMarch | null;
    heldBy: {
        displayName: string;
    } | null;
    isCapital: boolean;
    terrain: string;
};
export type RegionStrongholdIntelBand = "EMPTY" | "LIGHT" | "AVERAGE" | "STRONG" | "OVERWHELMING";
/** GET /api/world/regions/:regionKey/stronghold — read-only selection panel. */
export type RegionStrongholdView = {
    regionKey: string;
    terrain: string;
    isCapital: boolean;
    landmark: {
        kind: string;
        name: string;
        radius: number;
        /** Walls the site itself provides, on top of any local buildings. */
        fortification: number;
        /** Regions a conquest would transfer with the site (BFS over TileEdge). */
        footprint: string[];
    } | null;
    heldBy: {
        id: string;
        displayName: string;
        archetype: string;
        level: number;
    } | null;
    /** Building levels + landmark walls: the penalty the defender fights behind. */
    fortification: number;
    buildings: {
        type: string;
        name: string;
        level: number;
    }[];
    /** Extra production per hour taking this site would add to YOUR realm. */
    strategicValue: {
        resource: string;
        perHour: number;
    }[];
    intel: {
        band: RegionStrongholdIntelBand;
        youStronger: boolean;
    };
    /** Where your own garrison stands, so the UI can offer a real march. */
    yourGarrison: {
        regionKey: string | null;
        units: {
            type: string;
            count: number;
        }[];
    } | null;
    garrisonMarch: RegionConquestMarch | null;
    conquest: RegionConquestInfoView;
};
/** GET /api/attacks row for a region-world march (grid rows keep coordinates). */
export type RegionAttackView = {
    id: string;
    outgoing: boolean;
    kind: string;
    attacker: string;
    defender: string | null;
    /** Additive Phase 25: stable owner ids for map unit colours (own marches only). */
    attackerPlayerId?: string;
    defenderPlayerId?: string | null;
    fromRegion: string;
    toRegion: string;
    /** ArmyComposition (type -> count) — what listAttacks actually serves. */
    units: Record<string, number>;
    /** The march's route as region ids, inclusive. */
    path: string[] | null;
    distanceTiles: number;
    speed: number;
    status: string;
    departsAt: string;
    arrivesAt: string;
    resolvedAt: string | null;
    result: unknown;
};
export declare const RegionCodes: {
    readonly NOT_AVAILABLE_IN_WORLD: "NOT_AVAILABLE_IN_WORLD";
    readonly NO_REGION_WORLD: "NO_REGION_WORLD";
    readonly SPAWNS_FULL: "SPAWNS_FULL";
};
//# sourceMappingURL=regionworld.d.ts.map