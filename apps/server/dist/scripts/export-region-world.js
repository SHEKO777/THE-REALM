// Map Phase 13: one-time (but re-runnable) export of the Version B region
// world, taken straight from the geometry the map itself draws — the exact
// module the browser renders (`apps/web/src/pages/map/worldB.ts`) and the exact
// adjacency rule the approved recon measured (`spawn-layout-recon.mjs`):
// canonical 2-dp shared-boundary edge keys over every region ring, all-pairs
// adjacency per key, largest-component = mainland.
//
// Run from apps/server:   npx tsx src/scripts/export-region-world.ts
//
// Output: src/scripts/data/region-world.json — frozen map data (approved
// geometry), not a live reflection. `hash` covers only {regions, edges}, so
// re-running the export must reproduce it byte-for-byte; the seed and the
// tests treat the APPROVED COUNTS below as drift tripwires. Nothing here
// writes to any database.
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
// Approved facts from the Phase-10/12 recon + the frozen spawn layout review.
const EXPECTED = {
    regions: 7482,
    edgePairs: 19980,
    components: 6,
    mainland: 7406,
    islands: [51, 21, 2, 1, 1],
    degreeMin: 1,
    degreeMax: 10,
    degreeAvg: 5.36,
};
function fail(msg) {
    console.error(`[export-region-world] FAILED: ${msg}`);
    process.exit(1);
}
// Same ring parsing as the recon tool: split subpaths on "M", drop "Z", keep
// rings with at least three vertices.
function parseRings(d) {
    const parts = d.split("M").slice(1);
    const rings = [];
    for (const p of parts) {
        const nums = p.replace(/Z/g, "").match(/-?[0-9.]+/g);
        if (nums && nums.length >= 6)
            rings.push(nums.map(Number));
    }
    return rings;
}
// Canonical shared-boundary key: both endpoints at 2 decimals, lexicographic
// order so direction never matters.
function edgeKey(x1, y1, x2, y2) {
    const a = `${x1.toFixed(2)},${y1.toFixed(2)}`;
    const b = `${x2.toFixed(2)},${y2.toFixed(2)}`;
    return a < b ? `${a}|${b}` : `${b}|${a}`;
}
// Computed specifier: this package's rootDir is src/, so a literal import of
// the web app would break `tsc -b`. tsx resolves the .ts file at runtime.
async function loadWorldB() {
    const href = new URL("../../../web/src/pages/map/worldB.ts", import.meta.url).href;
    const mod = (await import(href));
    const world = mod.getWorldB();
    if (!world || !Array.isArray(world.regions) || world.regions.length === 0) {
        fail("getWorldB() returned no regions.");
    }
    return world;
}
async function main() {
    const world = await loadWorldB();
    const regions = world.regions;
    // Canonical order: numeric region index; ids must be contiguous or the
    // artifact would silently drift from the map's public id space.
    const ordered = [...regions].sort((a, b) => parseInt(a.id.slice(7), 10) - parseInt(b.id.slice(7), 10));
    for (let i = 0; i < ordered.length; i++) {
        if (ordered[i].id !== `region-${i}`) {
            fail(`region ids are not contiguous (position ${i} = ${ordered[i].id}).`);
        }
    }
    if (ordered.length !== EXPECTED.regions) {
        fail(`region count ${ordered.length} != approved ${EXPECTED.regions}.`);
    }
    // Adjacency: canonical edge keys -> region index lists (each region counts
    // a key once), then all pairs of each shared key.
    const keyToRegions = new Map();
    for (let ri = 0; ri < ordered.length; ri++) {
        const rings = parseRings(ordered[ri].d);
        if (rings.length === 0)
            fail(`region-${ri} has no parseable rings.`);
        const seen = new Set();
        for (const ring of rings) {
            const n = ring.length / 2;
            for (let i = 0; i < n; i++) {
                const k = edgeKey(ring[i * 2], ring[i * 2 + 1], ring[((i + 1) % n) * 2], ring[((i + 1) % n) * 2 + 1]);
                if (seen.has(k))
                    continue;
                seen.add(k);
                const list = keyToRegions.get(k);
                if (list)
                    list.push(ri);
                else
                    keyToRegions.set(k, [ri]);
            }
        }
    }
    const adj = ordered.map(() => []);
    const addPair = (a, b) => {
        if (!adj[a].includes(b))
            adj[a].push(b);
        if (!adj[b].includes(a))
            adj[b].push(a);
    };
    for (const list of keyToRegions.values()) {
        if (list.length < 2)
            continue;
        for (let i = 0; i < list.length; i++) {
            for (let j = i + 1; j < list.length; j++)
                addPair(list[i], list[j]);
        }
    }
    const edges = [];
    for (let i = 0; i < adj.length; i++) {
        for (const j of adj[i])
            if (i < j)
                edges.push([i, j]);
    }
    edges.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
    // Components (iterative DFS), largest = mainland.
    const comp = new Int32Array(ordered.length).fill(-1);
    const compSizes = [];
    for (let i = 0; i < ordered.length; i++) {
        if (comp[i] >= 0)
            continue;
        const nc = compSizes.length;
        const stack = [i];
        comp[i] = nc;
        let size = 0;
        while (stack.length) {
            const u = stack.pop();
            size++;
            for (const v of adj[u])
                if (comp[v] < 0) {
                    comp[v] = nc;
                    stack.push(v);
                }
        }
        compSizes.push(size);
    }
    let mainComp = 0;
    for (let i = 1; i < compSizes.length; i++)
        if (compSizes[i] > compSizes[mainComp])
            mainComp = i;
    const mainlandSize = compSizes[mainComp];
    const islands = compSizes.filter((_, i) => i !== mainComp).sort((a, b) => b - a);
    // Mainland degree statistics (the approved min/avg/max).
    let degreeMin = Infinity;
    let degreeMax = -Infinity;
    let degreeSum = 0;
    for (let i = 0; i < ordered.length; i++) {
        if (comp[i] !== mainComp)
            continue;
        const d = adj[i].length;
        degreeMin = Math.min(degreeMin, d);
        degreeMax = Math.max(degreeMax, d);
        degreeSum += d;
    }
    const degreeAvg = degreeSum / mainlandSize;
    // Approved-count tripwires: refuse to write an artifact that silently
    // disagrees with the frozen map.
    const mismatches = [];
    if (edges.length !== EXPECTED.edgePairs)
        mismatches.push(`edgePairs ${edges.length} != ${EXPECTED.edgePairs}`);
    if (compSizes.length !== EXPECTED.components)
        mismatches.push(`components ${compSizes.length} != ${EXPECTED.components}`);
    if (mainlandSize !== EXPECTED.mainland)
        mismatches.push(`mainland ${mainlandSize} != ${EXPECTED.mainland}`);
    if (islands.length !== EXPECTED.islands.length || islands.some((s, i) => s !== EXPECTED.islands[i])) {
        mismatches.push(`islands [${islands.join(",")}] != [${EXPECTED.islands.join(",")}]`);
    }
    if (degreeMin !== EXPECTED.degreeMin)
        mismatches.push(`degreeMin ${degreeMin} != ${EXPECTED.degreeMin}`);
    if (degreeMax !== EXPECTED.degreeMax)
        mismatches.push(`degreeMax ${degreeMax} != ${EXPECTED.degreeMax}`);
    if (Number(degreeAvg.toFixed(2)) !== EXPECTED.degreeAvg) {
        mismatches.push(`degreeAvg ${degreeAvg.toFixed(2)} != ${EXPECTED.degreeAvg}`);
    }
    if (mismatches.length)
        fail(mismatches.join("; "));
    const regionIds = ordered.map((r) => r.id);
    const hash = createHash("sha256").update(JSON.stringify({ regions: regionIds, edges })).digest("hex");
    const artifact = {
        version: 1,
        source: "apps/web/src/pages/map/worldB.ts (getWorldB)",
        generatedAt: new Date().toISOString(),
        counts: {
            regions: regionIds.length,
            edgePairs: edges.length,
            sharedEdgeKeys: keyToRegions.size,
            components: compSizes.length,
            mainland: mainlandSize,
            islands,
        },
        degrees: { min: degreeMin, avg: Number(degreeAvg.toFixed(2)), max: degreeMax },
        hash,
        regions: regionIds,
        edges,
    };
    const outPath = fileURLToPath(new URL("./data/region-world.json", import.meta.url));
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, JSON.stringify(artifact, null, 1) + "\n", "utf8");
    console.log(`[export-region-world] wrote ${outPath}\n` +
        `  regions=${artifact.counts.regions} edgePairs=${artifact.counts.edgePairs} ` +
        `sharedEdgeKeys=${artifact.counts.sharedEdgeKeys}\n` +
        `  components=${artifact.counts.components} mainland=${artifact.counts.mainland} ` +
        `islands=[${islands.join(",")}]\n` +
        `  degrees min/avg/max=${degreeMin}/${degreeAvg.toFixed(2)}/${degreeMax}\n` +
        `  hash=${hash}`);
}
main().catch((e) => fail(e instanceof Error ? (e.stack ?? e.message) : String(e)));
//# sourceMappingURL=export-region-world.js.map