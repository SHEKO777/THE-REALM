import { z } from "zod";
export declare const ClaimParamsSchema: z.ZodObject<{
    x: z.ZodNumber;
    y: z.ZodNumber;
}, "strip", z.ZodTypeAny, {
    x: number;
    y: number;
}, {
    x: number;
    y: number;
}>;
export declare const ClaimCodes: {
    readonly NOT_ADJACENT: "NOT_ADJACENT";
    readonly BLOCKED_TERRAIN: "BLOCKED_TERRAIN";
    readonly ALREADY_OWNED: "ALREADY_OWNED";
    readonly ALREADY_CLAIMED: "ALREADY_CLAIMED";
    readonly INSUFFICIENT: "INSUFFICIENT";
    readonly NO_PLAYER: "NO_PLAYER";
    readonly NO_WORLD: "NO_WORLD";
    readonly LEVEL_LOCKED: "LEVEL_LOCKED";
    readonly NOT_COMPLETE: "NOT_COMPLETE";
    readonly ALREADY_CLAIMED_REWARD: "ALREADY_CLAIMED_REWARD";
};
//# sourceMappingURL=claim.d.ts.map