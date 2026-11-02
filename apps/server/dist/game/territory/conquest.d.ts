export declare function isConquerableTerrain(terrain: string): boolean;
export type ConquestCheck = {
    ok: true;
} | {
    ok: false;
    code: "BLOCKED_TERRAIN" | "OWN_TARGET" | "CAPITAL_IMMUNE" | "NOT_ADJACENT" | "NO_TERRITORY" | "CASTLE_PROTECTED";
    message: string;
};
export declare function checkConquerable(args: {
    terrain: string;
    ownerPlayerId: string | null;
    requesterPlayerId: string;
    isCapital: boolean;
    /** True when the target is a protected trade-castle tile. */
    isCastle?: boolean;
    target: {
        x: number;
        y: number;
    };
    ownedTiles: {
        x: number;
        y: number;
    }[];
    /** Pre-computed adjacency (region worlds supply edge-adjacency). */
    adjacent?: boolean;
}): ConquestCheck;
//# sourceMappingURL=conquest.d.ts.map