import { TERRAIN_MOVE_COST } from "./pathing.js";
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

function regionIndexOf(regionKey: string): number {
  const n = Number.parseInt(regionKey.slice("region-".length), 10);
  return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER;
}

function walkable(graph: RegionGraph, tileId: string): boolean {
  const node = graph.byTileId.get(tileId);
  return !!node && Number.isFinite(TERRAIN_MOVE_COST[node.terrain as keyof typeof TERRAIN_MOVE_COST]);
}

/**
 * Breadth-first route from `fromRegionKey` to a single undiscovered target,
 * using only already-discovered regions as intermediates. Returns the inclusive
 * region-key path, or null when the frontier cannot be reached without crossing
 * another unexplored region.
 */
export function findScoutRoute(
  graph: RegionGraph,
  fromRegionKey: string,
  targetRegionKey: string,
  discovered: ReadonlySet<string>,
): string[] | null {
  if (!discovered.has(fromRegionKey)) return null;
  if (discovered.has(targetRegionKey)) return null;
  const from = graph.byKey.get(fromRegionKey);
  const target = graph.byKey.get(targetRegionKey);
  if (!from || !target) return null;
  if (from.id === target.id) return null;
  if (!walkable(graph, from.id) || !walkable(graph, target.id)) return null;

  const prev = new Map<string, string | null>([[from.id, null]]);
  const queue: string[] = [from.id];
  let head = 0;
  while (head < queue.length) {
    const current = queue[head++]!;
    if (current === target.id) break;
    for (const nextId of graph.adjacency.get(current) ?? []) {
      if (prev.has(nextId)) continue;
      const next = graph.byTileId.get(nextId);
      if (!next) continue;
      const isTarget = nextId === target.id;
      if (!isTarget && !discovered.has(next.regionKey)) continue;
      if (!walkable(graph, nextId)) continue;
      prev.set(nextId, current);
      queue.push(nextId);
      if (isTarget) break;
    }
  }
  if (!prev.has(target.id)) return null;

  const path: string[] = [];
  let cursor: string | null = target.id;
  while (cursor !== null) {
    const node = graph.byTileId.get(cursor);
    if (!node) return null;
    path.push(node.regionKey);
    cursor = prev.get(cursor) ?? null;
  }
  path.reverse();
  return path;
}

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
export function findKnownRegionRoute(
  graph: RegionGraph,
  fromRegionKey: string,
  toRegionKey: string,
  discovered: ReadonlySet<string>,
): string[] | null {
  const from = graph.byKey.get(fromRegionKey);
  const to = graph.byKey.get(toRegionKey);
  if (!from || !to) return null;
  if (!discovered.has(toRegionKey)) return null;
  if (!walkable(graph, from.id) || !walkable(graph, to.id)) return null;
  if (from.id === to.id) return [fromRegionKey];

  const prev = new Map<string, string | null>([[from.id, null]]);
  const queue: string[] = [from.id];
  let head = 0;
  while (head < queue.length) {
    const current = queue[head++]!;
    if (current === to.id) break;
    for (const nextId of graph.adjacency.get(current) ?? []) {
      if (prev.has(nextId)) continue;
      const next = graph.byTileId.get(nextId);
      if (!next) continue;
      const isTarget = nextId === to.id;
      if (!isTarget && !discovered.has(next.regionKey)) continue;
      if (!walkable(graph, nextId)) continue;
      prev.set(nextId, current);
      queue.push(nextId);
      if (isTarget) break;
    }
  }
  if (!prev.has(to.id)) return null;

  const path: string[] = [];
  let cursor: string | null = to.id;
  while (cursor !== null) {
    const node = graph.byTileId.get(cursor);
    if (!node) return null;
    path.push(node.regionKey);
    cursor = prev.get(cursor) ?? null;
  }
  path.reverse();
  return path;
}

/**
 * All undiscovered regions reachable in ONE edge from known territory, with the
 * shortest known-territory route from the scout. BFS is run once over the
 * discovered set, so this is O(discovered edges) rather than a route query per
 * candidate. Ordered by distance, then stable region index.
 */
export function frontierCandidates(
  graph: RegionGraph,
  fromRegionKey: string,
  discovered: ReadonlySet<string>,
): ScoutFrontierCandidate[] {
  const from = graph.byKey.get(fromRegionKey);
  if (!from || !discovered.has(fromRegionKey) || !walkable(graph, from.id)) return [];

  const dist = new Map<string, number>([[from.id, 0]]);
  const queue: string[] = [from.id];
  let head = 0;
  while (head < queue.length) {
    const current = queue[head++]!;
    const base = dist.get(current)!;
    for (const nextId of graph.adjacency.get(current) ?? []) {
      if (dist.has(nextId)) continue;
      const node = graph.byTileId.get(nextId);
      if (!node || !discovered.has(node.regionKey)) continue;
      if (!walkable(graph, nextId)) continue;
      dist.set(nextId, base + 1);
      queue.push(nextId);
    }
  }

  const best = new Map<string, ScoutFrontierCandidate>();
  for (const [tileId, distance] of dist) {
    const current = graph.byTileId.get(tileId);
    if (!current) continue;
    for (const nextId of graph.adjacency.get(tileId) ?? []) {
      const node = graph.byTileId.get(nextId);
      if (!node || discovered.has(node.regionKey)) continue;
      if (!walkable(graph, nextId)) continue;
      const candidate: ScoutFrontierCandidate = {
        targetRegionKey: node.regionKey,
        steps: distance + 1,
        fromRegionKey: current.regionKey,
      };
      const existing = best.get(node.regionKey);
      if (
        !existing ||
        candidate.steps < existing.steps ||
        (candidate.steps === existing.steps &&
          regionIndexOf(candidate.fromRegionKey) < regionIndexOf(existing.fromRegionKey))
      ) {
        best.set(node.regionKey, candidate);
      }
    }
  }

  return [...best.values()].sort(
    (a, b) => a.steps - b.steps || regionIndexOf(a.targetRegionKey) - regionIndexOf(b.targetRegionKey),
  );
}
