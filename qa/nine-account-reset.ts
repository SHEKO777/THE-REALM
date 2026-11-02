// Nine-account integration QA — reset of the ISOLATED test database and
// creation of exactly nine fresh accounts through the application's REAL
// registration flow.
//
//   register()      -> apps/server/src/modules/auth/service.ts  (POST /api/auth/register)
//   createPlayer()  -> apps/server/src/modules/players/service.ts (POST /api/players)
//
// Nothing is inserted directly for gameplay state: world assignment, the
// random available-spawn CAS pick, the six-region claim, castle/capital
// flagging, fog initialization, resources and the starter hero all run
// UNCHANGED. Spawn coordinates are never forced.
//
// HARD GUARDS (abort unless all hold):
//   - the connected database is exactly `the_realm_test`;
//   - it is served by a local PostgreSQL (127.0.0.1 / ::1 / localhost);
//   - NODE_ENV is not "production";
//   - the preserved world/tile/edge/spawn geometry is intact (7482 tiles,
//     19980 edges, 10 spawns, 60 spawn tiles) before and after the reset.
//
// Credentials are written ONLY to a local file OUTSIDE the repository and are
// never printed. The report contains emails / ids / spawn data only.
//
// Run from the repo root:
//   DATABASE_URL="postgresql://realm:realm_dev_password@localhost:5432/the_realm_test?schema=public" \
//     npx tsx qa/nine-account-reset.ts

import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { prisma } from "../apps/server/src/app.js";
import { register } from "../apps/server/src/modules/auth/service.js";
import { createPlayer, listNations } from "../apps/server/src/modules/players/service.js";
import { STARTING_BALANCES } from "../apps/server/src/game/economy/config.js";

const TARGET_DB = "the_realm_test";
const ACCOUNT_COUNT = 9;
/** Local-only credential store — OUTSIDE the repository, never committed. */
const CREDENTIALS_PATH = "E:/down/chrom/test-accounts-nine-20261101.json";
const REPORT_PATH = "qa/nine-account-reset-report.json";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]", "::ffff:127.0.0.1"]);

type Snapshot = Record<string, number>;

