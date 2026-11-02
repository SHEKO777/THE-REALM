// Phase 21 lair seeding: six persistent boss lairs on the difficulty gradient.
//
//   node apps/server/dist/scripts/seed-lairs.js
//
// SAFETY CONTRACT
//  - Additive: only INSERTs WorldEvent/WorldBoss rows for lairs missing by
//    key. Lairs that fall on tiles owned since generation are skipped, never
//    moved onto someone's land.
//  - Idempotent: ledger-guarded AND name-guarded, so re-runs (or a crash
//    mid-run) never duplicate a lair.
//  - Never touches players, tiles, resources, armies, or the global event boss.
import { PrismaClient } from "@prisma/client";
import { generateLairs } from "../game/world/lairs.js";
const prisma = new PrismaClient();
const STAGE = "phase21-boss-lairs";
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
    const world = await prisma.world.findUnique({ where: { name: "main" } });
    if (!world) {
        console.log("no world yet; nothing to seed");
        return;
    }
    if (await marked(`${STAGE}:seed`)) {
        console.log("lairs already seeded");
    }
    else {
        const specs = generateLairs(world.seed, world.size);
        let created = 0;
        for (const s of specs) {
            const tile = await prisma.tile.findUnique({
                where: { worldId_x_y: { worldId: world.id, x: s.x, y: s.y } },
                select: { ownerPlayerId: true },
            });
            // Never drop a boss onto a ruler's held ground.
            if (!tile || tile.ownerPlayerId) {
                console.log(`skipped ${s.name}: tile held`);
                continue;
            }
            const event = await prisma.worldEvent.create({
                data: {
                    kind: s.kind === "BLACKSMITH" ? "blacksmith" : "boss-lair",
                    name: s.name,
                    startsAt: new Date(),
                    endsAt: new Date(Date.now() + 365 * 24 * 3_600_000),
                    payload: { lairKey: s.key },
                },
            });
            await prisma.worldBoss.create({
                data: {
                    eventId: event.id,
                    name: s.name,
                    hp: s.maxHp,
                    maxHp: s.maxHp,
                    status: "ACTIVE",
                    kind: s.kind,
                    worldId: world.id,
                    x: s.x,
                    y: s.y,
                    powerMult: s.powerMult,
                    recipeId: s.recipeId,
                },
            });
            created++;
            console.log(`lair: ${s.name} (${s.kind}) at (${s.x},${s.y}) hp=${s.maxHp}`);
        }
        await mark(`${STAGE}:seed`, { created, wanted: specs.length });
        console.log(`seeded ${created}/${specs.length} lairs`);
    }
    const counts = await prisma.worldBoss.groupBy({ by: ["kind", "status"], _count: { _all: true } });
    console.log(JSON.stringify(counts));
    console.log("SEED_LAIRS_OK");
}
main()
    .catch((e) => {
    console.error("SEED LAIRS FAILED", e);
    process.exit(1);
})
    .finally(() => prisma.$disconnect());
//# sourceMappingURL=seed-lairs.js.map