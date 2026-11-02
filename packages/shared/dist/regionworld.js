import { z } from "zod";
import { UnitsPayloadSchema } from "./army.js";
// Map Phase 13: the Version B region world ("main-b"). A region IS the map's
// own traced shape; every gameplay relation is keyed by the public region id
// ("region-N"), never by raw coordinates. These schemas cover the read-only
// spawn/region-map endpoints and the region-keyed building routes.
export const RegionKeySchema = z
    .string()
    .regex(/^region-\d{1,6}$/, "Invalid region id.");
export const RegionParamsSchema = z.object({ regionKey: RegionKeySchema });
export const RegionBuildingParamsSchema = z.object({
    regionKey: RegionKeySchema,
    type: z.string().min(1),
});
/**
 * Map Phase 13B: region-world march launch. Both endpoints are server-owned
 * region ids; the service resolves them against the ruler's own world, so a
 * client can never address another world's regions. (The combined request
 * schema that also accepts grid coordinates lives in combat.ts.)
 */
export const RegionAttackSchema = z.object({
    fromRegion: RegionKeySchema,
    toRegion: RegionKeySchema,
    kind: z.enum(["ATTACK", "MOVE"]).default("ATTACK"),
    units: UnitsPayloadSchema.optional(),
});
/**
 * Phase 28.1: POST /api/attacks/return. The client may name the standing army
 * for an honest stale-click check, but never names a destination: the server
 * derives the ruler's own capital and the real route itself.
 */
export const RegionArmyReturnSchema = z.object({ armyId: z.string().uuid().optional() });
/**
 * Phase 25: a frontier scout mission carries ONLY the target region. The
 * server resolves the scout, route, timing and discovery itself.
 */
export const RegionScoutLaunchSchema = z.object({ targetRegionKey: RegionKeySchema });
export const RegionScoutMissionParamsSchema = z.object({ missionId: z.string().uuid() });
/**
 * Recall fix: a return must name a destination explicitly. There is no default:
 * a request that omits `destination` is rejected instead of silently riding to
 * the Scout HQ. `previous` is the region the scout actually occupied before its
 * current one, derived from its authoritative mission history; it is never a
 * client-supplied waypoint, spawn or arbitrary region id.
 */
export const RegionScoutRecallDestinationSchema = z.enum(["hq", "previous"]);
export const RegionScoutRecallSchema = z.object({
    destination: RegionScoutRecallDestinationSchema,
});
export const RegionCodes = {
    NOT_AVAILABLE_IN_WORLD: "NOT_AVAILABLE_IN_WORLD",
    NO_REGION_WORLD: "NO_REGION_WORLD",
    SPAWNS_FULL: "SPAWNS_FULL",
};
//# sourceMappingURL=regionworld.js.map