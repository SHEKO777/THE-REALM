import { z } from "zod";
// Phase 16: gold-based claiming was removed entirely. Territory changes hands
// only through military marches (POST /api/attacks). These schemas cover the
// read-only guidance endpoint that powers the map UI.
export const TileCoordSchema = z.object({
    x: z.coerce.number().int(),
    y: z.coerce.number().int(),
});
export const ConquestInfoSchema = TileCoordSchema;
export const ConquestCodes = {
    NOT_ADJACENT: "NOT_ADJACENT",
    BLOCKED_TERRAIN: "BLOCKED_TERRAIN",
    OWN_TARGET: "OWN_TARGET",
    CAPITAL_IMMUNE: "CAPITAL_IMMUNE",
    NO_TERRITORY: "NO_TERRITORY",
    NO_ROUTE: "NO_ROUTE",
};
//# sourceMappingURL=conquest.js.map