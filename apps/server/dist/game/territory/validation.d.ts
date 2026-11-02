export declare function isClaimableTerrain(terrain: string): boolean;
export type ClaimCheck = {
    ok: true;
} | {
    ok: false;
    code: "BLOCKED_TERRAIN" | "ALREADY_OWNED" | "ALREADY_CLAIMED" | "NOT_ADJACENT";
    message: string;
};
export declare function checkClaimable(args: {
    terrain: string;
    ownerPlayerId: string | null;
    requesterPlayerId: string;
    target: {
        x: number;
        y: number;
    };
    ownedTiles: {
        x: number;
        y: number;
    }[];
}): ClaimCheck;
//# sourceMappingURL=validation.d.ts.map