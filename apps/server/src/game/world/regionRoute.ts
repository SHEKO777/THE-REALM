import { TERRAIN_MOVE_COST } from "./pathing.js";

// Map Phase 13B: marching on the Version B region graph. The world's regions
// and their shared boundaries are seeded once (TileEdge, immutable after
// seeding — documented invariant), so routing is Dijkstra over that graph
// instead of A* over grid coordinates.
//
// This module is PURE (no DB): the caller loads tiles + edges (see
// modules/world/regiongraph.ts, which also caches them in-process per world).
// Deterministic by construction: neighbours are ordered by ascending region
// index, so the same endpoints always produce the same path and cost.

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

/** The map's own region id ("region-N") -> stable numeric index for ordering. */
function regionIndexOf(regionKey: string): number {
  const n = Number.parseInt(regionKey.slice("region-".length), 10);
  return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER;
}

/**
 * Build the adjacency graph from seeded rows. Edge rows are canonical a<b by
 * the seed; both directions are registered here so routing and adjacency
 * checks always see the symmetric neighbourhood. Self-loops and rows pointing
 * at unknown tiles are ignored (they cannot exist in seeded data).
 */
export function buildRegionGraph(
  worldId: string,
  tiles: RegionGraphNode[],
  edges: { aTileId: string; bTileId: string }[],
): RegionGraph {
  const byTileId = new Map<string, RegionGraphNode>();
  const byKey = new Map<string, RegionGraphNode>();
  for (const t of tiles) {
    byTileId.set(t.id, t);
    byKey.set(t.regionKey, t);
  }
  const adjacency = new Map<string, string[]>([...byTileId.keys()].map((id) => [id, [] as string[]]));
  for (const e of edges) {
    if (e.aTileId === e.bTileId) continue;
    if (!byTileId.has(e.aTileId) || !byTileId.has(e.bTileId)) continue;
    adjacency.get(e.aTileId)!.push(e.bTileId);
    adjacency.get(e.bTileId)!.push(e.aTileId);
  }
  for (const [id, list] of adjacency) {
    const seen = new Set<string>();
    const unique = list.filter((n) => (seen.has(n) ? false : (seen.add(n), true)));
    unique.sort((a, b) => regionIndexOf(byTileId.get(a)!.regionKey) - regionIndexOf(byTileId.get(b)!.regionKey));
    adjacency.set(id, unique);
  }
  return { worldId, byTileId, byKey, adjacency };
}

/** Minimal binary min-heap keyed by cost (self-contained: no shared state). */
class MinHeap {
  private keys: number[] = [];
  private vals: string[] = [];
  get size(): number {
    return this.keys.length;
  }
  push(key: number, val: string): void {
    this.keys.push(key);
    this.vals.push(val);
    let i = this.keys.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p]! <= this.keys[i]!) break;
      this.swap(i, p);
      i = p;
    }
  }
  pop(): string | undefined {
    if (this.keys.length === 0) return undefined;
    const top = this.vals[0]!;
    const lastK = this.keys.pop()!;
    const lastV = this.vals.pop()!;
    if (this.keys.length > 0) {
      this.keys[0] = lastK;
      this.vals[0] = lastV;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < this.keys.length && this.keys[l]! < this.keys[m]!) m = l;
        if (r < this.keys.length && this.keys[r]! < this.keys[m]!) m = r;
        if (m === i) break;
        this.swap(i, m);
        i = m;
      }
    }
    return top;
  }
  private swap(a: number, b: number): void {
    [this.keys[a], this.keys[b]] = [this.keys[b]!, this.keys[a]!];
    [this.vals[a], this.vals[b]] = [this.vals[b]!, this.vals[a]!];
  }
}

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
export function findRegionRoute(
  graph: RegionGraph,
  fromRegionKey: string,
  toRegionKey: string,
): RegionRouteResult | null {
  const from = graph.byKey.get(fromRegionKey);
  const to = graph.byKey.get(toRegionKey);
  if (!from || !to) return null;
  const walkable = (t: RegionGraphNode) => Number.isFinite(TERRAIN_MOVE_COST[t.terrain as keyof typeof TERRAIN_MOVE_COST]);
  if (!walkable(from) || !walkable(to)) return null;
  if (from.id === to.id) return { path: [fromRegionKey], cost: 0, steps: 0 };

  const gScore = new Map<string, number>([[from.id, 0]]);
  const cameFrom = new Map<string, string>();
  const closed = new Set<string>();
  const open = new MinHeap();
  open.push(0, from.id);

  while (open.size > 0) {
    const currentId = open.pop()!;
    if (closed.has(currentId)) continue;
    closed.add(currentId);
    if (currentId === to.id) break;
    const base = gScore.get(currentId)!;
    for (const nId of graph.adjacency.get(currentId) ?? []) {
      if (closed.has(nId)) continue;
      const node = graph.byTileId.get(nId)!;
      const step = TERRAIN_MOVE_COST[node.terrain as keyof typeof TERRAIN_MOVE_COST];
      if (!Number.isFinite(step)) continue;
      const tentative = base + step;
      if (tentative >= (gScore.get(nId) ?? Infinity)) continue;
      gScore.set(nId, tentative);
      cameFrom.set(nId, currentId);
      open.push(tentative, nId);
    }
  }

  if (!gScore.has(to.id) || (to.id !== from.id && !cameFrom.has(to.id))) return null;
  const keys: string[] = [];
  let cur: string | undefined = to.id;
  while (cur !== undefined) {
    keys.push(graph.byTileId.get(cur)!.regionKey);
    cur = cameFrom.get(cur);
  }
  keys.reverse();
  return {
    path: keys,
    cost: Math.round(gScore.get(to.id)! * 1e6) / 1e6,
    steps: keys.length - 1,
  };
}

/** The region's neighbours as tile ids (ascending region index). */
export function neighbourTileIds(graph: RegionGraph, tileId: string): string[] {
  return graph.adjacency.get(tileId) ?? [];
}

/**
 * Conquest adjacency on the graph: the target shares an edge with land you
 * already hold. This is the region-world counterpart of the grid's 8-direction
 * Chebyshev check — same rule ("touches land you hold"), real boundaries.
 */
export function anyNeighbourOwned(graph: RegionGraph, targetTileId: string, ownedTileIds: Set<string>): boolean {
  for (const nId of neighbourTileIds(graph, targetTileId)) {
    if (ownedTileIds.has(nId)) return true;
  }
  return false;
}

/**
 * A landmark's domain on the graph: every region within BFS depth `radius` of
 * the anchor, anchor excluded, in deterministic BFS order. Mirrors the grid's
 * Chebyshev footprint radius, but measured along shared boundaries (the plan's
 * approved footprint rule for region worlds). Ownership/terrain filters are
 * applied by the caller against FRESH rows — this is geometry only, and never
 * trusted for who holds what.
 */
export function regionFootprintTileIds(graph: RegionGraph, anchorTileId: string, radius: number): string[] {
  if (radius <= 0) return [];
  const seen = new Set<string>([anchorTileId]);
  let frontier = [anchorTileId];
  const out: string[] = [];
  for (let depth = 0; depth < radius && frontier.length > 0; depth++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const nId of graph.adjacency.get(id) ?? []) {
        if (seen.has(nId)) continue;
        seen.add(nId);
        next.push(nId);
        out.push(nId);
      }
    }
    frontier = next;
  }
  return out;
}
