import { type Coord } from "./coords.js";
export type StartingRegion = {
    index: number;
    name: string;
    center: Coord;
    radius: number;
};
export declare const REGION_COUNT = 5;
export declare const REGION_RADIUS = 12;
export declare function nearestLand(seed: string, size: number, from: Coord, maxRadius?: number): Coord;
export declare function startingRegions(seed: string, size: number, count?: number, ringFraction?: number): StartingRegion[];
export declare function pickRegionForSlot(existingCounts: number[]): number;
export declare function regionCounts(assigned: readonly number[], count: number): number[];
//# sourceMappingURL=regions.d.ts.map