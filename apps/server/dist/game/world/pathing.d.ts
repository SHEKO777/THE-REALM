import { type Terrain } from "./terrain.js";
import { type Coord } from "./coords.js";
export declare const TERRAIN_MOVE_COST: Record<Terrain, number>;
export declare const DIAGONAL_COST: number;
export type TerrainAt = (x: number, y: number) => Terrain;
export type RouteResult = {
    /** Inclusive waypoints from rom to 	o. */
    path: Coord[];
    /** Sum of per-terrain costs (diagonals included). */
    cost: number;
    /** Number of steps (path.length - 1). */
    steps: number;
};
export declare function findRoute(size: number, terrainAt: TerrainAt, from: Coord, to: Coord, opts?: {
    blocked?: (x: number, y: number) => boolean;
}): RouteResult | null;
//# sourceMappingURL=pathing.d.ts.map