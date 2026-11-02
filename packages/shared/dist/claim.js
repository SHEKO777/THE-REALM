import { z } from "zod";
export const ClaimParamsSchema = z.object({
    x: z.coerce.number().int(),
    y: z.coerce.number().int(),
});
export const ClaimCodes = {
    NOT_ADJACENT: "NOT_ADJACENT",
    BLOCKED_TERRAIN: "BLOCKED_TERRAIN",
    ALREADY_OWNED: "ALREADY_OWNED",
    ALREADY_CLAIMED: "ALREADY_CLAIMED",
    INSUFFICIENT: "INSUFFICIENT",
    NO_PLAYER: "NO_PLAYER",
    NO_WORLD: "NO_WORLD",
    LEVEL_LOCKED: "LEVEL_LOCKED",
    NOT_COMPLETE: "NOT_COMPLETE",
    ALREADY_CLAIMED_REWARD: "ALREADY_CLAIMED_REWARD",
};
//# sourceMappingURL=claim.js.map