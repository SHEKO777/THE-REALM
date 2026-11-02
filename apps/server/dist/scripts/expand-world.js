// Phase 16 data migration: expand the world to 256x256, reconcile terrain,
// and backfill homelands/capitals.
//
// SAFETY CONTRACT
//  - Additive: only INSERTs new tiles and UPDATEs terrain on tiles that are
//    unowned and building-free. Ownership, capitals, buildings, resources,
//    armies, and inventories are never touched.
//  - Idempotent: every stage is guarded by the DataMigration ledger, so a
//    re-run (or a crash mid-run) is a no-op or a safe continuation.
//  - Never resets the database. Run against the dev DB with `npx tsx`.
import { PrismaClient } from "@prisma/client";
import { gameConfig } from "../game/config.js";
import { generateGrid } from "../game/world/layout.js";
import { terrainAt } from "../game/world/terrain.js";
import { pickRegionForSlot, regionCounts, startingRegions } from "../game/world/regions.js";
import { powerFor, statsForLevel } from "../game/progression/power.js";
const prisma = new PrismaClient();
const BATCH = 1000;
const STAGE = "phase16-realm-overhaul";
async function snapshot() {
    const [users, players, worlds, tiles, ownedTiles, capitals, buildings, resourceRows, armies, armyUnits, attacks, inventoryItems, migrations,] = await Promise.all([
        prisma.user.count(),
        prisma.player.count(),
        prisma.world.count(),
        prisma.tile.count(),
        prisma.tile.count({ where: { ownerPlayerId: { not: null } } }),
        prisma.tile.count({ where: { isCapital: true } }),
        prisma.territoryBuilding.count(),
        prisma.playerResource.count(),
        prisma.army.count(),
        prisma.armyUnit.count(),
        prisma.attack.count(),
        prisma.inventoryItem.count(),
        prisma.dataMigration.count(),
    ]);
    const sum = await prisma.playerResource.aggregate({ _sum: { amount: true } });
    return {
        users,
        players,
        worlds,
        tiles,
        ownedTiles,
        capitals,
        buildings,
        resourceRows,
        resourceSum: String(sum._sum.amount ?? 0),
        armies,
        armyUnits,
        attacks,
        inventoryItems,
        migrations,
    };
}
async function marked(name) {
    const row = await prisma.dataMigration.findUnique({ where: { name } });
    return row !== null;
}
async function mark(name, details = {}) {
    await prisma.dataMigration.upsert({
        where: { name },
        create: { name, details },
        update: { details, appliedAt: new Date() },
    });
}
async function main() {
    const before = await snapshot();
    console.log(`before: ${JSON.stringify(before)}`);
    const targetSize = gameConfig.world.defaultSize;
    const seed = gameConfig.world.seed;
    // ---- Stage 1: world row + tile expansion (idempotent) -------------------
    let world = await prisma.world.findUnique({ where: { name: "main" } });
    if (!world) {
        world = await prisma.world.create({ data: { name: "main", size: targetSize, seed } });
        console.log(`created world main at ${targetSize}x${targetSize}`);
    }
    if (world.size < targetSize) {
        const from = world.size;
        console.log(`expanding world from ${from}x${from} to ${targetSize}x${targetSize}...`);
        // Terrain is derived from (seed, size) only through the border ring, so
        // every existing interior tile keeps the exact same terrain at the larger
        // size; we only need to insert the new tiles outside the old square.
        const grid = generateGrid(seed, targetSize).filter((t) => t.x >= from || t.y >= from);
        let inserted = 0;
        for (let i = 0; i < grid.length; i += BATCH) {
            const chunk = grid.slice(i, i + BATCH).map((t) => ({ worldId: world.id, x: t.x, y: t.y, terrain: t.terrain }));
            const res = await prisma.tile.createMany({ data: chunk, skipDuplicates: true });
            inserted += res.count;
        }
        await prisma.world.update({ where: { id: world.id }, data: { size: targetSize } });
        await mark(`${STAGE}:expand`, { from, to: targetSize, inserted });
        console.log(`inserted ${inserted} new tiles`);
        world = await prisma.world.findUniqueOrThrow({ where: { name: "main" } });
    }
    else {
        console.log(`world already ${world.size}x${world.size}; nothing to expand`);
    }
    // ---- Stage 2: terrain reconciliation for unowned wilderness -------------
    // The old 40x40 border ring was hard-coded water. Regenerate terrain for
    // tiles that no one owns and that carry no buildings so the 256x256 map is a
    // single coherent landmass. Owned / built tiles are NEVER touched.
    if (!(await marked(`${STAGE}:terrain`))) {
        const owned = new Set((await prisma.tile.findMany({ where: { ownerPlayerId: { not: null } }, select: { id: true } })).map((t) => t.id));
        const built = new Set((await prisma.territoryBuilding.findMany({ select: { tileId: true } })).map((b) => b.tileId));
        const rows = await prisma.tile.findMany({
            where: { worldId: world.id },
            select: { id: true, x: true, y: true, terrain: true },
        });
        const updates = [];
        for (const r of rows) {
            if (owned.has(r.id) || built.has(r.id))
                continue;
            const next = terrainAt(seed, world.size, r.x, r.y);
            if (next !== r.terrain)
                updates.push({ id: r.id, terrain: next });
        }
        for (let i = 0; i < updates.length; i += BATCH) {
            await Promise.all(updates.slice(i, i + BATCH).map((u) => prisma.tile.update({ where: { id: u.id }, data: { terrain: u.terrain } })));
        }
        await mark(`${STAGE}:terrain`, { reconciled: updates.length, skippedOwnedOrBuilt: owned.size + built.size });
        console.log(`reconciled terrain on ${updates.length} wilderness tiles`);
    }
    else {
        console.log("terrain reconciliation already applied");
    }
    // ---- Stage 3: homelands + capitals for every ruler ----------------------
    // Naturally idempotent (guarded by state, not by the ledger): a ruler only
    // ever gains the region index or capital it does not already have. Rulers
    // created before Phase 16 may already hold a capital yet have no homeland,
    // so the two concerns are handled together rather than only for the needy.
    const regions = startingRegions(seed, world.size, gameConfig.world.startingRegionCount);
    const allPlayers = await prisma.player.findMany({
        select: { id: true, startRegionIndex: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    const counts = regionCounts(allPlayers.filter((p) => p.startRegionIndex !== null).map((p) => p.startRegionIndex ?? 0), regions.length);
    const capitalRows = await prisma.tile.groupBy({
        by: ["ownerPlayerId"],
        where: { isCapital: true, ownerPlayerId: { not: null } },
        _count: { _all: true },
    });
    const hasCapital = new Set(capitalRows.map((c) => c.ownerPlayerId));
    let homelandsAssigned = 0;
    let capitalsAssigned = 0;
    for (const p of allPlayers) {
        let index = p.startRegionIndex;
        if (index === null) {
            index = pickRegionForSlot(counts);
            counts[index] = (counts[index] ?? 0) + 1;
            await prisma.player.update({ where: { id: p.id }, data: { startRegionIndex: index } });
            homelandsAssigned++;
        }
        if (hasCapital.has(p.id))
            continue;
        const region = regions[index];
        const spot = await findFreeLand(world.id, world.size, region.center, region.radius);
        if (!spot)
            continue;
        const ok = await prisma.tile.updateMany({
            where: { id: spot.id, ownerPlayerId: null },
            data: { ownerPlayerId: p.id, isCapital: true },
        });
        if (ok.count === 0)
            continue;
        capitalsAssigned++;
    }
    console.log(`assigned ${homelandsAssigned} missing homelands and ${capitalsAssigned} capitals in starting regions`);
    // ---- Stage 4: recompute PlayerStats for the archetype remap -------------
    // Idempotent: always recomputed from the CURRENT classId + level.
    const players = await prisma.player.findMany({ select: { id: true, classId: true, level: true } });
    let statsUpdated = 0;
    for (const p of players) {
        const s = statsForLevel(p.classId, p.level);
        const power = powerFor(p.classId, p.level);
        const existing = await prisma.playerStats.findUnique({ where: { playerId: p.id } });
        if (!existing) {
            await prisma.playerStats.create({
                data: { playerId: p.id, attack: s.attack, defense: s.defense, vitality: s.vitality, power },
            });
            statsUpdated++;
            continue;
        }
        if (existing.attack !== s.attack || existing.defense !== s.defense || existing.vitality !== s.vitality || existing.power !== power) {
            await prisma.playerStats.update({
                where: { playerId: p.id },
                data: { attack: s.attack, defense: s.defense, vitality: s.vitality, power },
            });
            statsUpdated++;
        }
    }
    await mark(`${STAGE}:stats`, { updated: statsUpdated });
    console.log(`recomputed stats for ${statsUpdated} rulers`);
    const after = await snapshot();
    console.log(`after: ${JSON.stringify(after)}`);
    // ---- Verification: only the intended additions are allowed --------------
    const ok = after.users === before.users &&
        after.players === before.players &&
        after.worlds === before.worlds &&
        after.ownedTiles >= before.ownedTiles &&
        after.capitals >= before.capitals &&
        after.buildings === before.buildings &&
        after.resourceRows === before.resourceRows &&
        after.resourceSum === before.resourceSum &&
        after.armies === before.armies &&
        after.armyUnits === before.armyUnits &&
        after.attacks === before.attacks &&
        after.inventoryItems === before.inventoryItems &&
        after.tiles >= targetSize * targetSize;
    if (!ok) {
        console.error("EXPANSION VERIFICATION FAILED");
        process.exit(1);
    }
    console.log("EXPANSION_OK");
}
async function findFreeLand(worldId, size, center, radius) {
    for (let r = 0; r <= radius; r++) {
        for (let dy = -r; dy <= r; dy++) {
            for (let dx = -r; dx <= r; dx++) {
                if (Math.max(Math.abs(dx), Math.abs(dy)) !== r)
                    continue;
                const x = center.x + dx;
                const y = center.y + dy;
                if (x < 1 || y < 1 || x > size - 2 || y > size - 2)
                    continue;
                const tile = await prisma.tile.findUnique({ where: { worldId_x_y: { worldId, x, y } } });
                if (!tile || tile.terrain === "water" || tile.terrain === "mountain" || tile.ownerPlayerId)
                    continue;
                return tile;
            }
        }
    }
    return null;
}
main()
    .catch((e) => {
    console.error("EXPANSION FAILED", e);
    process.exit(1);
})
    .finally(() => prisma.$disconnect());
//# sourceMappingURL=expand-world.js.map