// Task: ten-spawn acceptance test — create the NINE additional test accounts
// through the application's REAL registration flow.
//
// This harness calls the exact production functions the HTTP routes call:
//   register()      -> apps/server/src/modules/auth/service.ts  (POST /api/auth/register)
//   createPlayer()  -> apps/server/src/modules/players/service.ts (POST /api/players)
// so world assignment, the random available-spawn CAS pick, the six-region
// claim, castle/capital flagging, hero creation and every validation run
// UNCHANGED. Nothing is inserted directly; spawn assignment is never forced.
//
// Credentials: passwords are randomly generated per account and written ONLY
// to a local file OUTSIDE the repository (never printed, never committed).
// The report contains emails / ids / spawn data only.
//
// Guards (the script aborts unless ALL hold):
//   - connected database is exactly `the_realm` on localhost (local dev DB);
//   - NODE_ENV is not "test" (never touches the test database);
//   - zero existing users and all 10 spawns free (fresh post-reset state).
//
// Run from apps/server:  npx tsx src/scripts/create-test-accounts.ts
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { prisma } from "../app.js";
import { register } from "../modules/auth/service.js";
import { createPlayer, listNations } from "../modules/players/service.js";
const EXPECTED_DB = "the_realm";
const ACCOUNT_COUNT = 9;
/** Local-only credential store — OUTSIDE the repository, never committed. */
const CREDENTIALS_PATH = "E:/down/chrom/test-accounts-spawn-20261017.json";
function fail(msg) {
    console.error(`[create-test-accounts] ${msg}`);
    process.exit(1);
}
async function guard() {
    if (process.env.NODE_ENV === "test")
        fail("NODE_ENV=test — refusing to touch a test database");
    const [{ db, host }] = await prisma.$queryRaw `
    select current_database() as db, host(inet_server_addr()) as host`;
    if (db !== EXPECTED_DB)
        fail(`connected database is '${db}', expected '${EXPECTED_DB}' — refusing`);
    if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") {
        fail(`database host is '${host}', expected localhost — refusing`);
    }
    const users = await prisma.user.count();
    const free = await prisma.kingdomSpawn.count({ where: { reservedByPlayerId: null } });
    const players = await prisma.player.count();
    if (users !== 0 || players !== 0)
        fail(`expected a fresh database (0 users/players), found ${users}/${players}`);
    if (free !== 10)
        fail(`expected 10 free spawns, found ${free}`);
    console.log(`guard ok: database '${db}' on ${host}, fresh state, 10/10 spawns free`);
}
async function main() {
    await guard();
    const layout = JSON.parse(
    // Resolved relative to this file (src run via tsx).
    (await import("node:fs")).readFileSync(new URL("../../../../docs/qa/spawn-layout-proposal/spawn-layout.json", import.meta.url), "utf8"));
    if (layout.spawns.length !== 10)
        fail(`approved layout has ${layout.spawns.length} spawns, expected 10`);
    const nations = listNations();
    if (nations.length === 0)
        fail("nation catalogue is empty");
    const usedSpawns = new Set();
    const credentials = [];
    const rows = [];
    for (let i = 1; i <= ACCOUNT_COUNT; i++) {
        const nn = String(i).padStart(2, "0");
        const email = `testruler${nn}@example.com`;
        const displayName = `TestRuler${nn}`;
        const password = randomBytes(18).toString("base64url"); // never printed
        const nation = nations[(i - 1) % nations.length];
        // --- The REAL production registration flow (transactional) ------------
        const { user } = await register(email, password, { ip: "127.0.0.1", userAgent: "spawn-test-harness" });
        const mine = await createPlayer(user.id, displayName, nation.id);
        // --- Verify persistence against the FROZEN approved definitions --------
        const player = await prisma.player.findUnique({ where: { id: mine.player.id }, include: { spawn: true } });
        if (!player)
            fail(`${email}: player row vanished`);
        if (!player.worldId || !player.spawn)
            fail(`${email}: no persisted world/spawn assignment`);
        const world = await prisma.world.findUnique({ where: { id: player.worldId } });
        if (world?.name !== "main-b" || world.kind !== "region")
            fail(`${email}: not in the region world main-b`);
        const spawn = player.spawn;
        if (usedSpawns.has(spawn.spawnIndex))
            fail(`${email}: spawn ${spawn.spawnIndex} assigned twice`);
        usedSpawns.add(spawn.spawnIndex);
        // Six spawn tiles in the approved frozen order…
        const spawnTiles = await prisma.kingdomSpawnTile.findMany({
            where: { spawnId: spawn.id },
            orderBy: { ord: "asc" },
            include: { tile: true },
        });
        if (spawnTiles.length !== 6)
            fail(`${email}: spawn has ${spawnTiles.length} tiles, expected 6`);
        const spawnRegions = spawnTiles.map((t) => t.tile.regionKey ?? "");
        // …the player ACTUALLY owns exactly those six…
        const owned = await prisma.tile.findMany({ where: { worldId: player.worldId, ownerPlayerId: player.id } });
        const ownedKeys = owned.map((t) => t.regionKey ?? "").sort();
        const expectedKeys = [...spawnRegions].sort();
        if (owned.length !== 6 || ownedKeys.join() !== expectedKeys.join()) {
            fail(`${email}: owns ${owned.length} regions [${ownedKeys.join()}], expected exactly [${expectedKeys.join()}]`);
        }
        // …the castle region is the capital…
        const castleTile = await prisma.tile.findUnique({ where: { id: spawn.castleTileId } });
        if (!castleTile?.regionKey)
            fail(`${email}: castle tile has no region key`);
        if (castleTile.ownerPlayerId !== player.id || !castleTile.isCapital) {
            fail(`${email}: castle ${castleTile.regionKey} not owned+capital`);
        }
        // …and all of it matches the approved spawn definition (spawnIndex = n).
        const def = layout.spawns.find((s) => s.n === spawn.spawnIndex);
        if (!def)
            fail(`${email}: no approved definition for spawn ${spawn.spawnIndex}`);
        if (def.castleRegionId !== castleTile.regionKey) {
            fail(`${email}: castle ${castleTile.regionKey} != approved ${def.castleRegionId}`);
        }
        if (spawnRegions.join() !== def.members.join()) {
            fail(`${email}: regions [${spawnRegions.join()}] != approved members [${def.members.join()}]`);
        }
        credentials.push({ email, password, displayName });
        rows.push({
            email,
            playerId: player.id,
            displayName: player.displayName,
            spawnIndex: spawn.spawnIndex,
            castleRegion: castleTile.regionKey,
            regionKeys: spawnRegions,
        });
        console.log(`created ${email} -> player ${player.id} | spawn ${spawn.spawnIndex} (${def.id}) | castle ${castleTile.regionKey} | ${spawnRegions.join(" ")}`);
    }
    // --- Final state: nine occupied, exactly one free ------------------------
    const reserved = await prisma.kingdomSpawn.findMany({
        where: { reservedByPlayerId: { not: null } },
        select: { spawnIndex: true, reservedByPlayerId: true },
        orderBy: { spawnIndex: "asc" },
    });
    const free = await prisma.kingdomSpawn.findMany({
        where: { reservedByPlayerId: null },
        select: { spawnIndex: true, name: true },
    });
    if (reserved.length !== 9 || reserved.length !== usedSpawns.size)
        fail("expected 9 distinct reserved spawns");
    if (free.length !== 1)
        fail(`expected exactly 1 free spawn, found ${free.length}`);
    writeFileSync(CREDENTIALS_PATH, JSON.stringify({ createdAt: new Date().toISOString(), accounts: credentials }, null, 2));
    console.log(`\nreserved spawns (${reserved.length}): ${reserved.map((r) => r.spawnIndex).sort((a, b) => a - b).join(", ")}`);
    console.log(`free spawn: ${free[0].spawnIndex} (${free[0].name}) — reserved for the manual 10th registration`);
    console.log(`credentials written OUTSIDE the repo: ${CREDENTIALS_PATH} (passwords not printed)`);
}
main()
    .catch((e) => {
    console.error("[create-test-accounts] FAILED:", e);
    process.exitCode = 1;
})
    .finally(() => prisma.$disconnect());
//# sourceMappingURL=create-test-accounts.js.map