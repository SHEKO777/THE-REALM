import { z } from "zod";
export declare const BUILDING_IDS: readonly ["farm", "sawmill", "quarry", "mine", "gem_mine", "warehouse", "barracks", "scout_hq"];
export declare const BuildSchema: z.ZodObject<{
    type: z.ZodEnum<["farm", "sawmill", "quarry", "mine", "gem_mine", "warehouse", "barracks", "scout_hq"]>;
}, "strip", z.ZodTypeAny, {
    type: "farm" | "sawmill" | "quarry" | "mine" | "gem_mine" | "warehouse" | "barracks" | "scout_hq";
}, {
    type: "farm" | "sawmill" | "quarry" | "mine" | "gem_mine" | "warehouse" | "barracks" | "scout_hq";
}>;
export declare const TileParamsSchema: z.ZodObject<{
    x: z.ZodNumber;
    y: z.ZodNumber;
}, "strip", z.ZodTypeAny, {
    x: number;
    y: number;
}, {
    x: number;
    y: number;
}>;
export declare const BuildingCodes: {
    readonly NO_BUILDING: "NO_BUILDING";
    readonly MAX_LEVEL: "MAX_LEVEL";
    readonly NO_SLOT: "NO_SLOT";
    readonly NOT_OWNER: "NOT_OWNER";
    readonly DUPLICATE_BUILDING: "DUPLICATE_BUILDING";
};
//# sourceMappingURL=buildings.d.ts.map