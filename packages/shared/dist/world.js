import { z } from "zod";
export const TERRAINS = ["plains", "forest", "hill", "mountain", "water"];
export const ViewportQuerySchema = z.object({
    minX: z.coerce.number().int(),
    maxX: z.coerce.number().int(),
    minY: z.coerce.number().int(),
    maxY: z.coerce.number().int(),
});
export const WorldCodes = {
    NO_WORLD: "NO_WORLD",
    VIEWPORT_TOO_LARGE: "VIEWPORT_TOO_LARGE",
    OUT_OF_BOUNDS: "OUT_OF_BOUNDS",
};
//# sourceMappingURL=world.js.map