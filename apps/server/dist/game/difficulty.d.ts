export declare const DIFFICULTY_BANDS: readonly ["OUTER", "MID", "INNER", "CORE"];
export type DifficultyBand = (typeof DIFFICULTY_BANDS)[number];
/** Chebyshev distance from the world centre, in tiles. */
export declare function distanceFromCenter(size: number, x: number, y: number): number;
/** 0 at the rim, 1 at the exact centre. */
export declare function centrality(size: number, x: number, y: number): number;
export declare function difficultyBand(size: number, x: number, y: number): DifficultyBand;
export type DifficultyTuning = {
    band: DifficultyBand;
    /** Multiplier on enemy/boss power. */
    enemyPowerMult: number;
    /** Multiplier on material drop rates and reward quality. */
    rewardMult: number;
    /** 0..1 exploration risk shown in scouting reports. */
    risk: number;
};
export declare function difficultyAt(size: number, x: number, y: number): DifficultyTuning;
//# sourceMappingURL=difficulty.d.ts.map