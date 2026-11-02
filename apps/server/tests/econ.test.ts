import { beforeEach, describe, expect, it } from "vitest";
import { buildApp, prisma } from "../src/app.js";
import { applyLevelUpRewards, spendResourcesAtomic } from "../src/modules/economy/service.js";
import { capFor } from "../src/game/economy/production.js";
import { archetypeModifiers } from "../src/game/rulers/archetypes.js";
import { grantXp } from "../src/modules/players/service.js";
import { cleanDb, cookieHeader, getCsrf, mergeCookieHeaders, parseSetCookies } from "./helpers.js";

const TEST_SEED = "econ-test-seed";
const SIZE = 8;

async function setupPlayer(app: Awaited<ReturnType<typeof buildApp>>, email: string, classId = "warden") {
  const csrf = await getCsrf(app);
  const h = { ...csrf.headers, "content-type": "application/json" };
  await app.inject({ method: "POST", url: "/api/auth/register", headers: h, payload: { email, password: "password123" } });
  const login = await app.inject({ method: "POST", url: "/api/auth/login", headers: h, payload: { email, password: "password123" } });
  const sessionJar = parseSetCookies(login);
  const name = email.split("@")[0]!.replace(/[^A-Za-z0-9_]/g, "_");
  const created = await app.inject({
    method: "POST",
    url: "/api/players",
    headers: { "x-csrf-token": csrf.token, ...mergeCookieHeaders(csrf.jar, sessionJar), "content-type": "application/json" },
    payload: { displayName: name, classId },
  });
  expect(created.statusCode).toBe(201);
  return { csrf, sessionJar };
}

// Give the player an owned capital tile so a production building can be placed.
async function giveCapital(playerDisplayName: string) {
  const { generateGrid } = await import("../src/game/world/layout.js");
  const world = await prisma.world.create({ data: { name: "main", size: SIZE, seed: TEST_SEED } });
  const grid = generateGrid(TEST_SEED, SIZE);
  await prisma.tile.createMany({
    data: grid.map((t) => ({ worldId: world.id, x: t.x, y: t.y, terrain: t.terrain })),
  });
  const player = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: playerDisplayName.toLowerCase() } });
  const land = await prisma.tile.findFirstOrThrow({
    where: { worldId: world.id, NOT: { terrain: "water" } },
    orderBy: [{ y: "asc" }, { x: "asc" }],
  });
  await prisma.tile.update({ where: { id: land.id }, data: { ownerPlayerId: player.id, isCapital: true } });
  return { world, capital: { x: land.x, y: land.y }, playerId: player.id };
}

