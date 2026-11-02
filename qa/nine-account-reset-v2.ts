// Nine-account QA — CLEAN reset of the ISOLATED test database (generation 2).
//
// Differences from qa/nine-account-reset.ts (v1, kept untouched):
//   * writes a NEW generation of accounts (realmqa9b.*) so "brand-new" is
//     provable from the email set alone;
//   * re-proves the database identity a SECOND time immediately before the
//     destructive statement, not only at process start;
//   * inventories every account that is about to be deleted (email/id/created)
//     so the report shows exactly what was removed;
//   * proves orphan-freedom with explicit SQL after the delete (ownerless
//     capitals, buildings on ownerless tiles, stale spawn reservations,
//     CAPITAL landmarks, dangling armies/units/attacks/scouts/missions/...);
//   * verifies the preserved world geometry, the ten starting areas and the
//     shared-tile uniqueness of the nine new players.
//
// HARD GUARDS (abort unless all hold):
//   - current_database() is exactly `the_realm_test`;
//   - the server is local (127.0.0.1 / ::1 / localhost);
//   - NODE_ENV is not "production";
//   - the preserved geometry is intact (7482 tiles, 19980 edges, 10 spawns,
//     60 spawn tiles).
//
// Credentials go ONLY to a local file OUTSIDE the repository and are never
// printed.
//
// Run from the repo root:
//   DATABASE_URL="postgresql://realm:realm_dev_password@localhost:5432/the_realm_test?schema=public" \
//     npx tsx qa/nine-account-reset-v2.ts

import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { prisma } from "../apps/server/src/app.js";
import { register } from "../apps/server/src/modules/auth/service.js";
import { createPlayer, listNations } from "../apps/server/src/modules/players/service.js";
import { STARTING_BALANCES } from "../apps/server/src/game/economy/config.js";

const TARGET_DB = "the_realm_test";
const ACCOUNT_COUNT = 9;
const GENERATION = "9c";
const CREDENTIALS_PATH = "E:/down/chrom/test-accounts-nine-20261101c.json";
const REPORT_PATH = "qa/nine-account-reset-report-v3.json";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]", "::ffff:127.0.0.1"]);

type Snapshot = Record<string, number>;

function fail(msg: string): never {
  console.error(`[reset-v2] ABORT: ${msg}`);
  process.exit(1);
}

async function counts(): Promise<Snapshot> {
  const rows = await prisma.$queryRaw<
    { table: string; n: bigint }[]
  >`select 'users' as table, count(*) as n from "User"
    union all select 'players', count(*) from "Player"
    union all select 'sessions', count(*) from "Session"
    union all select 'spawnsReserved', count(*) from "KingdomSpawn" where "reservedByPlayerId" is not null
    union all select 'spawnsTotal', count(*) from "KingdomSpawn"
    union all select 'spawnTiles', count(*) from "KingdomSpawnTile"
    union all select 'worlds', count(*) from "World"
    union all select 'tiles', count(*) from "Tile"
    union all select 'edges', count(*) from "TileEdge"
    union all select 'landmarks', count(*) from "Landmark"
    union all select 'ownedTiles', count(*) from "Tile" where "ownerPlayerId" is not null
    union all select 'capitals', count(*) from "Tile" where "isCapital"
    union all select 'buildings', count(*) from "TerritoryBuilding"
    union all select 'armies', count(*) from "Army"
    union all select 'armyUnits', count(*) from "ArmyUnit"
    union all select 'attacks', count(*) from "Attack"
    union all select 'regionScouts', count(*) from "RegionScout"
    union all select 'regionScoutMissions', count(*) from "RegionScoutMission"
    union all select 'regionDiscoveries', count(*) from "RegionDiscovery"
    union all select 'playerResources', count(*) from "PlayerResource"
    union all select 'heroes', count(*) from "Hero"
    union all select 'alliances', count(*) from "Alliance"`;
  return Object.fromEntries(rows.map((r) => [r.table, Number(r.n)]));
}

