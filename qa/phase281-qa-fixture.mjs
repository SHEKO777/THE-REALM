// Phase 28.1 browser QA fixture — ISOLATED TEST DATABASE ONLY.
//
// Prepares one real player through the public auth/player APIs, then uses
// direct DB writes only for setup state a normal game could legitimately
// reach (funds, an aged account, discovered regions, an idle field scout, a
// stationary field army). Recall and army-return are then exercised through
// the real HTTP routes/browser UI; nothing here runs against the live DB.
import { writeFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

const TEST_DB = "the_realm_test";
const BASE = "http://localhost:3003";
const EMAIL = process.env.QA_EMAIL ?? "phase281browserb@example.com";
const PASSWORD = "Phase281!qa";
const NAME = process.env.QA_NAME ?? "QaBrowser281B";
const dbName = (process.env.DATABASE_URL ?? "").match(/\/([^/?]+)(\?|$)/)?.[1] ?? null;
if (dbName !== TEST_DB) throw new Error(`REFUSED: ${dbName} is not ${TEST_DB}`);

const prisma = new PrismaClient();
const jar = { cookies: "" };

async function req(method, path, body, csrf) {
  const headers = {};
  if (jar.cookies) headers.cookie = jar.cookies;
  let token = csrf;
  if (method !== "GET" && !token) {
    const r = await fetch(`${BASE}/api/auth/csrf`, { headers: jar.cookies ? { cookie: jar.cookies } : {} });
    if (process.env.QA_DEBUG) console.log("CSRFHEAD", path, JSON.stringify(r.headers.getSetCookie()), r.headers.get("set-cookie"));
    for (const sc of r.headers.getSetCookie()) {
      const pair = sc.split(";")[0];
      const name = pair.split("=")[0];
      const rest = jar.cookies ? jar.cookies.split("; ").filter((c) => !c.startsWith(name + "=")) : [];
      jar.cookies = [...rest, pair].join("; ");
    }
    token = (await r.json()).data.csrfToken;
    // The CSRF GET rotates the cookie; the request that uses it must carry the
    // rotated value, not the one captured before this fetch.
    if (jar.cookies) headers.cookie = jar.cookies;
    if (process.env.QA_DEBUG) console.log("CSRFDBG", path, jar.cookies, token.slice(0, 8));
  }
  if (method !== "GET") {
    headers["content-type"] = "application/json";
    headers["x-csrf-token"] = token;
    if (process.env.QA_DEBUG) console.log("SENDDBG", path, headers.cookie, token.slice(0, 8));
  }
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  for (const sc of r.headers.getSetCookie()) {
    const pair = sc.split(";")[0];
    const name = pair.split("=")[0];
    const rest = jar.cookies ? jar.cookies.split("; ").filter((c) => !c.startsWith(name + "=")) : [];
    jar.cookies = [...rest, pair].join("; ");
  }
  let json = null;
  try {
    json = await r.json();
  } catch {
    json = { success: false, error: { code: "NO_JSON", message: "empty body" } };
  }
  return { status: r.status, body: json };
}

async function main() {
  // Register + login (idempotent: an existing QA fixture simply logs in).
  const csrf = await req("GET", "/api/auth/csrf");
  let reg = await req("POST", "/api/auth/register", { email: EMAIL, password: PASSWORD }, csrf.body.data.csrfToken);
  if (reg.status === 409) console.log("fixture user already exists; reusing");
  else if (reg.status !== 201) throw new Error(`register ${reg.status} ${JSON.stringify(reg.body)}`);
  const login = await req("POST", "/api/auth/login", { email: EMAIL, password: PASSWORD });
  if (login.status !== 200) throw new Error(`login ${login.status} ${JSON.stringify(login.body)}`);

  const me = await req("GET", "/api/players/me");
  let player = me.status === 200 ? me.body.data.player : null;
  if (!player) {
    const made = await req("POST", "/api/players", { displayName: NAME, classId: "warden" });
    if (made.status !== 201) throw new Error(`create player ${made.status} ${JSON.stringify(made.body)}`);
    player = (await req("GET", "/api/players/me")).body.data.player;
  }
  const playerId = player.id;

  // Legitimate fixture state: resources, an aged account, some level.
  const user = await prisma.user.findUniqueOrThrow({ where: { email: EMAIL }, select: { id: true } });
  await prisma.user.update({ where: { id: user.id }, data: { createdAt: new Date(Date.now() - 72 * 3_600_000) } });
  await prisma.player.update({ where: { id: playerId }, data: { level: 20 } });
  await prisma.playerResource.updateMany({ where: { playerId }, data: { amount: 1_000_000 } });

  const world = await prisma.world.findUniqueOrThrow({ where: { name: "main-b" }, select: { id: true } });
  const owned = await prisma.tile.findMany({
    where: { worldId: world.id, ownerPlayerId: playerId },
    select: { id: true, x: true, y: true, regionKey: true, isCapital: true },
  });
  if (owned.length === 0) throw new Error("fixture player owns no region tiles");
  const capital = owned.find((t) => t.isCapital);
  if (!capital) throw new Error("fixture player has no capital");
  const field = owned.find((t) => !t.isCapital);
  if (!field) throw new Error("fixture player has no field region");

  // Scout HQ (real route). Idempotent for reruns.
  const hq = await req("POST", `/api/world/regions/${capital.regionKey}/buildings`, { type: "scout_hq" });
  if (![201, 409].includes(hq.status)) throw new Error(`build hq ${hq.status} ${JSON.stringify(hq.body)}`);

  // Five militia for the return march (idempotent: recruit only when absent).
  let army0 = await prisma.army.findUnique({ where: { playerId }, include: { units: true } });
  const militia = army0?.units.find((u) => u.type === "militia");
  if (!militia) {
    const rec = await req("POST", "/api/army/recruit", { type: "militia", count: 5 });
    if (rec.status !== 201) throw new Error(`recruit ${rec.status} ${JSON.stringify(rec.body)}`);
    army0 = await prisma.army.findUniqueOrThrow({ where: { playerId }, include: { units: true } });
  }

  // Build the region graph from real TileEdge rows.
  const tiles = await prisma.tile.findMany({
    where: { worldId: world.id },
    select: { id: true, regionKey: true },
  });
  const keyOf = new Map(tiles.map((t) => [t.id, t.regionKey]));
  const edges = await prisma.tileEdge.findMany({
    where: { worldId: world.id },
    select: { aTileId: true, bTileId: true },
  });
  const adj = new Map();
  for (const e of edges) {
    const a = keyOf.get(e.aTileId);
    const b = keyOf.get(e.bTileId);
    if (!a || !b || a === b) continue;
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a).add(b);
    adj.get(b).add(a);
  }

  // Pick a discovered-looking far region (6 edges) so a returning scout is
  // observable for a real 60s ride. Discovery rows are fixture state only.
  const start = capital.regionKey;
  const parent = new Map([[start, null]]);
  let frontier = [start];
  let far = start;
  while (frontier.length && parent.size < adj.size) {
    const next = [];
    for (const key of frontier) {
      const depth = (() => {
        let d = 0;
        for (let k = key; parent.get(k); k = parent.get(k)) d++;
        return d;
      })();
      if (depth >= 6) continue;
      for (const n of [...(adj.get(key) ?? [])].sort()) {
        if (parent.has(n)) continue;
        parent.set(n, key);
        next.push(n);
        far = n;
      }
    }
    frontier = next;
    if (frontier.length === 0) break;
  }
  const route = (() => {
    const out = [];
    for (let k = far; k; k = parent.get(k)) out.unshift(k);
    return out;
  })();
  if (route.length - 1 < 5) throw new Error(`far route too short: ${route.length - 1}`);
  const discovered = new Set(route);
  // Keep the owned starting area visible too.
  for (const t of owned) discovered.add(t.regionKey);
  await prisma.regionDiscovery.createMany({
    data: [...discovered].map((regionKey) => ({ playerId, worldId: world.id, regionKey })),
    skipDuplicates: true,
  });

  // Idle scout physically at the far region (a completed mission could leave
  // it there legitimately). Then the real recall endpoint converts it.
  await prisma.regionScout.upsert({
    where: { playerId },
    create: { playerId, worldId: world.id, regionKey: far, status: "IDLE" },
    update: { worldId: world.id, regionKey: far, status: "IDLE" },
  });
  // Clear any prior completed/cancelled missions so reruns start clean.
  await prisma.regionScoutMission.deleteMany({ where: { playerId } });

  // Stationary field army on an owned non-capital region; the UI return
  // command creates the real persisted march.
  await prisma.attack.deleteMany({ where: { attackerPlayerId: playerId, status: "MARCHING" } });
  await prisma.army.update({
    where: { playerId },
    data: { locationX: field.x, locationY: field.y },
  });

  const summary = {
    base: BASE,
    email: EMAIL,
    password: PASSWORD,
    displayName: NAME,
    playerId,
    worldId: world.id,
    capital: { regionKey: capital.regionKey, x: capital.x, y: capital.y },
    field: { regionKey: field.regionKey, x: field.x, y: field.y },
    scout: { farRegionKey: far, route },
    army: { id: army0.id, regionKey: field.regionKey },
    discoveredCount: discovered.size,
    createdAt: new Date().toISOString(),
  };
  writeFileSync(new URL("./phase281-fixture.json", import.meta.url), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
}

main()
  .catch((e) => {
    console.error("FIXTURE FAILED", e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