function fail(msg: string): never {
  console.error(`[nine-account-reset] ABORT: ${msg}`);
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

async function guard(): Promise<{ db: string; host: string; user: string; port: number; version: string }> {
  if (process.env.NODE_ENV === "production") fail("NODE_ENV=production — refusing to touch a database");
  const [row] = await prisma.$queryRaw<
    { db: string; host: string | null; user: string; port: number; version: string }[]
  >`select current_database() as db,
           host(inet_server_addr()) as host,
           current_user as "user",
           inet_server_port() as port,
           version() as version`;
  if (!row) fail("could not read the database identity");
  if (row.db !== TARGET_DB) fail(`connected database is '${row.db}', expected '${TARGET_DB}' — refusing`);
  const host = row.host ?? "localhost";
  if (!LOCAL_HOSTS.has(host)) fail(`database host is '${host}', expected a local server — refusing`);

  const pre = await counts();
  if (pre.worlds !== 1) fail(`expected exactly 1 world, found ${pre.worlds}`);
  if (pre.tiles !== 7482) fail(`expected the preserved 7482 tiles, found ${pre.tiles}`);
  if (pre.edges !== 19980) fail(`expected the preserved 19980 edges, found ${pre.edges}`);
  if (pre.spawnsTotal !== 10) fail(`expected 10 starting areas, found ${pre.spawnsTotal}`);
  if (pre.spawnTiles !== 60) fail(`expected 60 spawn tiles, found ${pre.spawnTiles}`);

  return { db: row.db, host, user: row.user, port: row.port, version: row.version.split(" on ")[0]! };
}

/**
 * Remove every test account and the gameplay state that hangs off it, while
 * leaving the world, its geometry, the ten approved starting areas and the
 * schema untouched.
 *
 * `User.deleteMany` cascades sessions, players, resources, armies, units,
 * marches, heroes, scouts, missions, fog and everything else keyed by
 * playerId. Four things are NOT owned by an FK and are cleaned explicitly:
 *   - Tile.ownerPlayerId is ON DELETE SET NULL, so `isCapital` would stay true
 *     on an ownerless tile (a stale capital);
 *   - TerritoryBuilding hangs off the TILE, not the player;
 *   - Landmark(CAPITAL) is created at spawn time and is not player-keyed;
 *   - KingdomSpawn.reservedByPlayerId is SET NULL but `reservedAt` survives,
 *     and Alliance.leaderPlayerId has no FK at all.
 */
async function reset(): Promise<{ removed: Snapshot }> {
  const before = await counts();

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

  return { removed: before };
}

type AccountRow = {
  email: string;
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
  armyCreatedAtSignup: boolean;
  scoutHqAtSignup: boolean;
  checks: Record<string, boolean>;
};

async function createAccounts(): Promise<AccountRow[]> {
  const nations = listNations();
  if (nations.length === 0) fail("nation catalogue is empty");

  const rows: AccountRow[] = [];
  const usedSpawns = new Set<number>();

  for (let i = 1; i <= ACCOUNT_COUNT; i++) {
    const nn = String(i).padStart(2, "0");
    const email = `realmqa9.${nn}@example.com`;
    const displayName = `RealmQA${nn}`;
    const password = randomBytes(18).toString("base64url"); // never printed
    const nation = nations[(i - 1) % nations.length]!;

    const { user } = await register(email, password, { ip: "127.0.0.1", userAgent: "nine-account-qa" });
    const mine = await createPlayer(user.id, displayName, nation.id);

    const player = await prisma.player.findUnique({
      where: { id: mine.player.id },
      include: { spawn: true, stats: true },
    });
    if (!player) fail(`${email}: player row vanished`);
    if (!player.worldId || !player.spawn) fail(`${email}: no persisted world/spawn assignment`);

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
    if (spawnTiles.length !== 6) fail(`${email}: spawn has ${spawnTiles.length} tiles, expected 6`);
    const spawnRegions = spawnTiles.map((t) => t.tile.regionKey ?? "");

    const owned = await prisma.tile.findMany({
      where: { worldId: player.worldId, ownerPlayerId: player.id },
      select: { regionKey: true, isCapital: true },
    });
    const ownedKeys = owned.map((t) => t.regionKey ?? "").sort();
    if (owned.length !== 6) fail(`${email}: owns ${owned.length} regions, expected exactly 6`);
    if (ownedKeys.join() !== [...spawnRegions].sort().join()) {
      fail(`${email}: owned regions [${ownedKeys.join()}] != spawn [${[...spawnRegions].sort().join()}]`);
    }
    const castle = spawnTiles.find((t) => t.tileId === spawn.castleTileId)?.tile;
    if (!castle?.isCapital) fail(`${email}: castle tile is not flagged as the capital`);
    if (castle.ownerPlayerId !== player.id) fail(`${email}: castle tile is not owned by the ruler`);
    const capitalCount = owned.filter((t) => t.isCapital).length;
    if (capitalCount !== 1) fail(`${email}: ${capitalCount} capital regions, expected exactly 1`);

    const resources = await prisma.playerResource.findMany({ where: { playerId: player.id } });
    const resourceMap = Object.fromEntries(resources.map((r) => [r.type, Number(r.amount)]));
    const resourceOk =
      resources.length === 5 &&
      (Object.keys(STARTING_BALANCES) as (keyof typeof STARTING_BALANCES)[]).every(
        (k) => resourceMap[k] === STARTING_BALANCES[k],
      );
    if (!resourceOk) fail(`${email}: starting resources ${JSON.stringify(resourceMap)} != ${JSON.stringify(STARTING_BALANCES)}`);

    const discoveries = await prisma.regionDiscovery.count({ where: { playerId: player.id } });
    if (discoveries < 6) fail(`${email}: only ${discoveries} discovered regions, expected at least the six owned`);
    if (discoveries > 10) fail(`${email}: ${discoveries} discovered regions exceeds 6 owned + 4 adjacent`);

    const heroCount = await prisma.hero.count({ where: { playerId: player.id } });
    if (heroCount !== 1) fail(`${email}: ${heroCount} starter heroes, expected exactly 1`);

    rows.push({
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
      capitalCount,
      resources: resourceMap,
      discoveries,
      heroCount,
      // Both are created lazily by the real gameplay reads (GET /api/army,
      // GET /api/world/scout) — recorded here so the QA can prove it.
      armyCreatedAtSignup: (await prisma.army.count({ where: { playerId: player.id } })) > 0,
      scoutHqAtSignup: (await prisma.territoryBuilding.count({
        where: { type: "scout_hq", tile: { ownerPlayerId: player.id } },
      })) > 0,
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
      `created ${email} -> ${player.id} | spawn ${spawn.spawnIndex} | castle ${castle.regionKey} | ${spawnRegions.join(" ")} | fog ${discoveries}`,
    );
  }

  return rows;
}

async function main() {
  const identity = await guard();
  console.log(`guard ok: database '${identity.db}' on ${identity.host}:${identity.port} as '${identity.user}'`);
  console.log(`server: ${identity.version}`);

  const pre = await counts();
  const { removed } = await reset();
  const post = await counts();

  if (post.users !== 0 || post.players !== 0) fail(`reset left ${post.users} users / ${post.players} players`);
  if (post.spawnsReserved !== 0) fail(`reset left ${post.spawnsReserved} reserved spawns`);
  if (post.ownedTiles !== 0 || post.capitals !== 0) fail(`reset left ${post.ownedTiles} owned tiles / ${post.capitals} capitals`);
  if (post.buildings !== 0) fail(`reset left ${post.buildings} buildings`);
  if (post.armies !== 0 || post.attacks !== 0) fail(`reset left ${post.armies} armies / ${post.attacks} attacks`);
  if (post.regionDiscoveries !== 0) fail(`reset left ${post.regionDiscoveries} discoveries`);
  for (const k of ["worlds", "tiles", "edges", "spawnsTotal", "spawnTiles"] as const) {
    if (post[k] !== pre[k]) fail(`reset changed preserved table '${k}': ${pre[k]} -> ${post[k]}`);
  }
  console.log(
    `reset ok: removed ${removed.users} users / ${removed.players} players; world preserved (${post.tiles} tiles, ${post.edges} edges, ${post.spawnsTotal} spawns, ${post.spawnTiles} spawn tiles)`,
  );

  const accounts = await createAccounts();

  const final = await counts();
  if (final.users !== ACCOUNT_COUNT || final.players !== ACCOUNT_COUNT) {
    fail(`expected exactly ${ACCOUNT_COUNT} accounts, found ${final.users} users / ${final.players} players`);
  }
  if (final.spawnsReserved !== ACCOUNT_COUNT) fail(`expected ${ACCOUNT_COUNT} reserved spawns, found ${final.spawnsReserved}`);
  if (final.spawnsTotal - final.spawnsReserved !== 1) fail("expected exactly one free starting area to remain");
  for (const k of ["worlds", "tiles", "edges", "spawnTiles"] as const) {
    if (final[k] !== pre[k]) fail(`geometry changed during account creation: '${k}' ${pre[k]} -> ${final[k]}`);
  }

  writeFileSync(
    CREDENTIALS_PATH,
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        database: identity.db,
        note: "Local QA-only credentials for the isolated the_realm_test database. Never commit or share.",
        accounts: accounts.map((a) => ({ email: a.email, password: a.password, displayName: a.displayName })),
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
        identity,
        counts: { pre, post, final },
        accounts: accounts.map(({ password: _pw, ...rest }) => rest),
        freeSpawn: free,
      },
      null,
      2,
    ),
  );

  console.log(`\nreserved spawns: ${accounts.map((a) => a.spawnIndex).sort((x, y) => x - y).join(", ")}`);
  console.log(`free spawn left for the 10th registration: ${free.map((f) => `${f.spawnIndex} (${f.name})`).join(", ")}`);
  console.log(`credentials (not printed) written OUTSIDE the repo: ${CREDENTIALS_PATH}`);
  console.log(`report: ${REPORT_PATH}`);
}

main()
  .catch((e) => {
    console.error("[nine-account-reset] FAILED:", e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