/** Explicit referential integrity probe. Everything MUST be zero. */
async function orphans(): Promise<Snapshot> {
  const rows = await prisma.$queryRaw<{ check: string; n: bigint }[]>`
    select 'player_without_user' as check, count(*) as n from "Player" p
      left join "User" u on u.id = p."userId" where u.id is null
    union all select 'session_without_user', count(*) from "Session" s
      left join "User" u on u.id = s."userId" where u.id is null
    union all select 'tile_owned_without_player', count(*) from "Tile" t
      left join "Player" p on p.id = t."ownerPlayerId" where t."ownerPlayerId" is not null and p.id is null
    union all select 'capital_without_owner', count(*) from "Tile" where "isCapital" and "ownerPlayerId" is null
    union all select 'building_on_ownerless_tile', count(*) from "TerritoryBuilding" b
      join "Tile" t on t.id = b."tileId" where t."ownerPlayerId" is null
    union all select 'capital_landmark_left_behind', count(*) from "Landmark" where kind = 'CAPITAL'
    union all select 'spawn_reserved_without_player', count(*) from "KingdomSpawn" s
      left join "Player" p on p.id = s."reservedByPlayerId" where s."reservedByPlayerId" is not null and p.id is null
    union all select 'spawn_stale_reservedat', count(*) from "KingdomSpawn" where "reservedByPlayerId" is null and "reservedAt" is not null
    union all select 'army_without_player', count(*) from "Army" a
      left join "Player" p on p.id = a."playerId" where p.id is null
    union all select 'armyunit_without_army', count(*) from "ArmyUnit" au
      left join "Army" a on a.id = au."armyId" where a.id is null
    union all select 'attack_without_attacker', count(*) from "Attack" a
      left join "Player" p on p.id = a."attackerPlayerId" where p.id is null
    union all select 'scout_without_player', count(*) from "RegionScout" s
      left join "Player" p on p.id = s."playerId" where p.id is null
    union all select 'mission_without_scout', count(*) from "RegionScoutMission" m
      left join "RegionScout" s on s.id = m."scoutId" where s.id is null
    union all select 'discovery_without_player', count(*) from "RegionDiscovery" d
      left join "Player" p on p.id = d."playerId" where p.id is null
    union all select 'resource_without_player', count(*) from "PlayerResource" r
      left join "Player" p on p.id = r."playerId" where p.id is null
    union all select 'hero_without_player', count(*) from "Hero" h
      left join "Player" p on p.id = h."playerId" where p.id is null
    union all select 'alliance_without_leader', count(*) from "Alliance" a
      left join "Player" p on p.id = a."leaderPlayerId" where p.id is null`;
  return Object.fromEntries(rows.map((r) => [r.check, Number(r.n)]));
}

type Identity = { db: string; host: string; user: string; port: number; version: string };

async function identity(): Promise<Identity> {
  const [row] = await prisma.$queryRaw<
    { db: string; host: string | null; user: string; port: number; version: string }[]
  >`select current_database() as db,
           host(inet_server_addr()) as host,
           current_user as "user",
           inet_server_port() as port,
           version() as version`;
  if (!row) fail("could not read the database identity");
  return { ...row, host: row.host ?? "localhost", version: row.version.split(" on ")[0]! };
}

async function guardGeometry(where: string): Promise<Snapshot> {
  const pre = await counts();
  if (pre.worlds !== 1) fail(`${where}: expected exactly 1 world, found ${pre.worlds}`);
  if (pre.tiles !== 7482) fail(`${where}: expected the preserved 7482 tiles, found ${pre.tiles}`);
  if (pre.edges !== 19980) fail(`${where}: expected the preserved 19980 edges, found ${pre.edges}`);
  if (pre.spawnsTotal !== 10) fail(`${where}: expected 10 starting areas, found ${pre.spawnsTotal}`);
  if (pre.spawnTiles !== 60) fail(`${where}: expected 60 spawn tiles, found ${pre.spawnTiles}`);
  return pre;
}

