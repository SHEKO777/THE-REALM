// Phase 17: strategic map backfill.
//
//   node apps/server/dist/scripts/seed-landmarks.js
//
// Two jobs, both safe to re-run:
//
//   1. ARMY PLACEMENT â€” every garrison with no location is placed on its
//      ruler's capital. Idempotent by construction (only NULL rows are touched).
//
//   2. NEUTRAL LANDMARKS â€” the deterministic scatter of fortresses,
//      strongholds, outposts and mine sites. Ledgered in `DataMigration` so it
//      runs exactly once per database; a second run prints "already applied".
//
// Ruler capitals are NOT seeded here. They are registered by
// `assignHomeland` inside the character-creation transaction, so a capital and
// its landmark can never disagree.
//
// SAFETY: this script never writes to Tile.ownerPlayerId, Player, PlayerResource
// or Attack. It only inserts Landmark rows and fills Army.locationX/Y. The
// invariant block below fails loudly if anything it must not touch moved.
import { PrismaClient } from "@prisma/client";
import { generateLandmarks, landmarkSpec } from "../game/world/landmarks.js";
const prisma = new PrismaClient();
const STAGE = "phase17-strategic-map";
async function snapshot() {
    const [users, players, tiles, ownedTiles, capitals, resourceRows, resourceSum, armies, armiesPlaced, attacks, landmarks, migrations,] = await Promise.all([
        prisma.user.count(),
        prisma.player.count(),
        prisma.tile.count(),
        prisma.tile.count({ where: { ownerPlayerId: { not: null } } }),
        prisma.tile.count({ where: { isCapital: true } }),
        prisma.playerResource.count(),
        prisma.playerResource.aggregate({ _sum: { amount: true } }).then((r) => String(r._sum.amount ?? 0)),
        prisma.army.count(),
        prisma.army.count({ where: { locationX: { not: null }, locationY: { not: null } } }),
        prisma.attack.count(),
        prisma.landmark.count(),
        prisma.dataMigration.count(),
    ]);
    return {
        users, players, tiles, ownedTiles, capitals, resourceRows, resourceSum,
        armies, armiesPlaced, attacks, landmarks, migrations,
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
    const world = await prisma.world.findUnique({ where: { name: "main" } });
    if (!world) {
        console.log("no world yet; nothing to place");
        await prisma.$disconnect();
        return;
    }
    // ---- Job 1: place garrisons that have nowhere to stand ------------------
    // Every ruler with a capital gets their army stood on it. Armies are created
    // lazily, so this only ever touches rows that already exist without a spot.
    const capitals = await prisma.tile.findMany({
        where: { worldId: world.id, isCapital: true, ownerPlayerId: { not: null } },
        select: { x: true, y: true, ownerPlayerId: true },
    });
    const capitalByPlayer = new Map(capitals.map((c) => [c.ownerPlayerId, { x: c.x, y: c.y }]));
    const homeless = await prisma.army.findMany({
        where: { OR: [{ locationX: null }, { locationY: null }] },
        select: { id: true, playerId: true },
    });
    let placed = 0;
    for (const army of homeless) {
        const cap = capitalByPlayer.get(army.playerId);
        if (!cap)
            continue; // ruler without a capital: left NULL, readers fall back
        await prisma.army.update({ where: { id: army.id }, data: { locationX: cap.x, locationY: cap.y } });
        placed++;
    }
    console.log(`placed ${placed} garrison(s) on their capital`);
    // ---- Job 1b: every ruler's seat is a strategic location ------------------
    // Rulers created before Phase 17 have a capital but no landmark. New rulers
    // get one inside `assignHomeland`; this picks up everyone else. Idempotent:
    // it only fills in a missing row, and the (worldId,x,y) unique is the backstop.
    let seats = 0;
    for (const cap of capitals) {
        if (!cap.ownerPlayerId)
            continue;
        const spec = landmarkSpec("CAPITAL");
        const holder = await prisma.player.findUnique({
            where: { id: cap.ownerPlayerId },
            select: { displayName: true },
        });
        const res = await prisma.landmark.upsert({
            where: { worldId_x_y: { worldId: world.id, x: cap.x, y: cap.y } },
            create: {
                worldId: world.id,
                x: cap.x,
                y: cap.y,
                kind: "CAPITAL",
                name: `${(holder?.displayName ?? "Ruler").charAt(0).toUpperCase()}${(holder?.displayName ?? "ruler").slice(1)} Keep`,
                radius: spec.radius,
            },
            // Never downgrade a seat that already exists to a different kind.
            update: {},
        });
        if (res)
            seats++;
    }
    console.log(`registered ${seats} ruler seat(s) as strategic locations`);
    // ---- Job 2: neutral strategic locations (ledgered, runs once) -----------
    const ledgerName = `${STAGE}:landmarks`;
    if (await marked(ledgerName)) {
        console.log("neutral landmarks already applied");
    }
    else {
        const existing = await prisma.landmark.findMany({
            where: { worldId: world.id },
            select: { x: true, y: true },
        });
        const taken = new Set(existing.map((l) => `${l.x},${l.y}`));
        const wanted = generateLandmarks(world.seed, world.size);
        let created = 0;
        for (const lm of wanted) {
            const key = `${lm.x},${lm.y}`;
            if (taken.has(key))
                continue;
            // Never seed a strategic site onto a tile someone already holds: it would
            // hand an existing ruler an unearned footprint.
            const tile = await prisma.tile.findUnique({
                where: { worldId_x_y: { worldId: world.id, x: lm.x, y: lm.y } },
                select: { ownerPlayerId: true },
            });
            if (!tile || tile.ownerPlayerId)
                continue;
            taken.add(key);
            await prisma.landmark.create({
                data: { worldId: world.id, x: lm.x, y: lm.y, kind: lm.kind, name: lm.name, radius: lm.radius },
            });
            created++;
        }
        await mark(ledgerName, { created, wanted: wanted.length, skipped: wanted.length - created });
        console.log(`seeded ${created} neutral strategic locations (${wanted.length - created} skipped)`);
    }
    const after = await snapshot();
    console.log(`after: ${JSON.stringify(after)}`);
    // Amendment 4: only the two intended things may have changed.
    const ok = after.users === before.users &&
        after.players === before.players &&
        after.tiles === before.tiles &&
        after.ownedTiles === before.ownedTiles &&
        after.capitals === before.capitals &&
        after.resourceRows === before.resourceRows &&
        after.resourceSum === before.resourceSum &&
        after.attacks === before.attacks &&
        after.armiesPlaced >= before.armiesPlaced &&
        after.landmarks >= before.landmarks;
    if (!ok) {
        console.error("INVARIANT FAILED: something outside landmarks/army placement changed");
        process.exitCode = 1;
    }
    else {
        console.log("SEED_LANDMARKS_OK");
    }
    await prisma.$disconnect();
}
main().catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exitCode = 1;
});
//# sourceMappingURL=seed-landmarks.js.map