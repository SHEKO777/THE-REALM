import { type RegionGraph } from "../../game/world/regionRoute.js";
export declare function regionGraphFor(worldId: string): Promise<RegionGraph>;
/** Test hook: the cache must be dropped whenever the DB is wiped/reseeded. */
export declare function clearRegionGraphCache(): void;
//# sourceMappingURL=regiongraph.d.ts.map