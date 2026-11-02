import { type Coord } from "./coords.js";
export declare const LANDMARK_KINDS: readonly ["CAPITAL", "FORTRESS", "STRONGHOLD", "OUTPOST", "MINE_SITE"];
export type LandmarkKind = (typeof LANDMARK_KINDS)[number];
/** A generated site, exactly as the seeding script writes it. */
export type LandmarkSeed = {
    x: number;
    y: number;
    kind: LandmarkKind;
    name: string;
    radius: number;
};
export declare const LANDMARK_SPECS: Record<LandmarkKind, {
    radius: number;
    fortification: number;
}>;
export declare function landmarkSpec(kind: string): {
    radius: number;
    fortification: number;
};
export declare function landmarkBudget(size: number): number;
/**
 * Deterministic scatter of NEUTRAL strategic locations.
 *
 * Landmarks are seeded inside and around the homelands (so every ruler has
 * real targets within reach) and across the open map, always on holdable land,
 * always at least `minGap` tiles from each other so each reads as a distinct
 * place rather than a blob.
 */
export declare function generateLandmarks(seed: string, size: number, opts?: {
    count?: number;
    minGap?: number;
}): LandmarkSeed[];
/**
 * Footprint of a landmark: the tiles a conquest transfers with it.
 *
 * Rules keep this safe and readable:
 *  - only holdable terrain (never water/mountain, never a capital tile),
 *  - never the requester's own tiles,
 *  - only land belonging to the holder being defeated â€” a third ruler's tile
 *    sitting inside the radius is never swept up,
 *  - the anchor itself is always included.
 *
 * The caller still applies the ownership write conditionally on the pre-battle
 * owner, so a rival arriving later cannot cause a lost update.
 */
export declare function footprintTiles<T extends Coord & {
    terrain: string;
    isCapital: boolean;
    ownerPlayerId: string | null;
}>(anchor: Coord, radius: number, tiles: T[], requesterPlayerId: string, defenderPlayerId: string | null, exclude?: Set<string>): T[];
//# sourceMappingURL=landmarks.d.ts.map