import { type DifficultyBand } from "../difficulty.js";
export type LairSpec = {
    key: string;
    name: string;
    kind: "WORLD" | "BLACKSMITH";
    /** Desired difficulty band; the placed tile's real band sets power. */
    band: DifficultyBand;
    recipeId: string | null;
    baseHp: number;
};
export declare const LAIR_SPECS: LairSpec[];
export type LairSeed = LairSpec & {
    x: number;
    y: number;
    powerMult: number;
    maxHp: number;
};
/**
 * Deterministic lair scatter. Each spec wants its difficulty band; candidates
 * are drawn from a seeded RNG and snapped to holdable land, rejecting lairs
 * too close to an already-placed one. Pure: same (seed, size) → same lairs.
 */
export declare function generateLairs(seed: string, size: number): LairSeed[];
//# sourceMappingURL=lairs.d.ts.map