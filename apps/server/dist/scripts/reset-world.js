// Phase B one-time world reset: clear ALL old player/world-gameplay data from the
// DEV database so a clean world can be seeded.
//
// SAFETY CONTRACT (review before running)
//  - Target is pinned: refuses to run unless DATABASE_URL's database name is
//    exactly `the_realm` (the dev DB; the test DB is `the_realm_test`).
//  - Requires the explicit flag `--confirm=the_realm` on the command line.
//  - Deletes only GAME DATA, in child-before-parent order. NEVER touches:
//    schema, migrations, source code, .env, the `world` row, the
//    `dataMigration` ledger (except one entry, below), or ADMIN users.
//  - `Tile` rows are KEPT (the 128x128 grid + terrain is already correct); only
//    ownership (`ownerPlayerId`) and capital flags are cleared.
//  - Removes the `phase17-strategic-map:landmarks` ledger entry ALONGSIDE all
//    Landmark rows, so the existing seed-landmarks script can reseed neutral
//    sites exactly once afterwards. No other ledger entry is touched.
//  - Idempotent: a second run deletes zero rows and still reports RESET_OK.
//  - Never runs at application start; it is a standalone script.
//
//   node apps/server/dist/scripts/reset-world.js --confirm=the_realm
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();
function dbNameOf(url) {
    const noQuery = url.split("?")[0];
    const path = noQuery.split("/").pop() ?? "";
    return decodeURIComponent(path);
}
async function snapshot() {
    const s = {};
    s.users_total = await prisma.user.count();
    s.users_admin = await prisma.user.count({ where: { role: "ADMIN" } });
    s.players = await prisma.player.count();
    s.tiles = await prisma.tile.count();
    s.ownedTiles = await prisma.tile.count({ where: { ownerPlayerId: { not: null } } });
    s.capitals = await prisma.tile.count({ where: { isCapital: true } });
    s.landmarks = await prisma.landmark.count();
    s.armies = await prisma.army.count();
    s.attacks = await prisma.attack.count();
    s.sessions = await prisma.session.count();
    s.worlds = await prisma.world.count();
    s.migrations = await prisma.dataMigration.count();
    return s;
}
async function main() {
    // ---- Guards: explicit confirmation + pinned database --------------------
    if (!process.argv.includes("--confirm=the_realm")) {
        console.error("REFUSED: pass --confirm=the_realm to run this one-time reset.");
        process.exit(2);
    }
    const raw = process.env.DATABASE_URL ?? "";
    const db = dbNameOf(raw);
    if (db !== "the_realm") {
        console.error(`REFUSED: DATABASE_URL points at database "${db}", not "the_realm".`);
        process.exit(2);
    }
    const before = await snapshot();
    console.log(`before: ${JSON.stringify(before)}`);
    // ---- Deletes, child tables before parents --------------------------------
    // Battle/economy/progression records that point at players or tiles.
    await prisma.bossContribution.deleteMany();
    await prisma.playerAchievement.deleteMany();
    await prisma.questProgress.deleteMany();
    await prisma.trade.deleteMany();
    await prisma.marketListing.deleteMany();
    await prisma.inventoryItem.deleteMany();
    await prisma.allianceInvite.deleteMany();
    await prisma.allianceMember.deleteMany();
    await prisma.alliance.deleteMany();
    await prisma.chatMessage.deleteMany();
    await prisma.worldEvent.deleteMany();
    await prisma.mercenaryContract.deleteMany();
    await prisma.armyUnit.deleteMany();
    await prisma.army.deleteMany();
    await prisma.territoryBuilding.deleteMany();
    await prisma.attack.deleteMany();
    await prisma.levelUpReward.deleteMany();
    await prisma.gameEventLog.deleteMany();
    await prisma.playerResource.deleteMany();
    await prisma.playerStats.deleteMany();
    await prisma.landmark.deleteMany();
    // Release every tile back to wilderness (rows kept, holdings cleared).
    const released = await prisma.tile.updateMany({
        where: { OR: [{ ownerPlayerId: { not: null } }, { isCapital: true }] },
        data: { ownerPlayerId: null, isCapital: false },
    });
    await prisma.player.deleteMany();
    await prisma.session.deleteMany();
    await prisma.passwordResetToken.deleteMany();
    // Only non-admin accounts. ADMINs are operational and always preserved.
    const removedUsers = await prisma.user.deleteMany({ where: { role: "USER" } });
    // Allow the neutral-landmark seeder to run exactly once on the clean world.
    await prisma.dataMigration.deleteMany({ where: { name: "phase17-strategic-map:landmarks" } });
    const after = await snapshot();
    console.log(`after: ${JSON.stringify(after)}`);
    console.log(`released ${released.count} tiles to wilderness; removed ${removedUsers.count} USER account(s)`);
    // ---- Verification ---------------------------------------------------------
    const ok = after.users_admin === before.users_admin &&
        after.players === 0 &&
        after.ownedTiles === 0 &&
        after.capitals === 0 &&
        after.landmarks === 0 &&
        after.armies === 0 &&
        after.attacks === 0 &&
        after.sessions === 0 &&
        after.tiles === 16384 &&
        after.worlds === 1 &&
        after.migrations === before.migrations - 1;
    if (!ok) {
        console.error("RESET VERIFICATION FAILED");
        process.exit(1);
    }
    console.log("RESET_OK");
}
main()
    .catch((e) => {
    console.error("RESET FAILED", e);
    process.exit(1);
})
    .finally(() => prisma.$disconnect());
//# sourceMappingURL=reset-world.js.map