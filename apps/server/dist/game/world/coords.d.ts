export type Coord = {
    x: number;
    y: number;
};
export declare function chebyshev(a: Coord, b: Coord): number;
export declare function manhattan(a: Coord, b: Coord): number;
export declare function isAdjacent(a: Coord, b: Coord): boolean;
export declare function inBounds(size: number, x: number, y: number): boolean;
export declare function neighbors(size: number, x: number, y: number): Coord[];
//# sourceMappingURL=coords.d.ts.map