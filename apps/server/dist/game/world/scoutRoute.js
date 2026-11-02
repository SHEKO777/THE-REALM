import { TERRAIN_MOVE_COST } from "./pathing.js";
function regionIndexOf(regionKey) {
    const n = Number.parseInt(regionKey.slice("region-".length), 10);
    return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER;
}
function walkable(graph, tileId) {
    const node = graph.byTileId.get(tileId);
    return !!node && Number.isFinite(TERRAIN_MOVE_COST[node.terrain]);
}
/**
 * Breadth-first route from `fromRegionKey` to a single undiscovered target,
 * using only already-discovered regions as intermediates. Returns the inclusive
 * region-key path, or null when the frontier cannot be reached without crossing
 * another unexplored region.
 */
export function findScoutRoute(graph, fromRegionKey, targetRegionKey, discovered) {
    if (!discovered.has(fromRegionKey))
        return null;
    if (discovered.has(targetRegionKey))
        return null;
    const from = graph.byKey.get(fromRegionKey);
    const target = graph.byKey.get(targetRegionKey);
    if (!from || !target)
        return null;
    if (from.id === target.id)
        return null;
    if (!walkable(graph, from.id) || !walkable(graph, target.id))
        return null;
    const prev = new Map([[from.id, null]]);
    const queue = [from.id];
    let head = 0;
    while (head < queue.length) {
        const current = queue[head++];
        if (current === target.id)
            break;
        for (const nextId of graph.adjacency.get(current) ?? []) {
            if (prev.has(nextId))
                continue;
            const next = graph.byTileId.get(nextId);
            if (!next)
                continue;
            const isTarget = nextId === target.id;
            if (!isTarget && !discovered.has(next.regionKey))
                continue;
            if (!walkable(graph, nextId))
                continue;
            prev.set(nextId, current);
            queue.push(nextId);
            if (isTarget)
                break;
        }
    }
    if (!prev.has(target.id))
        return null;
    const path = [];
    let cursor = target.id;
    while (cursor !== null) {
        const node = graph.byTileId.get(cursor);
        if (!node)
            return null;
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
export function findKnownRegionRoute(graph, fromRegionKey, toRegionKey, discovered) {
    const from = graph.byKey.get(fromRegionKey);
    const to = graph.byKey.get(toRegionKey);
    if (!from || !to)
        return null;
    if (!discovered.has(toRegionKey))
        return null;
    if (!walkable(graph, from.id) || !walkable(graph, to.id))
        return null;
    if (from.id === to.id)
        return [fromRegionKey];
    const prev = new Map([[from.id, null]]);
    const queue = [from.id];
    let head = 0;
    while (head < queue.length) {
        const current = queue[head++];
        if (current === to.id)
            break;
        for (const nextId of graph.adjacency.get(current) ?? []) {
            if (prev.has(nextId))
                continue;
            const next = graph.byTileId.get(nextId);
            if (!next)
                continue;
            const isTarget = nextId === to.id;
            if (!isTarget && !discovered.has(next.regionKey))
                continue;
            if (!walkable(graph, nextId))
                continue;
            prev.set(nextId, current);
            queue.push(nextId);
            if (isTarget)
                break;
        }
    }
    if (!prev.has(to.id))
        return null;
    const path = [];
    let cursor = to.id;
    while (cursor !== null) {
        const node = graph.byTileId.get(cursor);
        if (!node)
            return null;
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
export function frontierCandidates(graph, fromRegionKey, discovered) {
    const from = graph.byKey.get(fromRegionKey);
    if (!from || !discovered.has(fromRegionKey) || !walkable(graph, from.id))
        return [];
    const dist = new Map([[from.id, 0]]);
    const queue = [from.id];
    let head = 0;
    while (head < queue.length) {
        const current = queue[head++];
        const base = dist.get(current);
        for (const nextId of graph.adjacency.get(current) ?? []) {
            if (dist.has(nextId))
                continue;
            const node = graph.byTileId.get(nextId);
            if (!node || !discovered.has(node.regionKey))
                continue;
            if (!walkable(graph, nextId))
                continue;
            dist.set(nextId, base + 1);
            queue.push(nextId);
        }
    }
    const best = new Map();
    for (const [tileId, distance] of dist) {
        const current = graph.byTileId.get(tileId);
        if (!current)
            continue;
        for (const nextId of graph.adjacency.get(tileId) ?? []) {
            const node = graph.byTileId.get(nextId);
            if (!node || discovered.has(node.regionKey))
                continue;
            if (!walkable(graph, nextId))
                continue;
            const candidate = {
                targetRegionKey: node.regionKey,
                steps: distance + 1,
                fromRegionKey: current.regionKey,
            };
            const existing = best.get(node.regionKey);
            if (!existing ||
                candidate.steps < existing.steps ||
                (candidate.steps === existing.steps &&
                    regionIndexOf(candidate.fromRegionKey) < regionIndexOf(existing.fromRegionKey))) {
                best.set(node.regionKey, candidate);
            }
        }
    }
    return [...best.values()].sort((a, b) => a.steps - b.steps || regionIndexOf(a.targetRegionKey) - regionIndexOf(b.targetRegionKey));
}
//# sourceMappingURL=scoutRoute.js.map