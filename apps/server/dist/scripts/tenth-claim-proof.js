// Tenth-spawn acceptance REHEARSAL — runs ONLY against a throwaway scratch
// COPY of the dev database (`the_realm_tenth_proof`), never the live one.
//
// What it proves, using the production registration functions end to end
// (register() + createPlayer(), the exact code HTTP routes call):
//   1. with 9 spawns occupied, a tenth registration claims the ONE remaining
//      spawn (no reroll, no reset of the existing accounts);
//   2. the tenth account gets exactly its six approved regions + castle capital;
//   3. an eleventh registration is refused with SPAWNS_FULL and leaves NO
//      partial reservation/claims (user row only — no player, no tiles).
//
// The scratch database is restored from a pg_dump of the live dev DB before
// this runs and dropped right after; the live `the_realm` state is untouched.
//
// Run from apps/server with the scratch URL:
//   DATABASE_URL=postgresql://realm:realm_dev_password@localhost:5432/the_realm_tenth_proof \
//     npx tsx src/scripts/tenth-claim-proof.ts
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { prisma } from "../app.js";
import { register } from "../modules/auth/service.js";
import { createPlayer, listNations } from "../modules/players/service.js";
const SCRATCH_DB = "the_realm_tenth_proof";
function fail(msg) {
    console.error(`[tenth-claim-proof] FAIL: ${msg}`);
    process.exit(1);
}
function ok(msg) {
    console.log(`[tenth-claim-proof] ok: ${msg}`);
}
async function guard() {
    if (process.env.NODE_ENV === "test")
        fail("NODE_ENV=test — refusing");
    const [{ db, host }] = await prisma.$queryRaw `
    select current_database() as db, host(inet_server_addr()) as host`;
    // Hard allowlist: this script creates accounts, so it may only ever run on
    // the scratch copy — never on the live dev database.
    if (db !== SCRATCH_DB)
        fail(`connected database is '${db}', expected '${SCRATCH_DB}' — refusing`);
    if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1")
        fail(`host '${host}' is not localhost — refusing`);
    const players = await prisma.player.count();
    const reserved = await prisma.kingdomSpawn.count({ where: { reservedByPlayerId: { not: null } } });
    const free = await prisma.kingdomSpawn.findMany({ where: { reservedByPlayerId: null }, select: { spawnIndex: true } });
    if (players !== 9 || reserved !== 9 || free.length !== 1 || free[0].spawnIndex !== 1) {
        fail(`expected the post-9 snapshot (9/9 reserved, free=spawn-1), found ${players}/${reserved}/free=[${free.map((f) => f.spawnIndex)}]`);
    }
    ok(`guard: scratch '${db}' on ${host} matches the post-9 snapshot (free spawn: ${free[0].spawnIndex})`);
}
async function main() {
    await guard();
    const layout = JSON.parse(readFileSync(new URL("../../../../docs/qa/spawn-layout-proposal/spawn-layout.json", import.meta.url), "utf8"));
    const def1 = layout.spawns.find((s) => s.n === 1);
    const nations = listNations();
    const ownedBefore = await prisma.tile.count({ where: { ownerPlayerId: { not: null } } });
    // --- Tenth registration: real flow, random pick lands on the only free spawn
    const tenthEmail = "tenth-proof@example.com";
    const tenthPassword = randomBytes(18).toString("base64url"); // never printed
    const { user: u10 } = await register(tenthEmail, tenthPassword, { ip: "127.0.0.1", userAgent: "tenth-claim-proof" });
    const tenth = await createPlayer(u10.id, "TenthProof", nations[0].id);
    const p10 = await prisma.player.findUniqueOrThrow({ where: { id: tenth.player.id }, include: { spawn: true } });
    if (p10.spawn?.spawnIndex !== 1)
        fail(`tenth claimed spawn ${p10.spawn?.spawnIndex}, expected the free spawn 1`);
    if (p10.spawn.reservedByPlayerId !== p10.id)
        fail("tenth reservation does not mirror the player");
    const worldId10 = p10.worldId;
    if (!worldId10)
        fail("tenth has no persisted world assignment");
    const owned10 = await prisma.tile.findMany({ where: { worldId: worldId10, ownerPlayerId: p10.id } });
    const keys10 = owned10.map((t) => t.regionKey ?? "").sort();
    const expected10 = [...def1.members].sort(); // set equality — row order is not the approved order
    if (owned10.length !== 6 || keys10.join() !== expected10.join()) {
        fail(`tenth owns [${keys10.join()}], expected exactly approved members [${expected10.join()}]`);
    }
    // The frozen order lives on the spawn's own tiles (ord column):
    const spawnTiles10 = await prisma.kingdomSpawnTile.findMany({
        where: { spawnId: p10.spawn.id },
        orderBy: { ord: "asc" },
        include: { tile: true },
    });
    const ordKeys = spawnTiles10.map((t) => t.tile.regionKey ?? "");
    if (ordKeys.join() !== def1.members.join()) {
        fail(`spawn-1 tile order [${ordKeys.join()}] != approved members [${def1.members.join()}]`);
    }
    const castle = await prisma.tile.findUniqueOrThrow({ where: { id: p10.spawn.castleTileId } });
    if (castle.regionKey !== def1.castleRegionId || castle.ownerPlayerId !== p10.id || !castle.isCapital) {
        fail("tenth castle is not the approved capital");
    }
    ok(`tenth registration claimed spawn 1 (spawn-1): castle ${castle.regionKey}, 6 approved regions`);
    // --- Eleventh registration: refused, with no partial reservation/claims ---
    const eleventhEmail = "eleventh-proof@example.com";
    const eleventhPassword = randomBytes(18).toString("base64url"); // never printed
    const { user: u11 } = await register(eleventhEmail, eleventhPassword, { ip: "127.0.0.1", userAgent: "tenth-claim-proof" });
    let refusedCode = null;
    try {
        await createPlayer(u11.id, "EleventhProof", nations[1].id);
    }
    catch (e) {
        refusedCode = e.code ?? null;
    }
    if (refusedCode !== "SPAWNS_FULL")
        fail(`eleventh was not refused with SPAWNS_FULL (got: ${refusedCode})`);
    const users = await prisma.user.count();
    const players = await prisma.player.count();
    const reserved = await prisma.kingdomSpawn.count({ where: { reservedByPlayerId: { not: null } } });
    const free = await prisma.kingdomSpawn.count({ where: { reservedByPlayerId: null } });
    const ownedAfter = await prisma.tile.count({ where: { ownerPlayerId: { not: null } } });
    const landmarks = await prisma.landmark.count({ where: { kind: "CAPITAL" } });
    const eleventhPlayer = await prisma.player.findUnique({ where: { userId: u11.id } });
    if (eleventhPlayer)
        fail("eleventh attempt committed a player row (partial state)");
    if (users !== 11)
        fail(`expected 11 users (9 + tenth + refused eleventh), found ${users}`);
    if (players !== 10 || reserved !== 10 || free !== 0)
        fail(`expected 10/10/0, found ${players}/${reserved}/${free}`);
    if (ownedAfter !== ownedBefore + 6)
        fail(`owned tiles went ${ownedBefore} -> ${ownedAfter}, expected +6 only`);
    if (landmarks !== 10)
        fail(`expected 10 capital landmarks, found ${landmarks}`);
    ok(`eleventh refused: code=SPAWNS_FULL, user kept without player, no tiles/landmarks consumed`);
    ok(`final: users=${users} players=${players} reserved=${reserved} free=${free} owned=${ownedAfter} capitalLandmarks=${landmarks}`);
    console.log("\n[claim-proof] TEN-SPAWN ACCEPTANCE ON THE SCRATCH COPY: PASS");
    console.log("[claim-proof] (live dev DB keeps its 9 accounts + free spawn-1; this copy is dropped next)");
}
main()
    .catch((e) => {
    console.error("[tenth-claim-proof] FAILED:", e);
    process.exitCode = 1;
})
    .finally(() => prisma.$disconnect());
//# sourceMappingURL=tenth-claim-proof.js.map