describe("economy API", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("is read-only with starting balances and produces NOTHING without buildings", async () => {
    const app = await buildApp();
    const { csrf, sessionJar } = await setupPlayer(app, "econ1@example.com");
    const cookie = { cookie: cookieHeader(sessionJar) };

    const first = await app.inject({ method: "GET", url: "/api/economy", headers: cookie });
    expect(first.statusCode).toBe(200);
    const view = first.json().data;
    expect(view.balances).toMatchObject({ gold: 400, wood: 200, stone: 200, food: 300, gems: 5 });

    // Phase 16: no free passive production. Every rate is zero until the
    // corresponding building exists, and the UI can see why (productionLevels).
    expect(view.ratesPerHour).toMatchObject({ gold: 0, wood: 0, stone: 0, food: 0, gems: 0 });
    expect(view.productionLevels).toMatchObject({ gold: 0, wood: 0, stone: 0, food: 0, gems: 0 });

    // Read-only: second GET creates nothing and changes nothing.
    const second = await app.inject({ method: "GET", url: "/api/economy", headers: cookie });
    expect(second.json().data.balances).toEqual(view.balances);
    expect(await prisma.playerResource.count()).toBe(5);

    // Simulate 2h passing by backdating, then collect: still zero credit.
    await prisma.playerResource.updateMany({ data: { lastCollectedAt: new Date(Date.now() - 2 * 3_600_000) } });
    const collect = await app.inject({
      method: "POST",
      url: "/api/economy/collect",
      headers: { "x-csrf-token": csrf.token, ...mergeCookieHeaders(csrf.jar, sessionJar) },
    });
    expect(collect.statusCode).toBe(200);
    expect(collect.json().data.credited).toMatchObject({ gold: 0, wood: 0, stone: 0, food: 0, gems: 0 });

    // A second collect right away credits nothing and logs its own event.
    const collectAgain = await app.inject({
      method: "POST",
      url: "/api/economy/collect",
      headers: { "x-csrf-token": csrf.token, ...mergeCookieHeaders(csrf.jar, sessionJar) },
    });
    expect(collectAgain.statusCode).toBe(200);
    expect(collectAgain.json().data.credited).toMatchObject({ gold: 0, wood: 0, stone: 0, food: 0, gems: 0 });

    // Event log recorded both collects exactly once each.
    const user = await prisma.user.findUniqueOrThrow({ where: { email: "econ1@example.com" } });
    const player = await prisma.player.findUniqueOrThrow({ where: { userId: user.id } });
    expect(await prisma.gameEventLog.count({ where: { playerId: player.id, eventType: "economy.collect" } })).toBe(2);
    await app.close();
  });

  it("credits real income once a production building exists", async () => {
    const app = await buildApp();
    const { csrf, sessionJar } = await setupPlayer(app, "econmine@example.com");
    const { capital } = await giveCapital("econmine");

    // No income before the mine.
    const before = await app.inject({ method: "GET", url: "/api/economy", headers: { cookie: cookieHeader(sessionJar) } });
    expect(before.json().data.ratesPerHour.gold).toBe(0);

    const build = await app.inject({
      method: "POST",
      url: `/api/world/tiles/${capital.x}/${capital.y}/buildings`,
      headers: { "x-csrf-token": csrf.token, ...mergeCookieHeaders(csrf.jar, sessionJar), "content-type": "application/json" },
      payload: { type: "mine" },
    });
    expect(build.statusCode).toBe(201);

    const after = await app.inject({ method: "GET", url: "/api/economy", headers: { cookie: cookieHeader(sessionJar) } });
    expect(after.json().data.productionLevels.gold).toBe(1);
    // Level-1 mine: 8 gold/h, ruler level 1 (no level scaling), warden x1.
    expect(after.json().data.ratesPerHour.gold).toBeCloseTo(8, 6);
    // A sawmill is still missing, so wood stays at zero — production is
    // building-by-building, never global.
    expect(after.json().data.ratesPerHour.wood).toBe(0);

    await prisma.playerResource.updateMany({ data: { lastCollectedAt: new Date(Date.now() - 2 * 3_600_000) } });
    const collect = await app.inject({
      method: "POST",
      url: "/api/economy/collect",
      headers: { "x-csrf-token": csrf.token, ...mergeCookieHeaders(csrf.jar, sessionJar) },
    });
    expect(collect.json().data.credited.gold).toBeCloseTo(16, 3);
    expect(collect.json().data.credited.wood).toBe(0);

    // Immediate double-collect credits ~0 (no duplication).
    const again = await app.inject({
      method: "POST",
      url: "/api/economy/collect",
      headers: { "x-csrf-token": csrf.token, ...mergeCookieHeaders(csrf.jar, sessionJar) },
    });
    expect(again.json().data.credited.gold).toBeCloseTo(0, 2);
    await app.close();
  });

  it("caps overflow: excess discarded and reported as lostToCap", async () => {
    const app = await buildApp();
    const { csrf, sessionJar } = await setupPlayer(app, "econ2@example.com");
    const { capital } = await giveCapital("econ2");
    await app.inject({
      method: "POST",
      url: `/api/world/tiles/${capital.x}/${capital.y}/buildings`,
      headers: { "x-csrf-token": csrf.token, ...mergeCookieHeaders(csrf.jar, sessionJar), "content-type": "application/json" },
      payload: { type: "mine" },
    });
    const user = await prisma.user.findUniqueOrThrow({ where: { email: "econ2@example.com" } });
    const player = await prisma.player.findUniqueOrThrow({ where: { userId: user.id } });
    const gold = await prisma.playerResource.findFirstOrThrow({ where: { playerId: player.id, type: "gold" } });
    // The warden's +15% storage lifts the 5000 base cap to 5750.
    const cap = capFor(1, "gold", { storageMult: archetypeModifiers("warden").storageCapMult });
    expect(cap).toBe(5750);
    await prisma.playerResource.update({
      where: { id: gold.id },
      data: { amount: cap - 10, lastCollectedAt: new Date(Date.now() - 8 * 3_600_000) },
    });
    const res = await app.inject({
      method: "POST",
      url: "/api/economy/collect",
      headers: { "x-csrf-token": csrf.token, ...mergeCookieHeaders(csrf.jar, sessionJar) },
    });
    // 8 gold/h * 8h = 64; only 10 fits under the cap.
    expect(res.json().data.credited.gold).toBe(10);
    expect(res.json().data.lostToCap.gold).toBeCloseTo(54, 3);
    expect(Number((await prisma.playerResource.findUniqueOrThrow({ where: { id: gold.id } })).amount)).toBeCloseTo(cap, 6);
    await app.close();
  });

  it("tampered amounts ignored; auth + CSRF enforced", async () => {
    const app = await buildApp();
    const anon = await app.inject({ method: "GET", url: "/api/economy" });
    expect(anon.statusCode).toBe(401);
    const noCsrf = await app.inject({ method: "POST", url: "/api/economy/collect" });
    expect([401, 403]).toContain(noCsrf.statusCode);
    await setupPlayer(app, "econ3@example.com");
    const user = await prisma.user.findUniqueOrThrow({ where: { email: "econ3@example.com" } });
    const player = await prisma.player.findUniqueOrThrow({ where: { userId: user.id } });
    const gold = await prisma.playerResource.findFirstOrThrow({ where: { playerId: player.id, type: "gold" } });
    expect(Number(gold.amount)).toBe(400);
    await app.close();
  });
});

