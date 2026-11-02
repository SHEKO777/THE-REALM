import type { RegionGraph } from "./regionRoute.js";
/**
 * Phase 25 — frontier scouting over the frozen Version B region graph.
 *
 * Pure routing: no DB, no timestamps. The server loads the graph and the
 * caller's discovered set, then asks these functions for a route. The rule is
 * deliberately strict:
 *
 *   a scout may move through regions the ruler already knows and may END on
 *   exactly ONE undiscovered frontier region. It can never skip over an
 *   unexplored region, and a region already discovered is refused as a target.
 *
 * Water and other impassable region terrain is never entered (same terrain
 * table as marches). The final target must also be passable; a hidden lake can
 * never be "scouted" as a shortcut.
 */
export type ScoutFrontierCandidate = {
    targetRegionKey: string;
    /** Number of region edges from the scout's current region (target included). */
    steps: number;
    /** The already-known region sharing the final boundary with the target. */
    fromRegionKey: string;
};
/**
 * Breadth-first route from `fromRegionKey` to a single undiscovered target,
 * using only already-discovered regions as intermediates. Returns the inclusive
 * region-key path, or null when the frontier cannot be reached without crossing
 * another unexplored region.
 */
export declare function findScoutRoute(graph: RegionGraph, fromRegionKey: string, targetRegionKey: string, discovered: ReadonlySet<string>): string[] | null;
/**
 * Phase 28.1 — route home over already-known land.
 *
 * A returning scout may only cross regions the ruler has discovered, and the
 * destination (its own HQ) must be known. The starting region is always
 * allowed even when it is not discovered yet: a scout standing on the frontier
 * target during DISCOVERING is physically there, and its first step home is a
 * real boundary crossing into known territory. Returns the inclusive region-key
 * path, or null when no known route exists. Deliberately separate from
 * `findRegionRoute`, which can traverse hidden regions.
 */
export declare function findKnownRegionRoute(graph: RegionGraph, fromRegionKey: string, toRegionKey: string, discovered: ReadonlySet<string>): string[] | null;
/**
 * All undiscovered regions reachable in ONE edge from known territory, with the
 * shortest known-territory route from the scout. BFS is run once over the
 * discovered set, so this is O(discovered edges) rather than a route query per
 * candidate. Ordered by distance, then stable region index.
 */
export declare function frontierCandidates(graph: RegionGraph, fromRegionKey: string, discovered: ReadonlySet<string>): ScoutFrontierCandidate[];
//# sourceMappingURL=scoutRoute.d.ts.map