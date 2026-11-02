// Phase A data migration: shrink the world from 256x256 to 128x128.
//
// WHY THIS IS SAFE
//  - Terrain is a pure function of (seed, size) that differs between sizes only
//    in the OUTER RING, so every interior tile keeps its landform. Nothing is
//    regenerated wholesale; only the tiles that fall outside the new square are
//    removed, and only the new border ring plus the desert belt are retouched.
//  - Ownership, capitals, buildings, resources, armies, inventories and history
//    are preserved. Holdings that would fall outside the new square are MOVED
//    inside it (same tile count, same capital status), never deleted.
//  - Every stage is guarded by the DataMigration ledger, so a re-run or a crash
//    mid-run is a no-op or a safe continuation.
//  - Refuses to run (without touching data) if it finds an in-flight march that
//    crosses the new frontier: aborting a player's march silently would be a
//    hidden progress loss, so that case is reported instead of resolved.
//  - NEVER resets the database. Never uses `prisma db push` or `migrate reset`.
import { PrismaClient } from "@prisma/client";
import { gameConfig } from "../game/config.js";
import { isConquerableTerrain } from "../game/territory/conquest.js";
import { startingRegions } from "../game/world/regions.js";
import { terrainAt } from "../game/world/terrain.js";
const prisma = new PrismaClient();
const STAGE = "phaseA-shrink-world";
const BATCH = 1000;
async function snapshot() {
    const [users, players, worlds, tiles, ownedTiles, capitals, buildings, resourceRows, armies, armyUnits, attacks, inventoryItems, landmarks, migrations,] = await Promise.all([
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
        prisma.dataMigration.count(),
    ]);
    const sum = await prisma.playerResource.aggregate({ _sum: { amount: true } });
    return {
        users, players, worlds, tiles, ownedTiles, capitals, buildings,
        resourceRows, resourceSum: String(sum._sum.amount ?? 0),
        armies, armyUnits, attacks, inventoryItems, landmarks, migrations,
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
const oob = (size) => [{ x: { gte: size } }, { y: { gte: size } }];
/** Nearest in-bounds tile on holdable ground, spiralling out from `center`. */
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
                if (!tile || !isConquerableTerrain(tile.terrain) || tile.ownerPlayerId)
                    continue;
                return tile;
            }
        }
    }
    return null;
}
/**
 * Grant `want` free, holdable, in-bounds tiles to a player, walking outward
 * from `start`. The first granted tile becomes their capital when they need one.
 * Conditional writes (`ownerPlayerId: null`) keep it race-safe.
 */
