// Map Phase 13: seed the Version B region world ("main-b") — the server-side
// region world whose tiles ARE the map's own presentation regions. Two frozen
// inputs, both consumed verbatim:
//
//   src/scripts/data/region-world.json     region ids + adjacency (exported by
//                                          export-region-world.ts from the live
//                                          map geometry, hash-verified here)
//   docs/qa/.../spawn-layout.json          the ten approved starting areas
//                                          (centres, radius 1642.0 wu, castle
//                                          region + six members each)
//
// Nothing here touches the legacy grid world ("main"), any account, or any
// owned tile — a before/after snapshot of every foreign table proves it.
// Idempotent: guarded by the DataMigration ledger `phase13-region-world`, and
// every insert is createMany/skipDuplicates or a drift-checked upsert, so a
// crashed run can simply be re-run. Capital landmarks are NOT placed here —
// they are born with each kingdom at registration (players/service.ts, D7
// radius 0).
//
// Run from apps/server:   npx tsx src/scripts/seed-region-world.ts
// Tests:                  seedRegionWorld(prisma)  (see spawns.test.ts)
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFileSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";
export const REGION_WORLD_NAME = "main-b";
export const REGION_WORLD_SEED = "region-world-b-v1"; // fixed: geometry comes from the map, not a PRNG
export const REGION_LEDGER = "phase13-region-world";
// Synthetic coordinate space for region tiles: x = X_BASE + region index,
// y = 0. The map's own coordinates live in the geometry/centroid columns; the
// legacy grid coordinates are a different, non-overlapping space.
const X_BASE = 100000;
const TILE_BATCH = 1000;
const EDGE_BATCH = 2000;
function fail(msg) {
    throw new Error(`[seed-region-world] ${msg}`);
}
function resolveExisting(candidates, label) {
    for (const c of candidates) {
        const p = fileURLToPath(c);
        if (existsSync(p))
            return p;
    }
    fail(`${label} not found (looked at: ${candidates.map((c) => fileURLToPath(c)).join("; ")}) — run export-region-world.ts / restore docs/qa first`);
}
function readData() {
    // src run (tsx) and dist run (tsc build) resolve identically-or-fallback.
    const artifactPath = resolveExisting([
        new URL("./data/region-world.json", import.meta.url),
        new URL("../../src/scripts/data/region-world.json", import.meta.url),
    ], "region-world.json");
    const layoutPath = resolveExisting([new URL("../../../../docs/qa/spawn-layout-proposal/spawn-layout.json", import.meta.url)], "spawn-layout.json");
    const artifact = JSON.parse(readFileSync(artifactPath, "utf8"));
    const layout = JSON.parse(readFileSync(layoutPath, "utf8"));
    return { artifact, layout };
}
// Same foreign-data guard as expand-world.ts: the seed may only ADD world data,
// never touch accounts, kingdoms, economy, armies or items.
async function snapshot(db) {
    const [users, players, ownedTiles, capitals, buildings, resourceRows, armies, armyUnits, attacks, inventoryItems] = await Promise.all([
        db.user.count(),
        db.player.count(),
        db.tile.count({ where: { ownerPlayerId: { not: null } } }),
        db.tile.count({ where: { isCapital: true } }),
        db.territoryBuilding.count(),
        db.playerResource.count(),
        db.army.count(),
        db.armyUnit.count(),
        db.attack.count(),
        db.inventoryItem.count(),
    ]);
    const sum = await db.playerResource.aggregate({ _sum: { amount: true } });
    return {
        users,
        players,
        ownedTiles,
        capitals,
        buildings,
        resourceRows,
        resourceSum: String(sum._sum.amount ?? 0),
        armies,
        armyUnits,
        attacks,
        inventoryItems,
    };
}
// Validate both frozen inputs BEFORE any database write: approved geometry is
// never silently altered, and a corrupt artifact can never half-seed.
function validateInputs(artifact, layout) {
    const recomputed = createHash("sha256")
        .update(JSON.stringify({ regions: artifact.regions, edges: artifact.edges }))
        .digest("hex");
    if (recomputed !== artifact.hash) {
        fail(`artifact hash mismatch (file says ${artifact.hash}, content hashes ${recomputed}) — regenerate with export-region-world.ts`);
    }
    if (artifact.regions.length !== artifact.counts.regions)
        fail("artifact region list disagrees with its own counts");
    if (artifact.edges.length !== artifact.counts.edgePairs)
        fail("artifact edge list disagrees with its own counts");
    if (layout.commonRadiusWu !== 1642.0)
        fail(`layout radius ${layout.commonRadiusWu} != approved 1642.0`);
    if (layout.spawns.length !== 10)
        fail(`layout has ${layout.spawns.length} spawns != 10`);
    const byRegion = new Map();
    artifact.regions.forEach((id, i) => byRegion.set(id, i));
    const edgeSet = new Set(artifact.edges.map(([a, b]) => `${a}|${b}`));
    const hasEdge = (a, b) => {
        const ia = byRegion.get(a);
        const ib = byRegion.get(b);
        if (ia === undefined || ib === undefined)
            return false;
        return edgeSet.has(`${Math.min(ia, ib)}|${Math.max(ia, ib)}`);
    };
    const adj = new Map();
    for (const [a, b] of artifact.edges) {
        const ia = artifact.regions[a];
        const ib = artifact.regions[b];
        if (!adj.has(ia))
            adj.set(ia, new Set());
        if (!adj.has(ib))
            adj.set(ib, new Set());
        adj.get(ia).add(ib);
        adj.get(ib).add(ia);
    }
    const seenN = new Set();
    const allMembers = new Set();
    for (const s of layout.spawns) {
        if (!/^spawn-\d+$/.test(s.id))
            fail(`spawn id ${s.id} is not spawn-N`);
        if (s.n < 1 || s.n > 10 || seenN.has(s.n))
            fail(`spawn index ${s.n} duplicates or escapes 1..10`);
        seenN.add(s.n);
        if (!Array.isArray(s.center) || s.center.length !== 2 || s.center.some((v) => typeof v !== "number")) {
            fail(`${s.id}: centre is not a numeric [x, y] pair`);
        }
        if (Math.abs(s.radiusMeasuredWu - layout.commonRadiusWu) > 0.01) {
            fail(`${s.id}: measured radius ${s.radiusMeasuredWu} exceeds the 0.01 wu tolerance around 1642.0`);
        }
        if (s.members.length !== 6)
            fail(`${s.id}: ${s.members.length} members != 6`);
        if (!s.members.includes(s.castleRegionId))
            fail(`${s.id}: castle ${s.castleRegionId} is not a member`);
        for (const m of s.members) {
            if (!byRegion.has(m))
                fail(`${s.id}: member ${m} is not in the artifact`);
            if (allMembers.has(m))
                fail(`${s.id}: member ${m} is reserved by another spawn — overlap`);
            allMembers.add(m);
        }
        for (const [a, b] of s.edges) {
            if (!s.members.includes(a) || !s.members.includes(b))
                fail(`${s.id}: layout edge ${a}-${b} leaves the start area`);
            if (!hasEdge(a, b))
                fail(`${s.id}: layout edge ${a}-${b} is not an artifact edge — geometry drift`);
        }
        // The six regions must be edge-connected through the artifact's adjacency.
        const visited = new Set([s.members[0]]);
        const stack = [s.members[0]];
        while (stack.length) {
            const u = stack.pop();
            for (const v of adj.get(u) ?? []) {
                if (!visited.has(v) && s.members.includes(v)) {
                    visited.add(v);
                    stack.push(v);
                }
            }
        }
        if (visited.size !== 6)
            fail(`${s.id}: the six regions are not edge-connected (${visited.size}/6 reachable)`);
    }
    if (allMembers.size !== 60)
        fail(`spawn members total ${allMembers.size} != 60 unique regions`);
}
export async function seedRegionWorld(db, opts = {}) {
    const log = opts.verbose ? (...a) => console.log(...a) : () => { };
    const { artifact, layout } = readData();
    validateInputs(artifact, layout);
    const before = await snapshot(db);
    // ---- Ledger: already seeded? Verify and skip (no rewrite, ever). --------
    const ledger = await db.dataMigration.findUnique({ where: { name: REGION_LEDGER } });
    if (ledger) {
        const world = await db.world.findUnique({ where: { name: REGION_WORLD_NAME } });
        if (!world)
            fail("ledger row exists but main-b is missing — inspect the database before deleting anything");
        const [tiles, edges, spawns, spawnTiles] = await Promise.all([
            db.tile.count({ where: { worldId: world.id, regionKey: { not: null } } }),
            db.tileEdge.count({ where: { worldId: world.id } }),
            db.kingdomSpawn.count({ where: { worldId: world.id } }),
            db.kingdomSpawnTile.count({ where: { spawn: { worldId: world.id } } }),
        ]);
        if (tiles !== artifact.counts.regions ||
            edges !== artifact.counts.edgePairs ||
            spawns !== 10 ||
            spawnTiles !== 60) {
            fail(`ledger present but seeded counts drifted (tiles=${tiles} edges=${edges} spawns=${spawns} spawnTiles=${spawnTiles}) — inspect before touching the ledger row`);
        }
        const reserved = await db.kingdomSpawn.count({ where: { worldId: world.id, reservedByPlayerId: { not: null } } });
        const linked = await db.player.count({ where: { spawnId: { not: null } } });
        if (reserved !== linked)
            fail("reservation count does not match linked players");
        return { skipped: true, worldId: world.id, regions: tiles, edges, spawns, spawnTiles, hash: artifact.hash };
    }
    // ---- World row ----------------------------------------------------------
    let world = await db.world.findUnique({ where: { name: REGION_WORLD_NAME } });
    if (world) {
        // Crash-recovery re-run: the row must already match the frozen inputs.
        if (world.kind !== "region")
            fail(`world ${REGION_WORLD_NAME} exists with kind=${world.kind} — refusing to overwrite a different world`);
        if (world.size !== artifact.counts.regions)
            fail(`world ${REGION_WORLD_NAME} size=${world.size} != artifact ${artifact.counts.regions}`);
        if (world.seed !== REGION_WORLD_SEED)
            fail(`world ${REGION_WORLD_NAME} seed=${world.seed} != ${REGION_WORLD_SEED}`);
    }
    else {
        world = await db.world.create({
            data: { name: REGION_WORLD_NAME, size: artifact.counts.regions, seed: REGION_WORLD_SEED, kind: "region" },
        });
        log(`created world ${REGION_WORLD_NAME} (kind=region, size=${world.size})`);
    }
    // ---- Tiles: one per region, regionKey = the map's public region id ------
    let insertedTiles = 0;
    for (let i = 0; i < artifact.regions.length; i += TILE_BATCH) {
        const chunk = artifact.regions.slice(i, i + TILE_BATCH).map((regionKey, k) => ({
            worldId: world.id,
            x: X_BASE + i + k,
            y: 0,
            terrain: "plains",
            regionKey,
        }));
        const res = await db.tile.createMany({ data: chunk, skipDuplicates: true });
        insertedTiles += res.count;
    }
    if (insertedTiles)
        log(`inserted ${insertedTiles} region tiles`);
    const tiles = await db.tile.findMany({
        where: { worldId: world.id, regionKey: { not: null } },
        select: { id: true, regionKey: true },
    });
    if (tiles.length !== artifact.counts.regions) {
        fail(`tile count ${tiles.length} != artifact ${artifact.counts.regions} — main-b holds foreign rows`);
    }
    const idByRegion = new Map(tiles.map((t) => [t.regionKey, t.id]));
    // ---- Edges: one row per unique adjacent pair ---------------------------
    let insertedEdges = 0;
    for (let i = 0; i < artifact.edges.length; i += EDGE_BATCH) {
        const chunk = artifact.edges.slice(i, i + EDGE_BATCH).map(([a, b]) => ({
            worldId: world.id,
            aTileId: idByRegion.get(artifact.regions[a]),
            bTileId: idByRegion.get(artifact.regions[b]),
        }));
        const res = await db.tileEdge.createMany({ data: chunk, skipDuplicates: true });
        insertedEdges += res.count;
    }
    if (insertedEdges)
        log(`inserted ${insertedEdges} adjacency edges`);
    // ---- Spawns: the ten approved starting areas, verbatim -----------------
    for (const s of layout.spawns) {
        const castleTileId = idByRegion.get(s.castleRegionId);
        const existing = await db.kingdomSpawn.findUnique({
            where: { worldId_spawnIndex: { worldId: world.id, spawnIndex: s.n } },
        });
        let spawnId;
        if (existing) {
            // Approved geometry is frozen: never silently rewrite a spawn row.
            if (existing.name !== s.id ||
                existing.centerX !== s.center[0] ||
                existing.centerY !== s.center[1] ||
                existing.radius !== layout.commonRadiusWu ||
                existing.castleTileId !== castleTileId) {
                fail(`${s.id} row differs from the frozen layout — refusing to alter approved spawn geometry`);
            }
            spawnId = existing.id;
        }
        else {
            const created = await db.kingdomSpawn.create({
                data: {
                    worldId: world.id,
                    spawnIndex: s.n,
                    name: s.id,
                    centerX: s.center[0],
                    centerY: s.center[1],
                    radius: layout.commonRadiusWu,
                    castleTileId,
                },
            });
            spawnId = created.id;
        }
        // The six regions; ord = position in the layout's frozen member order.
        await db.kingdomSpawnTile.createMany({
            data: s.members.map((regionKey, ord) => ({ spawnId, tileId: idByRegion.get(regionKey), ord })),
            skipDuplicates: true,
        });
    }
    log(`bound ${layout.spawns.length} spawns to their approved regions`);
    // ---- Post-invariants ----------------------------------------------------
    const [tCount, eCount, sCount, stCount] = await Promise.all([
        db.tile.count({ where: { worldId: world.id, regionKey: { not: null } } }),
        db.tileEdge.count({ where: { worldId: world.id } }),
        db.kingdomSpawn.count({ where: { worldId: world.id } }),
        db.kingdomSpawnTile.count({ where: { spawn: { worldId: world.id } } }),
    ]);
    if (tCount !== artifact.counts.regions)
        fail(`post-check: ${tCount} region tiles != ${artifact.counts.regions}`);
    if (eCount !== artifact.counts.edgePairs)
        fail(`post-check: ${eCount} edges != ${artifact.counts.edgePairs}`);
    if (sCount !== 10)
        fail(`post-check: ${sCount} spawns != 10`);
    if (stCount !== 60)
        fail(`post-check: ${stCount} spawn regions != 60`);
    const spawnRows = await db.kingdomSpawn.findMany({
        where: { worldId: world.id },
        select: {
            id: true,
            name: true,
            reservedByPlayerId: true,
            tiles: { select: { tileId: true, ord: true, tile: { select: { regionKey: true } } } },
        },
    });
    for (const sp of spawnRows) {
        if (sp.tiles.length !== 6)
            fail(`${sp.name}: ${sp.tiles.length} regions != 6`);
        const frozen = layout.spawns.find((s) => s.id === sp.name);
        const ordByKey = new Map(sp.tiles.map((t) => [t.tile.regionKey, t.ord]));
        if (frozen.members.some((m, i) => ordByKey.get(m) !== i)) {
            fail(`${sp.name}: member order no longer matches the frozen layout`);
        }
        if (sp.reservedByPlayerId) {
            const p = await db.player.findUnique({ where: { id: sp.reservedByPlayerId }, select: { spawnId: true } });
            if (!p || p.spawnId !== sp.id)
                fail(`${sp.name}: reservation is not mirrored by its player row`);
        }
    }
    // ---- Foreign data untouched --------------------------------------------
    const after = await snapshot(db);
    if (JSON.stringify(before) !== JSON.stringify(after)) {
        fail(`foreign data changed during seeding:\nbefore=${JSON.stringify(before)}\nafter= ${JSON.stringify(after)}`);
    }
    // ---- Ledger -------------------------------------------------------------
    const details = {
        world: REGION_WORLD_NAME,
        artifactHash: artifact.hash,
        regions: artifact.counts.regions,
        edgePairs: artifact.counts.edgePairs,
        spawns: 10,
        spawnTiles: 60,
        commonRadiusWu: layout.commonRadiusWu,
    };
    await db.dataMigration.upsert({
        where: { name: REGION_LEDGER },
        create: { name: REGION_LEDGER, details },
        update: { details, appliedAt: new Date() },
    });
    log(`seeded ${REGION_WORLD_NAME}: ${artifact.counts.regions} regions, ${artifact.counts.edgePairs} edges, ` +
        `10 spawns (60 starting regions), hash=${artifact.hash}`);
    return {
        skipped: false,
        worldId: world.id,
        regions: tCount,
        edges: eCount,
        spawns: sCount,
        spawnTiles: stCount,
        hash: artifact.hash,
    };
}
// CLI entry: only when executed directly (never on import from tests).
const isDirectRun = process.argv[1] ? import.meta.url === pathToFileURL(process.argv[1]).href : false;
if (isDirectRun) {
    const db = new PrismaClient();
    try {
        const summary = await seedRegionWorld(db, { verbose: true });
        console.log(summary.skipped ? "[seed-region-world] already seeded — verified OK" : "[seed-region-world] done");
    }
    finally {
        await db.$disconnect();
    }
}
//# sourceMappingURL=seed-region-world.js.map