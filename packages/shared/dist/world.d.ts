import { z } from "zod";
export declare const TERRAINS: readonly ["plains", "forest", "hill", "mountain", "water"];
export type Terrain = (typeof TERRAINS)[number];
export declare const ViewportQuerySchema: z.ZodObject<{
    minX: z.ZodNumber;
    maxX: z.ZodNumber;
    minY: z.ZodNumber;
    maxY: z.ZodNumber;
}, "strip", z.ZodTypeAny, {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
}, {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
}>;
export type ViewportQuery = z.infer<typeof ViewportQuerySchema>;
export declare const WorldCodes: {
    readonly NO_WORLD: "NO_WORLD";
    readonly VIEWPORT_TOO_LARGE: "VIEWPORT_TOO_LARGE";
    readonly OUT_OF_BOUNDS: "OUT_OF_BOUNDS";
};
//# sourceMappingURL=world.d.ts.map