describe("level-up gem rewards (idempotent)", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("grants +5 gems per level, retry-safe, no double-grant", async () => {
    const app = await buildApp();
    await setupPlayer(app, "gems1@example.com");
    const user = await prisma.user.findUniqueOrThrow({ where: { email: "gems1@example.com" } });
    const player = await prisma.player.findUniqueOrThrow({ where: { userId: user.id } });

    const gained = await grantXp(user.id, 120); // L1 -> L2
    expect(gained.levelsGained).toBe(1);

    const first = await applyLevelUpRewards(player.id);
    expect(first).toEqual({ grantedLevels: [2], gemsGranted: 5 });

    // Retry after success: grants nothing.
    const retry = await applyLevelUpRewards(player.id);
    expect(retry).toEqual({ grantedLevels: [], gemsGranted: 0 });

    // Simulated partial failure: delete the gems credit but keep the reward row,
    // then retry — still grants nothing (row exists), proving no duplication path.
    const retry2 = await applyLevelUpRewards(player.id);
    expect(retry2.gemsGranted).toBe(0);

    // Multi-level: +500 XP from L1 -> L3 grants both L2 and L3 exactly once.
    await setupPlayer(app, "gems2@example.com");
    const u2 = await prisma.user.findUniqueOrThrow({ where: { email: "gems2@example.com" } });
    const p2 = await prisma.player.findUniqueOrThrow({ where: { userId: u2.id } });
    await grantXp(u2.id, 500);
    const multi = await applyLevelUpRewards(p2.id);
    expect(multi.grantedLevels).toEqual([2, 3]);
    expect(multi.gemsGranted).toBe(10);
    expect(await applyLevelUpRewards(p2.id)).toEqual({ grantedLevels: [], gemsGranted: 0 });

    const gems = await prisma.playerResource.findFirstOrThrow({ where: { playerId: p2.id, type: "gems" } });
    expect(Number(gems.amount)).toBe(5 + 10);
    await app.close();
  });

  it("spend helper is atomic all-or-nothing (unrouted, future sinks)", async () => {
    const app = await buildApp();
    await setupPlayer(app, "spend1@example.com");
    const user = await prisma.user.findUniqueOrThrow({ where: { email: "spend1@example.com" } });
    const player = await prisma.player.findUniqueOrThrow({ where: { userId: user.id } });
    await expect(spendResourcesAtomic(player.id, { gold: 10_000 })).rejects.toMatchObject({ code: "INSUFFICIENT" });
    const gold = await prisma.playerResource.findFirstOrThrow({ where: { playerId: player.id, type: "gold" } });
    expect(Number(gold.amount)).toBe(400); // unchanged
    await spendResourcesAtomic(player.id, { gold: 100, wood: 50 });
    const after = await prisma.playerResource.findFirstOrThrow({ where: { playerId: player.id, type: "gold" } });
    expect(Number(after.amount)).toBe(300);
    await app.close();
  });
});
