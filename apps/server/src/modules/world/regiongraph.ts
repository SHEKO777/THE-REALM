import { prisma } from "../../app.js";
import { buildRegionGraph, type RegionGraph } from "../../game/world/regionRoute.js";

// Map Phase 13B: the region world's adjacency/routing graph, loaded once per
// world and cached in process. TileEdge is IMMUTABLE after seeding (documented
// invariant of the frozen Version B geometry), so a cached graph can never go
// stale; the cache is keyed by world id (a uuid, never the name), so a
// reseeded world (fresh id) automatically misses and reloads. ~7.5k nodes /
// ~20k pairs ≈ 1–2 MB per region world.

const cache = new Map<string, RegionGraph>();

export async function regionGraphFor(worldId: string): Promise<RegionGraph> {
  const hit = cache.get(worldId);
  if (hit) return hit;
  // Tiles + edges are seed-time data and never mutated, so they are read
  // outside any gameplay transaction on purpose (no snapshot surprises, and
  // every concurrent march shares one graph object).
  const [tiles, edges] = await Promise.all([
    prisma.tile.findMany({
      where: { worldId, regionKey: { not: null } },
      select: { id: true, x: true, y: true, regionKey: true, terrain: true },
    }),
    prisma.tileEdge.findMany({ where: { worldId }, select: { aTileId: true, bTileId: true } }),
  ]);
  const graph = buildRegionGraph(
    worldId,
    tiles.map((t) => ({ ...t, regionKey: t.regionKey as string })),
    edges,
  );
  cache.set(worldId, graph);
  return graph;
}

/** Test hook: the cache must be dropped whenever the DB is wiped/reseeded. */
export function clearRegionGraphCache(): void {
  cache.clear();
}
