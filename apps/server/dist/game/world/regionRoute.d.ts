export type RegionGraphNode = {
    id: string;
    x: number;
    y: number;
    regionKey: string;
    terrain: string;
};
export type RegionGraph = {
    worldId: string;
    byTileId: Map<string, RegionGraphNode>;
    byKey: Map<string, RegionGraphNode>;
    /** tileId -> neighbour tileIds, ascending region index (deterministic). */
    adjacency: Map<string, string[]>;
};
/**
 * Build the adjacency graph from seeded rows. Edge rows are canonical a<b by
 * the seed; both directions are registered here so routing and adjacency
 * checks always see the symmetric neighbourhood. Self-loops and rows pointing
 * at unknown tiles are ignored (they cannot exist in seeded data).
 */
export declare function buildRegionGraph(worldId: string, tiles: RegionGraphNode[], edges: {
    aTileId: string;
    bTileId: string;
}[]): RegionGraph;
export type RegionRouteResult = {
    /** Region ids from staging to target, inclusive. */
    path: string[];
    /** Sum of per-region terrain costs, same units marchDurationMs consumes. */
    cost: number;
    /** Number of graph steps (path.length - 1). */
    steps: number;
};
/**
 * Dijkstra over the region graph. Step cost is the ENTERING region's terrain
 * cost on the same TERRAIN_MOVE_COST scale the grid router uses (v1 worlds are
 * all plains ⇒ uniform cost 1 per step), so the travel-time formula, minimum
 * and cap are untouched. Returns null when the endpoints are not connected —
 * islands exist in the frozen geometry and must never be reachable by road.
 */
export declare function findRegionRoute(graph: RegionGraph, fromRegionKey: string, toRegionKey: string): RegionRouteResult | null;
/** The region's neighbours as tile ids (ascending region index). */
export declare function neighbourTileIds(graph: RegionGraph, tileId: string): string[];
/**
 * Conquest adjacency on the graph: the target shares an edge with land you
 * already hold. This is the region-world counterpart of the grid's 8-direction
 * Chebyshev check — same rule ("touches land you hold"), real boundaries.
 */
export declare function anyNeighbourOwned(graph: RegionGraph, targetTileId: string, ownedTileIds: Set<string>): boolean;
/**
 * A landmark's domain on the graph: every region within BFS depth `radius` of
 * the anchor, anchor excluded, in deterministic BFS order. Mirrors the grid's
 * Chebyshev footprint radius, but measured along shared boundaries (the plan's
 * approved footprint rule for region worlds). Ownership/terrain filters are
 * applied by the caller against FRESH rows — this is geometry only, and never
 * trusted for who holds what.
 */
export declare function regionFootprintTileIds(graph: RegionGraph, anchorTileId: string, radius: number): string[];
//# sourceMappingURL=regionRoute.d.ts.map