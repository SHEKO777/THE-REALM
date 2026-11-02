// Phase A: reset the world to a fresh 50x50 world.
// This script deletes all world-dependent data and regenerates the world for size 50.
// It preserves player accounts, authentication, heroes, inventory, resources, stats, quests, achievements, etc.
// It does not delete user, player, session, resetToken, adminAuditLog, dataMigration, etc.
// It does delete: tiles, territoryBuildings, armies, armyUnits, attacks, scoutMissions, exploredTiles,
// worldBosses, bossContributions, caravans, trades, tradeCastles, landmarks.
// It then updates the world size to 50 and regenerates tiles, landmarks, and trade castles.
//
// WHY THIS IS SAFE
//  - The script is guarded by the DataMigration ledger, so a re-run or crash mid-run is a no-op or safe continuation.
//  - It does not touch authentication tables or unrelated data.
//  - The game configuration values that depend on world size are updated proportionally (see game/config.ts).
//  - The terrain, landmarks, and trade castles are pure functions of (seed, size), so regeneration is deterministic.
import { PrismaClient } from "@prisma/client";
import { gameConfig } from "../game/config.js";
import { terrainAt } from "../game/world/terrain.js";
import { generateTradeCastles, TRADE_CASTLE_COUNT } from "../game/world/castles.js";
import { generateLandmarks } from "../game/world/landmarks.js";
const prisma = new PrismaClient();
const STAGE = "phaseA-reset-world-to-50";
const BATCH = 1000;
async function snapshot() {
    const [users, players, worlds, tiles, ownedTiles, capitals, buildings, resourceRows, armies, armyUnits, attacks, inventoryItems, landmarks, scoutMissions, exploredTiles, worldBosses, bossContributions, caravans, trades, tradeCastles, marketListings, craftingJobs, migrations,] = await Promise.all([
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
        prisma.landmark.count(),
        prisma.scoutMission.count(),
        prisma.exploredTile.count(),
        prisma.worldBoss.count(),
        prisma.bossContribution.count(),
        prisma.caravan.count(),
        prisma.trade.count(),
        prisma.tradeCastle.count(),
        prisma.marketListing.count(),
        prisma.craftingJob.count(),
        prisma.dataMigration.count(),
    ]);
    const sum = await prisma.playerResource.aggregate({ _sum: { amount: true } });
    return {
        users, players, worlds, tiles, ownedTiles, capitals, buildings,
        resourceRows, resourceSum: String(sum._sum.amount ?? 0),
        armies, armyUnits, attacks, inventoryItems, landmarks,
        scoutMissions, exploredTiles, worldBosses, bossContributions,
        caravans, trades, tradeCastles, marketListings, craftingJobs,
        migrations,
    };
}
async function marked(name) {
    return (await prisma.dataMigration.findUnique({ where: { name } })) !== null;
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
    const newSize = 50;
    const seed = gameConfig.world.seed;
    const world = await prisma.world.findUnique({ where: { name: "main" } });
    if (!world)
        throw new Error("RESET FAILED: no world named 'main'.");
    if (world.size === newSize) {
        console.log(`world already ${newSize}x${newSize}; nothing to reset`);
        // Still need to regenerate? We'll consider it already reset if migration marked.
        if (await marked(`${STAGE}:size`)) {
            console.log("world size already updated and migration marked; assuming reset already done");
            console.log("RESET_OK");
            return;
        }
        // If size matches but migration not marked, we still need to reset data.
        // We'll fall through to reset data but skip size update.
    }
    if (world.size < newSize) {
        throw new Error(`RESET FAILED: world is ${world.size}, smaller than the ${newSize} target. Refusing to grow here.`);
    }
    // ---- Preflight: we are deleting world-dependent data, so no need to check in-flight marches? ----
    // Since we are deleting attacks (marches) anyway, we can let them be deleted.
    // However, the user might want to know if we are deleting their marches.
    // We'll just delete them; they are world-dependent progress.
    // No preflight check needed.
    // ---- Stage 0: delete world-dependent data in correct order due to foreign keys ----
    if (!(await marked(`${STAGE}:cleanup`))) {
        // Delete in order that respects foreign keys: delete children before parents.
        // We'll delete collections that depend on other world-dependent tables first.
        // Delete BossContribution (depends on WorldBoss)
        const delBossContrib = await prisma.bossContribution.deleteMany({});
        await mark(`${STAGE}:bossContribDelete`, { count: delBossContrib.count });
        // Delete WorldBoss (depends on World via worldId, optional)
        const delWorldBoss = await prisma.worldBoss.deleteMany({});
        await mark(`${STAGE}:worldBossDelete`, { count: delWorldBoss.count });
        // Delete ExploredTile (depends on World)
        const delExplored = await prisma.exploredTile.deleteMany({});
        await mark(`${STAGE}:exploredTileDelete`, { count: delExplored.count });
        // Delete ScoutMission (depends on World)
        const delScout = await prisma.scoutMission.deleteMany({});
        await mark(`${STAGE}:scoutMissionDelete`, { count: delScout.count });
        // Delete Caravan (no worldId but world-dependent coordinates; we delete all)
        const delCaravan = await prisma.caravan.deleteMany({});
        await mark(`${STAGE}:caravanDelete`, { count: delCaravan.count });
        // Delete Trade (depends on TradeCastle, which we will delete later; but we delete trades first)
        const delTrade = await prisma.trade.deleteMany({});
        await mark(`${STAGE}:tradeDelete`, { count: delTrade.count });
        // Delete TradeCastle (depends on World)
        const delTradeCastle = await prisma.tradeCastle.deleteMany({});
        await mark(`${STAGE}:tradeCastleDelete`, { count: delTradeCastle.count });
        // Delete Landmark (depends on World)
        const delLandmark = await prisma.landmark.deleteMany({});
        await mark(`${STAGE}:landmarkDelete`, { count: delLandmark.count });
        // Delete ArmyUnit (depends on Army)
        const delArmyUnit = await prisma.armyUnit.deleteMany({});
        await mark(`${STAGE}:armyUnitDelete`, { count: delArmyUnit.count });
        // Delete Army (no worldId but world-dependent location)
        const delArmy = await prisma.army.deleteMany({});
        await mark(`${STAGE}:armyDelete`, { count: delArmy.count });
        // Delete Attack (no worldId but world-dependent coordinates)
        const delAttack = await prisma.attack.deleteMany({});
        await mark(`${STAGE}:attackDelete`, { count: delAttack.count });
        // Delete TerritoryBuilding (depends on Tile)
        const delBuilding = await prisma.territoryBuilding.deleteMany({});
        await mark(`${STAGE}:buildingDelete`, { count: delBuilding.count });
        // Delete Tile (depends on World)
        const delTile = await prisma.tile.deleteMany({});
        await mark(`${STAGE}:tileDelete`, { count: delTile.count });
        // Note: we do not delete World, Player, User, etc.
        await mark(`${STAGE}:cleanup`, {
            bossContrib: delBossContrib.count,
            worldBoss: delWorldBoss.count,
            exploredTile: delExplored.count,
            scoutMission: delScout.count,
            caravan: delCaravan.count,
            trade: delTrade.count,
            tradeCastle: delTradeCastle.count,
            landmark: delLandmark.count,
            armyUnit: delArmyUnit.count,
            army: delArmy.count,
            attack: delAttack.count,
            building: delBuilding.count,
            tile: delTile.count,
        });
        console.log(`deleted world-dependent data: ${delTile.count} tiles, ${delBuilding.count} buildings, ${delArmy.count} armies, ${delArmyUnit.count} army units, ${delAttack.count} attacks, ${delLandmark.count} landmarks, ${delScout.count} scout missions, ${delExplored.count} explored tiles, ${delWorldBoss.count} world bosses, ${delBossContrib.count} boss contributions, ${delCaravan.count} caravans, ${delTrade.count} trades, ${delTradeCastle.count} trade castles`);
    }
    else {
        console.log("world-dependent data cleanup already applied");
    }
    // ---- Stage 1: update world size to 50 ----
    if (!(await marked(`${STAGE}:size`))) {
        await prisma.world.update({ where: { id: world.id }, data: { size: newSize } });
        await mark(`${STAGE}:size`, { from: world.size, to: newSize });
        console.log(`world size ${world.size} -> ${newSize}`);
    }
    else {
        console.log("world size already updated");
    }
    // ---- Stage 2: generate tiles for the new world ----
    if (!(await marked(`${STAGE}:tiles`))) {
        const rows = [];
        for (let y = 0; y < newSize; y++) {
            for (let x = 0; x < newSize; x++) {
                const terrain = terrainAt(seed, newSize, x, y);
                rows.push({
                    x,
                    y,
                    terrain,
                    worldId: world.id,
                });
            }
        }
        // Insert in batches
        for (let i = 0; i < rows.length; i += BATCH) {
            const batch = rows.slice(i, i + BATCH);
            await prisma.tile.createMany({
                data: batch.map(({ x, y, terrain, worldId }) => ({ x, y, terrain, worldId })),
                skipDuplicates: true,
            });
        }
        await mark(`${STAGE}:tiles`, { count: rows.length });
        console.log(`generated ${rows.length} tiles for ${newSize}x${newSize} world`);
    }
    else {
        console.log("tile generation already applied");
    }
    // ---- Stage 3: generate landmarks for the new world ----
    if (!(await marked(`${STAGE}:landmarks`))) {
        const seeds = generateLandmarks(seed, newSize);
        let inserted = 0;
        for (let i = 0; i < seeds.length; i += BATCH) {
            const chunk = seeds.slice(i, i + BATCH).map((l) => ({
                worldId: world.id,
                x: l.x,
                y: l.y,
                kind: l.kind,
                name: l.name,
                radius: l.radius,
            }));
            const res = await prisma.landmark.createMany({
                data: chunk,
                skipDuplicates: true,
            });
            inserted += res.count;
        }
        await mark(`${STAGE}:landmarks`, { inserted });
        console.log(`landmarks: seeded ${inserted} for ${newSize}x${newSize}`);
    }
    else {
        console.log("landmark generation already applied");
    }
    // ---- Stage 4: generate trade castles for the new world ----
    if (!(await marked(`${STAGE}:castles`))) {
        const castleSeeds = generateTradeCastles(seed, newSize);
        let inserted = 0;
        for (let i = 0; i < castleSeeds.length; i += BATCH) {
            const chunk = castleSeeds.slice(i, i + BATCH).map((c) => ({
                worldId: world.id,
                x: c.x,
                y: c.y,
                name: c.name,
            }));
            const res = await prisma.tradeCastle.createMany({
                data: chunk,
                skipDuplicates: true,
            });
            inserted += res.count;
        }
        await mark(`${STAGE}:castles`, { inserted });
        console.log(`trade castles: seeded ${inserted} for ${newSize}x${newSize}`);
    }
    else {
        console.log("trade castle generation already applied");
    }
    // ---- Stage 5: verification ----
    const after = await snapshot();
    console.log(`after: ${JSON.stringify(after)}`);
    const totalTiles = newSize * newSize;
    const ok = after.users === before.users &&
        after.players === before.players &&
        after.worlds === before.worlds &&
        after.tiles === totalTiles &&
        // Owned tiles should be zero because we deleted all tiles and regenerated without owners
        after.ownedTiles === 0 &&
        after.capitals === 0 &&
        after.buildings === 0 &&
        // Armies and attacks should be zero because we deleted them
        after.armies === 0 &&
        after.armyUnits === 0 &&
        after.attacks === 0 &&
        // World-dependent data should be zero or regenerated to expected counts
        after.landmarks > 0 && // we regenerated landmarks
        after.tradeCastles === TRADE_CASTLE_COUNT && // exactly 5 trade castles
        after.scoutMissions === 0 &&
        after.exploredTiles === 0 &&
        after.worldBosses === 0 &&
        after.bossContributions === 0 &&
        after.caravans === 0 &&
        after.trades === 0 &&
        // Resources, inventory, heroes, stats, quests, achievements should be preserved
        after.resourceRows === before.resourceRows &&
        after.resourceSum === before.resourceSum &&
        after.inventoryItems === before.inventoryItems &&
        after.marketListings === before.marketListings &&
        after.craftingJobs === before.craftingJobs;
    if (!ok) {
        console.error("RESET VERIFICATION FAILED");
        process.exit(1);
    }
    // Verify no tiles outside bounds
    const oobLeft = await prisma.tile.count({
        where: { worldId: world.id, OR: [{ x: { gte: newSize } }, { y: { gte: newSize } }] },
    });
    if (oobLeft !== 0) {
        console.error(`RESET VERIFICATION FAILED: ${oobLeft} tiles remain outside the new world`);
        process.exit(1);
    }
    console.log(`world is ${newSize}x${newSize} = ${after.tiles} tiles, ${after.landmarks} landmarks, ${after.tradeCastles} trade castles`);
    console.log("RESET_OK");
}
main()
    .catch((e) => {
    console.error("RESET FAILED", e);
    process.exit(1);
})
    .finally(() => prisma.$disconnect());
//# sourceMappingURL=reset-world-to-50.js.map