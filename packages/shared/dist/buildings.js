import { z } from "zod";
// Phase 16: `gem_mine` added; it is the only source of gem production.
// Phase 25: `scout_hq` is the region-world frontier-scout headquarters
// (one per ruler, max level 1, 150 gold / 100 wood / 50 stone).
export const BUILDING_IDS = [
    "farm",
    "sawmill",
    "quarry",
    "mine",
    "gem_mine",
    "warehouse",
    "barracks",
    "scout_hq",
];
export const BuildSchema = z.object({
    type: z.enum(BUILDING_IDS),
});
export const TileParamsSchema = z.object({
    x: z.coerce.number().int(),
    y: z.coerce.number().int(),
});
export const BuildingCodes = {
    NO_BUILDING: "NO_BUILDING",
    MAX_LEVEL: "MAX_LEVEL",
    NO_SLOT: "NO_SLOT",
    NOT_OWNER: "NOT_OWNER",
    DUPLICATE_BUILDING: "DUPLICATE_BUILDING",
};
//# sourceMappingURL=buildings.js.map