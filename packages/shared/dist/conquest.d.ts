import { z } from "zod";
export declare const TileCoordSchema: z.ZodObject<{
    x: z.ZodNumber;
    y: z.ZodNumber;
}, "strip", z.ZodTypeAny, {
    x: number;
    y: number;
}, {
    x: number;
    y: number;
}>;
export declare const ConquestInfoSchema: z.ZodObject<{
    x: z.ZodNumber;
    y: z.ZodNumber;
}, "strip", z.ZodTypeAny, {
    x: number;
    y: number;
}, {
    x: number;
    y: number;
}>;
export declare const ConquestCodes: {
    readonly NOT_ADJACENT: "NOT_ADJACENT";
    readonly BLOCKED_TERRAIN: "BLOCKED_TERRAIN";
    readonly OWN_TARGET: "OWN_TARGET";
    readonly CAPITAL_IMMUNE: "CAPITAL_IMMUNE";
    readonly NO_TERRITORY: "NO_TERRITORY";
    readonly NO_ROUTE: "NO_ROUTE";
};
//# sourceMappingURL=conquest.d.ts.map