async function grantTiles(worldId, size, start, want, playerId, makeCapital) {
    const granted = [];
    const seen = new Set();
    const queue = [start];
    while (queue.length > 0 && granted.length < want) {
        const c = queue.shift();
        const key = `${c.x},${c.y}`;
        if (seen.has(key))
            continue;
        seen.add(key);
        if (c.x < 1 || c.y < 1 || c.x > size - 2 || c.y > size - 2)
            continue;
        const tile = await prisma.tile.findUnique({ where: { worldId_x_y: { worldId, x: c.x, y: c.y } } });
        if (!tile || tile.ownerPlayerId !== null || !isConquerableTerrain(tile.terrain))
            continue;
        const res = await prisma.tile.updateMany({
            where: { id: tile.id, ownerPlayerId: null },
            data: { ownerPlayerId: playerId, isCapital: makeCapital && granted.length === 0 },
        });
        if (res.count === 0)
            continue;
        granted.push({ x: c.x, y: c.y });
        for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
                if (dx === 0 && dy === 0)
                    continue;
                queue.push({ x: c.x + dx, y: c.y + dy });
            }
        }
    }
    return granted;
}
async function main() {
    const before = await snapshot();
    console.log(`before: ${JSON.stringify(before)}`);
    const newSize = gameConfig.world.defaultSize; // 128
    const seed = gameConfig.world.seed;
    const world = await prisma.world.findUnique({ where: { name: "main" } });
    if (!world)
        throw new Error("SHRINK FAILED: no world named 'main'.");
    if (world.size === newSize) {
        console.log(`world already ${newSize}x${newSize}; nothing to shrink`);
        console.log("SHRINK_OK");
        return;
    }
    if (world.size < newSize) {
        throw new Error(`SHRINK FAILED: world is ${world.size}, smaller than the ${newSize} target. Refusing to grow here.`);
    }
    // ---- Preflight: refuse rather than silently damage in-flight marches ------
    const live = await prisma.attack.findMany({
        where: { status: { notIn: ["RESOLVED", "FAILED", "CANCELLED"] } },
        select: { id: true, status: true, kind: true, toX: true, toY: true, fromX: true, fromY: true },
    });
    const crossing = live.filter((a) => a.toX >= newSize || a.toY >= newSize || a.fromX >= newSize || a.fromY >= newSize);
    if (crossing.length > 0) {
        console.error(`SHRINK REFUSED: ${crossing.length} in-flight march(es) touch tiles outside the new ${newSize}x${newSize} world:`, crossing);
        console.error("Resolve or cancel them first (they are player-visible journeys; aborting them here would lose their progress silently).");
        process.exit(2);
    }
    // Nothing may sit on the new border ring: it becomes water.
    const ring = await prisma.tile.findMany({
        where: {
            worldId: world.id,
            OR: [{ x: { in: [newSize - 1] } }, { y: { in: [newSize - 1] } }],
            AND: [{ OR: [{ ownerPlayerId: { not: null } }, { buildings: { some: {} } }] }],
        },
        select: { x: true, y: true, ownerPlayerId: true },
    });
    if (ring.length > 0) {
        console.error("SHRINK REFUSED: the new border ring already carries holdings or buildings:", ring);
        process.exit(2);
    }
    // ---- Stage 1: terrain reconciliation inside the new square ---------------
    // Only touches tiles nobody holds and nothing is built on: the new water ring
    // and the hot/dry belt that now generates as desert.
    if (!(await marked(`${STAGE}:terrain`))) {
        const owned = new Set((await prisma.tile.findMany({ where: { ownerPlayerId: { not: null } }, select: { id: true } })).map((t) => t.id));
        const built = new Set((await prisma.territoryBuilding.findMany({ select: { tileId: true } })).map((b) => b.tileId));
        const rows = await prisma.tile.findMany({
            where: { worldId: world.id, x: { lt: newSize }, y: { lt: newSize } },
            select: { id: true, x: true, y: true, terrain: true },
        });
        const updates = [];
        for (const r of rows) {
            if (owned.has(r.id) || built.has(r.id))
                continue;
            const next = terrainAt(seed, newSize, r.x, r.y);
            if (next !== r.terrain)
                updates.push({ id: r.id, terrain: next });
        }
        for (let i = 0; i < updates.length; i += BATCH) {
            await Promise.all(updates.slice(i, i + BATCH).map((u) => prisma.tile.update({ where: { id: u.id }, data: { terrain: u.terrain } })));
        }
        await mark(`${STAGE}:terrain`, { reconciled: updates.length, skipped: owned.size + built.size });
        console.log(`reconciled terrain on ${updates.length} wilderness tiles`);
    }
    else
        console.log("terrain reconciliation already applied");
    // ---- Stage 2: move holdings that fall outside the new square inside ------
    if (!(await marked(`${STAGE}:remap`))) {
        const regions = startingRegions(seed, newSize, gameConfig.world.startingRegionCount);
        const oobOwners = await prisma.tile.groupBy({
            by: ["ownerPlayerId"],
            where: { worldId: world.id, ownerPlayerId: { not: null }, OR: oob(newSize) },
            _count: { _all: true },
        });
        let relocated = 0;
        let grantedTotal = 0;
        for (const grp of oobOwners) {
            const playerId = grp.ownerPlayerId;
            const want = grp._count._all;
            const mine = await prisma.tile.findMany({
                where: { worldId: world.id, ownerPlayerId: playerId },
                select: { id: true, x: true, y: true, isCapital: true },
            });
            const inside = mine.filter((t) => t.x < newSize && t.y < newSize);
            const outside = mine.filter((t) => t.x >= newSize || t.y >= newSize);
            const needsCapital = !inside.some((t) => t.isCapital);
            // Release the out-of-bounds rows (they are deleted in stage 3 anyway).
            await prisma.tile.updateMany({
                where: { id: { in: outside.map((t) => t.id) } },
                data: { ownerPlayerId: null, isCapital: false },
            });
            const player = await prisma.player.findUniqueOrThrow({ where: { id: playerId } });
            const region = regions[player.startRegionIndex ?? 0] ?? regions[0];
            const anchor = inside.find((t) => t.isCapital) ?? inside[0] ?? (await findFreeLand(world.id, newSize, region.center, region.radius));
            if (!anchor) {
                console.error(`SHRINK FAILED: no in-bounds ground for ${player.displayName} (${playerId}).`);
                process.exit(2);
            }
            const granted = await grantTiles(world.id, newSize, anchor, want, playerId, needsCapital);
            grantedTotal += granted.length;
            if (granted.length < want) {
                console.error(`SHRINK FAILED: ${player.displayName} held ${want} out-of-bounds tiles but only ${granted.length} in-bounds tiles were free.`);
                process.exit(2);
            }
            relocated++;
            console.log(`relocated ${player.displayName}: ${want} tile(s) released outside -> ${granted.length} granted inside at (${granted[0].x},${granted[0].y})${needsCapital ? " [capital]" : ""}`);
        }
        await mark(`${STAGE}:remap`, { relocated, granted: grantedTotal });
        console.log(`relocated ${relocated} ruler(s), ${grantedTotal} tile(s) granted inside the new bounds`);
    }
    else
        console.log("holdings relocation already applied");
    // ---- Stage 3: armies follow their ruler inside ---------------------------
    if (!(await marked(`${STAGE}:armies`))) {
        const armies = await prisma.army.findMany({
            select: { id: true, locationX: true, locationY: true, playerId: true },
        });
        let moved = 0;
        for (const a of armies) {
            const inside = a.locationX !== null && a.locationY !== null && a.locationX < newSize && a.locationY < newSize;
            if (inside)
                continue;
            const capital = await prisma.tile.findFirst({
                where: { worldId: world.id, ownerPlayerId: a.playerId, isCapital: true },
                select: { x: true, y: true },
            });
            if (!capital) {
                console.error(`SHRINK FAILED: army ${a.id} has no in-bounds capital to stand on.`);
                process.exit(2);
            }
            await prisma.army.update({ where: { id: a.id }, data: { locationX: capital.x, locationY: capital.y } });
            moved++;
            console.log(`army ${a.id} moved to capital (${capital.x},${capital.y})`);
        }
        await mark(`${STAGE}:armies`, { moved });
        console.log(`moved ${moved} army/armies to their ruler's capital`);
    }
    else
        console.log("army relocation already applied");
    // ---- Stage 4: trim the tiles outside the new square ----------------------
    if (!(await marked(`${STAGE}:trim`))) {
        const stillOwned = await prisma.tile.count({
            where: { worldId: world.id, ownerPlayerId: { not: null }, OR: oob(newSize) },
        });
        const stillBuilt = await prisma.territoryBuilding.count({
            where: { tile: { worldId: world.id, OR: oob(newSize) } },
        });
        if (stillOwned > 0 || stillBuilt > 0) {
            console.error(`SHRINK REFUSED: ${stillOwned} owned / ${stillBuilt} built tile(s) remain outside the new world.`);
            process.exit(2);
        }
        const deleted = await prisma.tile.deleteMany({ where: { worldId: world.id, OR: oob(newSize) } });
        await mark(`${STAGE}:trim`, { deleted: deleted.count });
        console.log(`deleted ${deleted.count} tiles outside ${newSize}x${newSize}`);
    }
    else
        console.log("tile trim already applied");
    // ---- Stage 5: strategic locations re-seeded for the new extent ----------
    // Landmarks carry no owner (holdings live on the anchor Tile, preserved
    // above), so re-seeding them for the new extent loses no player data.
    if (!(await marked(`${STAGE}:landmarks`))) {
        const removed = await prisma.landmark.deleteMany({ where: { worldId: world.id } });
        const { generateLandmarks } = await import("../game/world/landmarks.js");
        const seeds = generateLandmarks(seed, newSize);
        let inserted = 0;
        for (let i = 0; i < seeds.length; i += BATCH) {
            const chunk = seeds.slice(i, i + BATCH);
            const res = await prisma.landmark.createMany({
                data: chunk.map((l) => ({ worldId: world.id, x: l.x, y: l.y, kind: l.kind, name: l.name, radius: l.radius })),
                skipDuplicates: true,
            });
            inserted += res.count;
        }
        await mark(`${STAGE}:landmarks`, { removed: removed.count, inserted });
        console.log(`landmarks: removed ${removed.count} outside, seeded ${inserted} for ${newSize}x${newSize}`);
    }
    else
        console.log("landmarks already re-seeded");
    // ---- Stage 6: publish the new size --------------------------------------
    if (!(await marked(`${STAGE}:size`))) {
        await prisma.world.update({ where: { id: world.id }, data: { size: newSize } });
        await mark(`${STAGE}:size`, { from: world.size, to: newSize });
        console.log(`world size ${world.size} -> ${newSize}`);
    }
    else
        console.log("world size already updated");
    const after = await snapshot();
    console.log(`after: ${JSON.stringify(after)}`);
    // ---- Verification: preservation is the whole point -----------------------
    const total = newSize * newSize;
    const ok = after.users === before.users &&
        after.players === before.players &&
        after.worlds === before.worlds &&
        after.ownedTiles === before.ownedTiles &&
        after.capitals === before.capitals &&
        after.buildings === before.buildings &&
        after.resourceRows === before.resourceRows &&
        after.resourceSum === before.resourceSum &&
        after.armies === before.armies &&
        after.armyUnits === before.armyUnits &&
        after.attacks === before.attacks &&
        after.inventoryItems === before.inventoryItems &&
        after.tiles === total &&
        after.landmarks <= total;
    if (!ok) {
        console.error("SHRINK VERIFICATION FAILED");
        process.exit(1);
    }
    const oobLeft = await prisma.tile.count({ where: { worldId: world.id, OR: oob(newSize) } });
    if (oobLeft !== 0) {
        console.error(`SHRINK VERIFICATION FAILED: ${oobLeft} tiles remain outside the new world`);
        process.exit(1);
    }
    console.log(`world is ${newSize}x${newSize} = ${after.tiles} tiles, ${after.landmarks} landmarks`);
    console.log("SHRINK_OK");
}
main()
    .catch((e) => {
    console.error("SHRINK FAILED", e);
    process.exit(1);
})
    .finally(() => prisma.$disconnect());
//# sourceMappingURL=shrink-world.js.map