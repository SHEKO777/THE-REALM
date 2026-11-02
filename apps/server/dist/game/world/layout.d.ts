import { type Terrain } from "./terrain.js";
import { type Coord } from "./coords.js";
export type TileSeed = Coord & {
    terrain: Terrain;
};
export declare function generateGrid(seed: string, size: number): TileSeed[];
export declare function pickSpreadStarts(seed: string, size: number, count: number, minDistance: number, landTiles: Coord[]): Coord[];
export declare function landTilesOf(grid: TileSeed[]): Coord[];
//# sourceMappingURL=layout.d.ts.map