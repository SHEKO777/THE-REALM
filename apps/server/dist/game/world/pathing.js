// Per-terrain movement cost for marches. Water is impassable, so routes must
// follow real land corridors instead of cutting straight across the map.
export const TERRAIN_MOVE_COST = {
    plains: 1,
    forest: 1.4,
    hill: 1.8,
    mountain: 3,
    water: Infinity,
    desert: 1.6, // open but slow going: sand and heat
};
export const DIAGONAL_COST = Math.SQRT2;
// Minimal binary min-heap keyed by f-score. Avoids pulling in a dependency for
// a 65k-tile grid search.
class MinHeap {
    keys = [];
    vals = [];
    get size() {
        return this.keys.length;
    }
    push(key, val) {
        this.keys.push(key);
        this.vals.push(val);
        let i = this.keys.length - 1;
        while (i > 0) {
            const p = (i - 1) >> 1;
            if (this.keys[p] <= this.keys[i])
                break;
            this.swap(i, p);
            i = p;
        }
    }
    pop() {
        if (this.keys.length === 0)
            return undefined;
        const top = this.vals[0];
        const lastK = this.keys.pop();
        const lastV = this.vals.pop();
        if (this.keys.length > 0) {
            this.keys[0] = lastK;
            this.vals[0] = lastV;
            let i = 0;
            for (;;) {
                const l = i * 2 + 1;
                const r = l + 1;
                let m = i;
                if (l < this.keys.length && this.keys[l] < this.keys[m])
                    m = l;
                if (r < this.keys.length && this.keys[r] < this.keys[m])
                    m = r;
                if (m === i)
                    break;
                this.swap(i, m);
                i = m;
            }
        }
        return top;
    }
    swap(a, b) {
        [this.keys[a], this.keys[b]] = [this.keys[b], this.keys[a]];
        [this.vals[a], this.vals[b]] = [this.vals[b], this.vals[a]];
    }
}
const DIRS = [
    [0, -1],
    [1, -1],
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
    [-1, 0],
    [-1, -1],
];
function idx(x, y, size) {
    return y * size + x;
}
// A* over the tile grid with 8-direction movement and per-terrain costs.
// Returns null when no land corridor connects the endpoints. Pure: terrain is
// injected, so the same call is reproducible in tests and in the worker.
export function findRoute(size, terrainAt, from, to, opts = {}) {
    if (from.x === to.x && from.y === to.y)
        return { path: [{ x: from.x, y: from.y }], cost: 0, steps: 0 };
    const inBounds = (x, y) => x >= 0 && y >= 0 && x < size && y < size;
    if (!inBounds(from.x, from.y) || !inBounds(to.x, to.y))
        return null;
    if (!Number.isFinite(TERRAIN_MOVE_COST[terrainAt(to.x, to.y)]))
        return null;
    if (!Number.isFinite(TERRAIN_MOVE_COST[terrainAt(from.x, from.y)]))
        return null;
    const n = size * size;
    const gScore = new Float64Array(n).fill(Infinity);
    const cameFrom = new Int32Array(n).fill(-1);
    const closed = new Uint8Array(n);
    const minCost = 1; // plains
    const h = (x, y) => {
        const dx = Math.abs(x - to.x);
        const dy = Math.abs(y - to.y);
        return (Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy)) * minCost;
    };
    const open = new MinHeap();
    const sIdx = idx(from.x, from.y, size);
    gScore[sIdx] = 0;
    open.push(h(from.x, from.y), sIdx);
    while (open.size > 0) {
        const current = open.pop();
        if (current === idx(to.x, to.y, size))
            break;
        if (closed[current] === 1)
            continue;
        closed[current] = 1;
        const cx = current % size;
        const cy = (current - cx) / size;
        for (const [dx, dy] of DIRS) {
            const nx = cx + dx;
            const ny = cy + dy;
            if (!inBounds(nx, ny))
                continue;
            if (opts.blocked?.(nx, ny))
                continue;
            const cost = TERRAIN_MOVE_COST[terrainAt(nx, ny)];
            if (!Number.isFinite(cost))
                continue;
            // No corner cutting: a diagonal move needs both orthogonal neighbours open.
            if (dx !== 0 && dy !== 0) {
                if (!Number.isFinite(TERRAIN_MOVE_COST[terrainAt(cx + dx, cy)]))
                    continue;
                if (!Number.isFinite(TERRAIN_MOVE_COST[terrainAt(cx, cy + dy)]))
                    continue;
            }
            const step = cost * (dx !== 0 && dy !== 0 ? Math.SQRT2 : 1);
            const nIdx = idx(nx, ny, size);
            if (closed[nIdx] === 1)
                continue;
            const tentative = gScore[current] + step;
            if (tentative >= gScore[nIdx])
                continue;
            gScore[nIdx] = tentative;
            cameFrom[nIdx] = current;
            open.push(tentative + h(nx, ny), nIdx);
        }
    }
    const goalIdx = idx(to.x, to.y, size);
    if (!Number.isFinite(gScore[goalIdx]) || cameFrom[goalIdx] === -1)
        return null;
    const path = [];
    let cur = goalIdx;
    while (cur !== -1) {
        const x = cur % size;
        path.push({ x, y: (cur - x) / size });
        cur = cameFrom[cur];
    }
    path.reverse();
    // Collapse collinear runs: the client draws a polyline, not per-tile hops.
    const simplified = [path[0]];
    for (let i = 1; i < path.length - 1; i++) {
        const prev = path[i - 1];
        const cur2 = path[i];
        const next = path[i + 1];
        const d1x = Math.sign(cur2.x - prev.x);
        const d1y = Math.sign(cur2.y - prev.y);
        const d2x = Math.sign(next.x - cur2.x);
        const d2y = Math.sign(next.y - cur2.y);
        if (d1x !== d2x || d1y !== d2y)
            simplified.push(cur2);
    }
    simplified.push(path[path.length - 1]);
    return { path: simplified, cost: Math.round(gScore[goalIdx] * 1e6) / 1e6, steps: path.length - 1 };
}
//# sourceMappingURL=pathing.js.map