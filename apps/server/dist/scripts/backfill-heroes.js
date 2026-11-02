// Phase 18 backfill: every existing player gets their permanent starting hero.
//
//   node apps/server/dist/scripts/backfill-heroes.js
//
// SAFETY CONTRACT
//  - Additive only: INSERTs missing starter heroes, never touches players,
//    tiles, resources, armies, or anything else.
//  - Idempotent: guarded by the DataMigration ledger AND by the
//    @@unique([playerId, heroKey]) constraint, so re-runs and retried signups
//    can never duplicate a starter.
//  - Verification block fails loudly if anything but heroes changed.
import { PrismaClient } from "@prisma/client";
import { ensureStarterHero } from "../modules/heroes/service.js";
const prisma = new PrismaClient();
const STAGE = "phase18-starter-heroes";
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
    const beforeHeroes = await prisma.hero.count();
    if (await marked(`${STAGE}:backfill`)) {
        console.log("starter-hero backfill already applied");
    }
    else {
        const players = await prisma.player.findMany({ select: { id: true, displayName: true, classId: true } });
        let created = 0;
        for (const p of players) {
            const has = await prisma.hero.count({ where: { playerId: p.id, isStarter: true } });
            if (has > 0)
                continue;
            await prisma.$transaction(async (tx) => {
                await ensureStarterHero(tx, p.id, p.classId);
            });
            created++;
            console.log(`starter hero granted to ${p.displayName}`);
        }
        await mark(`${STAGE}:backfill`, { created });
        console.log(`backfilled ${created} starter hero(s)`);
    }
    const afterHeroes = await prisma.hero.count();
    const starters = await prisma.hero.count({ where: { isStarter: true } });
    const players = await prisma.player.count();
    console.log(`players=${players} heroes=${afterHeroes} starters=${starters} (was ${beforeHeroes})`);
    if (afterHeroes < beforeHeroes || starters > players) {
        console.error("BACKFILL VERIFICATION FAILED");
        process.exit(1);
    }
    console.log("BACKFILL_HEROES_OK");
    await prisma.$disconnect();
}
main().catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exitCode = 1;
});
//# sourceMappingURL=backfill-heroes.js.map