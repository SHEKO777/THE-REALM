// Phase 23 castle seeding: exactly five protected trade castles.
//
//   node apps/server/dist/scripts/seed-castles.js
//
// SAFETY CONTRACT
//  - Additive: INSERTs the five castle rows only. Never touches players,
//    tiles, landmarks, bosses, or anything else.
//  - Idempotent: ledger-guarded, and refuses to create a sixth castle — if
//    five already exist the run is a no-op; any other count fails loudly
//    instead of "repairing" live data.
//  - Castle tiles are expected to be unowned wilderness; a held tile aborts
//    the seed for that castle rather than evicting its ruler.
import { PrismaClient } from "@prisma/client";
import { TRADE_CASTLE_COUNT, generateTradeCastles } from "../game/world/castles.js";
const prisma = new PrismaClient();
const STAGE = "phase23-trade-castles";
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
    const existing = await prisma.tradeCastle.count({ where: { worldId: world.id } });
    if (existing === TRADE_CASTLE_COUNT) {
        console.log("five trade castles already stand");
    }
    else if (existing > 0) {
        console.error(`REFUSED: found ${existing} castles, expected 0 or ${TRADE_CASTLE_COUNT}. Repair manually.`);
        process.exit(2);
    }
    else {
        const seeds = generateTradeCastles(world.seed, world.size);
        if (seeds.length !== TRADE_CASTLE_COUNT) {
            console.error(`REFUSED: generation produced ${seeds.length} castles, not ${TRADE_CASTLE_COUNT}.`);
            process.exit(2);
        }
        for (const s of seeds) {
            const tile = await prisma.tile.findUnique({
                where: { worldId_x_y: { worldId: world.id, x: s.x, y: s.y } },
                select: { ownerPlayerId: true },
            });
            if (!tile || tile.ownerPlayerId) {
                console.error(`REFUSED: castle tile (${s.x},${s.y}) is held or missing.`);
                process.exit(2);
            }
            await prisma.tradeCastle.create({ data: { worldId: world.id, x: s.x, y: s.y, name: s.name } });
            console.log(`castle: ${s.name} at (${s.x},${s.y})`);
        }
        await mark(`${STAGE}:seed`, { created: seeds.length });
    }
    const final = await prisma.tradeCastle.count({ where: { worldId: world.id } });
    if (final !== TRADE_CASTLE_COUNT) {
        console.error(`VERIFICATION FAILED: ${final} castles`);
        process.exit(1);
    }
    console.log("SEED_CASTLES_OK");
}
main()
    .catch((e) => {
    console.error("SEED CASTLES FAILED", e);
    process.exit(1);
})
    .finally(() => prisma.$disconnect());
//# sourceMappingURL=seed-castles.js.map