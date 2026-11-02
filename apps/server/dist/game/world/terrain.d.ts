export declare const TERRAINS: readonly ["plains", "forest", "hill", "mountain", "water", "desert"];
export type Terrain = (typeof TERRAINS)[number];
/**
 * How "equatorial" a row is: 1 at the middle of the map, 0 at either edge.
 * Phase A uses this to place a hot, dry belt of desert around the dangerous
 * heart of the world while keeping the polar margins free of it.
 */
export declare function equatorial(size: number, y: number): number;
export declare function terrainAt(seed: string, size: number, x: number, y: number): Terrain;
export declare function isLand(terrain: Terrain): boolean;
//# sourceMappingURL=terrain.d.ts.map