type AccountRow = {
  generation: string;
  email: string;
  /** Held in memory only; stripped from the report, written to the local credential file. */
  password: string;
  displayName: string;
  level: number;
  playerId: string;
  userId: string;
  worldName: string;
  worldKind: string;
  spawnId: string;
  spawnIndex: number;
  castleRegionKey: string;
  regionKeys: string[];
  ownedRegionCount: number;
  capitalCount: number;
  resources: Record<string, number>;
  discoveries: number;
  heroCount: number;
  checks: Record<string, boolean>;
};

async function main(): Promise<void> {
  if (process.env.NODE_ENV === "production") fail("NODE_ENV=production — refusing to touch a database");

  // ---- identity #1 -------------------------------------------------------
  const id1 = await identity();
  if (id1.db !== TARGET_DB) fail(`connected database is '${id1.db}', expected '${TARGET_DB}' — refusing`);
  if (!LOCAL_HOSTS.has(id1.host)) fail(`database host is '${id1.host}', expected a local server — refusing`);
  console.log(`guard 1 ok: '${id1.db}' on ${id1.host}:${id1.port} as '${id1.user}' (${id1.version})`);

  const pre = await guardGeometry("guard 1");
  const before = await counts();
  const inventory = await prisma.$queryRaw<
    { email: string; userId: string; playerId: string | null; displayName: string | null; createdAt: Date }[]
  >`select u.email, u.id as "userId", p.id as "playerId", p."displayName", u."createdAt"
    from "User" u left join "Player" p on p."userId" = u.id order by u."createdAt"`;
  console.log(`accounts to delete: ${inventory.length}`);
  for (const a of inventory) console.log(`  - ${a.email} (${a.createdAt.toISOString()})`);

  // ---- identity #2, immediately before the destructive statement ---------
  const id2 = await identity();
  if (id2.db !== TARGET_DB) fail(`SECOND identity check failed: '${id2.db}' — refusing to delete`);
  if (!LOCAL_HOSTS.has(id2.host)) fail(`SECOND identity check failed: host '${id2.host}' — refusing`);
  console.log(`guard 2 ok: still '${id2.db}' on ${id2.host}:${id2.port} — deleting`);

  // ---- the reset ---------------------------------------------------------
  await prisma.$transaction(async (tx) => {
    await tx.user.deleteMany({});
    await tx.$executeRawUnsafe(`update "Tile" set "isCapital" = false where "ownerPlayerId" is null`);
    await tx.$executeRawUnsafe(
      `delete from "TerritoryBuilding" b using "Tile" t where t.id = b."tileId" and t."ownerPlayerId" is null`,
    );
    await tx.$executeRawUnsafe(`delete from "Landmark" where kind = 'CAPITAL'`);
    await tx.$executeRawUnsafe(`update "KingdomSpawn" set "reservedAt" = null where "reservedByPlayerId" is null`);
    await tx.$executeRawUnsafe(
      `delete from "Alliance" a where not exists (select 1 from "Player" p where p.id = a."leaderPlayerId")`,
    );
  });

  const post = await counts();
  const postOrphans = await orphans();
  console.log(`after reset: users=${post.users} players=${post.players} discoveries=${post.regionDiscoveries}`);

  if (post.users !== 0) fail(`reset left ${post.users} users`);
  if (post.players !== 0) fail(`reset left ${post.players} players`);
  for (const [k, v] of Object.entries(postOrphans)) {
    if (v !== 0) fail(`reset left ${k}=${v} (orphaned records)`);
  }
  for (const k of [
    "sessions",
    "spawnsReserved",
    "ownedTiles",
    "capitals",
    "buildings",
    "armies",
    "armyUnits",
    "attacks",
    "regionScouts",
    "regionScoutMissions",
    "regionDiscoveries",
    "playerResources",
    "heroes",
    "alliances",
    "landmarks",
  ] as const) {
    if (post[k] !== 0) fail(`reset left ${k}=${post[k]}`);
  }
  await guardGeometry("post-reset");
  if (post.spawnsTotal !== pre.spawnsTotal || post.spawnTiles !== pre.spawnTiles) fail("starting areas changed");
  console.log("reset ok: zero users, zero players, zero orphaned game rows, world geometry intact");

  // ---- nine brand-new accounts through the real flow ---------------------
  const nations = listNations();
  if (nations.length === 0) fail("nation catalogue is empty");
  const rows: AccountRow[] = [];
  const usedSpawns = new Set<number>();

  for (let i = 1; i <= ACCOUNT_COUNT; i++) {
    const nn = String(i).padStart(2, "0");
    const email = `realmqa${GENERATION}.${nn}@example.com`;
    const displayName = `Realm${GENERATION.toUpperCase()}${nn}`;
    const password = randomBytes(18).toString("base64url");
    const nation = nations[(i - 1) % nations.length]!;

    const { user } = await register(email, password, { ip: "127.0.0.1", userAgent: "nine-account-qa-v2" });
    const mine = await createPlayer(user.id, displayName, nation.id);

    const player = await prisma.player.findUnique({
      where: { id: mine.player.id },
      include: { spawn: true },
    });
    if (!player) fail(`${email}: player row vanished`);
    if (!player.worldId || !player.spawn) fail(`${email}: no persisted world/spawn`);
    const world = await prisma.world.findUniqueOrThrow({ where: { id: player.worldId } });
    if (world.name !== "main-b" || world.kind !== "region") fail(`${email}: not in the region world main-b`);

    const spawn = player.spawn;
    if (usedSpawns.has(spawn.spawnIndex)) fail(`${email}: spawn ${spawn.spawnIndex} assigned twice`);
    usedSpawns.add(spawn.spawnIndex);

    const spawnTiles = await prisma.kingdomSpawnTile.findMany({
      where: { spawnId: spawn.id },
      orderBy: { ord: "asc" },
      include: { tile: true },
    });
    if (spawnTiles.length !== 6) fail(`${email}: spawn has ${spawnTiles.length} tiles`);
    const spawnRegions = spawnTiles.map((t) => t.tile.regionKey ?? "");

    const owned = await prisma.tile.findMany({
      where: { worldId: player.worldId, ownerPlayerId: player.id },
      select: { regionKey: true, isCapital: true },
    });
    const ownedKeys = owned.map((t) => t.regionKey ?? "").sort();
    if (owned.length !== 6) fail(`${email}: owns ${owned.length} regions`);
    if (ownedKeys.join() !== [...spawnRegions].sort().join()) fail(`${email}: owned regions != spawn regions`);

    const castle = spawnTiles.find((t) => t.tileId === spawn.castleTileId)?.tile;
    if (!castle?.isCapital) fail(`${email}: castle tile is not the capital`);
    if (castle.ownerPlayerId !== player.id) fail(`${email}: castle tile not owned by the ruler`);
    if (owned.filter((t) => t.isCapital).length !== 1) fail(`${email}: capital count != 1`);

    const resources = await prisma.playerResource.findMany({ where: { playerId: player.id } });
    const resourceMap = Object.fromEntries(resources.map((r) => [r.type, Number(r.amount)]));
    const resourceOk =
      resources.length === 5 &&
      (Object.keys(STARTING_BALANCES) as (keyof typeof STARTING_BALANCES)[]).every(
        (k) => resourceMap[k] === STARTING_BALANCES[k],
      );
    if (!resourceOk) fail(`${email}: starting resources ${JSON.stringify(resourceMap)} != ${JSON.stringify(STARTING_BALANCES)}`);

    const discoveries = await prisma.regionDiscovery.count({ where: { playerId: player.id } });
    if (discoveries !== 10) fail(`${email}: ${discoveries} discovered regions, expected 6 owned + 4 adjacent`);
    const heroCount = await prisma.hero.count({ where: { playerId: player.id } });
    if (heroCount !== 1) fail(`${email}: ${heroCount} starter heroes`);

    rows.push({
      generation: GENERATION,
      email,
      password,
      displayName: player.displayName,
      level: player.level,
      playerId: player.id,
      userId: user.id,
      worldName: world.name,
      worldKind: world.kind,
      spawnId: spawn.id,
      spawnIndex: spawn.spawnIndex,
      castleRegionKey: castle.regionKey ?? "",
      regionKeys: spawnRegions,
      ownedRegionCount: owned.length,
      capitalCount: owned.filter((t) => t.isCapital).length,
      resources: resourceMap,
      discoveries,
      heroCount,
      checks: {
        realRegistrationFlow: true,
        worldAssigned: true,
        sixRegionsOwned: true,
        singleCapital: true,
        startingResources: true,
        fogInitialized: true,
        starterHero: true,
        uniqueSpawn: true,
      },
    });
    console.log(
      `created ${email} -> ${player.id} | spawn ${spawn.spawnIndex} | castle ${castle.regionKey} | fog ${discoveries}`,
    );
  }

  // ---- post-creation integrity ------------------------------------------
  const final = await counts();
  if (final.users !== ACCOUNT_COUNT || final.players !== ACCOUNT_COUNT) {
    fail(`expected ${ACCOUNT_COUNT} accounts, found ${final.users}/${final.players}`);
  }
  if (final.spawnsReserved !== ACCOUNT_COUNT) fail(`expected ${ACCOUNT_COUNT} reserved spawns`);
  if (final.spawnsTotal - final.spawnsReserved !== 1) fail("expected exactly one free starting area");
  if (new Set(rows.map((r) => r.spawnIndex)).size !== ACCOUNT_COUNT) fail("duplicate spawn indices");
  const dupTiles = await prisma.$queryRaw<{ n: bigint }[]>`
    select count(*) as n from (
      select "regionKey" from "Tile" where "ownerPlayerId" is not null group by "regionKey" having count(*) > 1
    ) d`;
  if (Number(dupTiles[0]?.n ?? 0) !== 0) fail("a region is owned twice");
  for (const k of ["worlds", "tiles", "edges", "spawnTiles"] as const) {
    if (final[k] !== pre[k]) fail(`geometry changed: '${k}' ${pre[k]} -> ${final[k]}`);
  }
  const finalOrphans = await orphans();
  for (const [k, v] of Object.entries(finalOrphans)) {
    // The real spawn flow creates one CAPITAL landmark per capital, so after
    // account creation that probe must match the capital count exactly. (It
    // must still be zero immediately after the reset, checked above.)
    if (k === "capital_landmark_left_behind") continue;
    if (v !== 0) fail(`post-creation orphan ${k}=${v}`);
  }
  if (finalOrphans.capital_landmark_left_behind !== final.capitals) {
    fail(`capital landmarks ${finalOrphans.capital_landmark_left_behind} != capitals ${final.capitals}`);
  }

  // ---- artifacts ---------------------------------------------------------
  writeFileSync(
    CREDENTIALS_PATH,
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        database: id1.db,
        generation: GENERATION,
        note: "Local QA-only credentials for the isolated the_realm_test database. Never commit or share.",
        accounts: rows.map((a) => ({ email: a.email, password: a.password, displayName: a.displayName })),
      },
      null,
      2,
    ),
  );
  const free = await prisma.kingdomSpawn.findMany({
    where: { reservedByPlayerId: null },
    select: { spawnIndex: true, name: true },
  });

  writeFileSync(
    REPORT_PATH,
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        identity: id1,
        generation: GENERATION,
        deletedAccounts: inventory.map((a) => ({
          email: a.email,
          userId: a.userId,
          playerId: a.playerId,
          displayName: a.displayName,
          createdAt: a.createdAt,
        })),
        counts: { pre: before, post, final },
        orphanChecks: { post, final: finalOrphans },
        accounts: rows.map((row) => {
          const { password, ...rest } = row;
          void password;
          return rest;
        }),
        freeSpawn: free,
      },
      null,
      2,
    ),
  );

  console.log(`\nreserved spawns: ${rows.map((r) => r.spawnIndex).sort((a, b) => a - b).join(", ")}`);
  console.log(`free spawn: ${free.map((f) => `${f.spawnIndex} (${f.name})`).join(", ")}`);
  console.log(`credentials (not printed) written OUTSIDE the repo: ${CREDENTIALS_PATH}`);
  console.log(`report: ${REPORT_PATH}`);
}

main()
  .catch((e) => {
    console.error("[reset-v2] FAILED:", e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
