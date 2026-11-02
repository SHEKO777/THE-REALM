import { beforeEach, describe, expect, it } from "vitest";
import { buildApp, prisma } from "../src/app.js";
import { resolveDueAttacks } from "../src/modules/combat/service.js";
import { grantXp } from "../src/modules/players/service.js";
import { applyLevelUpRewards } from "../src/modules/economy/service.js";
import { cleanDb, cookieHeader, getCsrf, mergeCookieHeaders, parseSetCookies } from "./helpers.js";

type Ctx = { csrf: { token: string; jar: Record<string, string> }; sessionJar: Record<string, string> };

async function register(app: Awaited<ReturnType<typeof buildApp>>, email: string, name: string): Promise<Ctx> {
  const csrf = await getCsrf(app);
  const h = { ...csrf.headers, "content-type": "application/json" };
  await app.inject({ method: "POST", url: "/api/auth/register", headers: h, payload: { email, password: "password123" } });
  const login = await app.inject({ method: "POST", url: "/api/auth/login", headers: h, payload: { email, password: "password123" } });
  const sessionJar = parseSetCookies(login);
  const auth = { "x-csrf-token": csrf.token, ...mergeCookieHeaders(csrf.jar, sessionJar), "content-type": "application/json" };
  const created = await app.inject({ method: "POST", url: "/api/players", headers: auth, payload: { displayName: name, classId: "warden" } });
  expect(created.statusCode).toBe(201);
  return { csrf, sessionJar };
}

function H(ctx: Ctx, json = true) {
  return {
    "x-csrf-token": ctx.csrf.token,
    ...mergeCookieHeaders(ctx.csrf.jar, ctx.sessionJar),
    ...(json ? { "content-type": "application/json" } : {}),
  };
}

describe("end-to-end game flow", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("register to boss, chat, alliance, admin in one journey", async () => {
    const app = await buildApp();
    // Auth + character.
    const a = await register(app, "journey@example.com", "JourneyHero");
    const me = await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: cookieHeader(a.sessionJar) } });
    expect(me.statusCode).toBe(200);

    // Economy view + collect.
    expect((await app.inject({ method: "GET", url: "/api/economy", headers: { cookie: cookieHeader(a.sessionJar) } })).statusCode).toBe(200);
    expect((await app.inject({ method: "POST", url: "/api/economy/collect", headers: H(a, false) })).statusCode).toBe(200);

    // World + capital via seed helper pattern.
    const { generateGrid } = await import("../src/game/world/layout.js");
    const world = await prisma.world.create({ data: { name: "main", size: 8, seed: "e2e-seed" } });
    await prisma.tile.createMany({ data: generateGrid("e2e-seed", 8).map((t) => ({ worldId: world.id, x: t.x, y: t.y, terrain: t.terrain })) });
    const hero = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "journeyhero" } });
    const land = await prisma.tile.findFirstOrThrow({ where: { worldId: world.id, NOT: { terrain: "water" } }, orderBy: [{ y: "asc" }, { x: "asc" }] });
    await prisma.tile.update({ where: { id: land.id }, data: { ownerPlayerId: hero.id, isCapital: true } });
    const meta = await app.inject({ method: "GET", url: "/api/world", headers: { cookie: cookieHeader(a.sessionJar) } });
    expect(meta.json().data.myCapital).toMatchObject({ x: land.x, y: land.y });

    // Level up through the real quest path (collect/build/recruit already done above).
    await app.inject({ method: "POST", url: `/api/world/tiles/${land.x}/${land.y}/buildings`, headers: { ...H(a) }, payload: { type: "farm" } });
    await app.inject({ method: "POST", url: "/api/army/recruit", headers: { ...H(a) }, payload: { type: "militia", count: 5 } });
    const quests = (await app.inject({ method: "GET", url: "/api/quests", headers: { cookie: cookieHeader(a.sessionJar) } })).json().data.quests;
    for (const q of quests.filter((q: { questId: string }) => ["first_collect", "first_build", "first_recruit"].includes(q.questId))) {
      await app.inject({ method: "POST", url: `/api/quest-progress/${q.id}/claim`, headers: { ...H(a, false) } });
    }
    // Direct XP top-up only if tutorial fell short (documents the L2 gate end state).
    const afterQuests = await prisma.player.findUniqueOrThrow({ where: { id: hero.id } });
    if (afterQuests.level < 2) {
      await grantXp(hero.userId, 100);
      await applyLevelUpRewards(hero.id);
    }

    // Conquer an adjacent tile the military way: no purchase route exists.
    let target: { x: number; y: number } | null = null;
    for (let dy = -1; dy <= 1 && !target; dy++) {
      for (let dx = -1; dx <= 1 && !target; dx++) {
        if (!dx && !dy) continue;
        const t = await prisma.tile.findUnique({ where: { worldId_x_y: { worldId: world.id, x: land.x + dx, y: land.y + dy } } });
        if (t && !t.ownerPlayerId && t.terrain !== "water" && t.terrain !== "mountain") target = { x: t.x, y: t.y };
      }
    }
    expect(target).toBeTruthy();

    // Buying land is gone: the endpoint no longer exists at all.
    const bought = await app.inject({ method: "POST", url: `/api/world/tiles/${target!.x}/${target!.y}/claim`, headers: { ...H(a, false) } });
    expect([404, 405]).toContain(bought.statusCode);

    // Attack it instead, force resolution, inspect report.
    const heroId = (await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "journeyhero" } })).id;
    await prisma.playerResource.updateMany({ where: { playerId: heroId }, data: { amount: 100000 } });
    await app.inject({ method: "POST", url: "/api/army/recruit", headers: { ...H(a) }, payload: { type: "militia", count: 10 } });
    const launch = await app.inject({
      method: "POST", url: "/api/attacks", headers: { ...H(a) },
      payload: { fromX: land.x, fromY: land.y, toX: target!.x, toY: target!.y, units: { militia: 8 } },
    });
    expect(launch.statusCode).toBe(201);
    const attackId = launch.json().data.id as string;
    await prisma.attack.update({ where: { id: attackId }, data: { arrivesAt: new Date(Date.now() - 1000) } });
    expect((await resolveDueAttacks()).resolved).toBe(1);
    const battles = await app.inject({ method: "GET", url: "/api/attacks", headers: { cookie: cookieHeader(a.sessionJar) } });
    expect(battles.json().data[0]).toMatchObject({ id: attackId, status: "RESOLVED" });
    expect(battles.json().data[0].result).toHaveProperty("attackerWins");
    expect(battles.json().data[0].result.conquered).toBe(true);
    expect((await prisma.tile.findUniqueOrThrow({ where: { worldId_x_y: { worldId: world.id, x: target!.x, y: target!.y } } })).ownerPlayerId).toBe(heroId);

    // Rankings show the hero; market craft+list; alliance create.
    const rank = await app.inject({ method: "GET", url: "/api/rankings?by=power", headers: { cookie: cookieHeader(a.sessionJar) } });
    expect(rank.json().data.entries.map((e: { displayName: string }) => e.displayName)).toContain("JourneyHero");
    const crafted = await app.inject({ method: "POST", url: "/api/items/craft", headers: { ...H(a) }, payload: { itemId: "iron_sword" } });
    expect(crafted.statusCode).toBe(201);
    const listed = await app.inject({
      method: "POST", url: "/api/market", headers: { ...H(a) },
      payload: { inventoryItemId: crafted.json().data.id, priceGold: 999 },
    });
    expect(listed.statusCode).toBe(201);
    const alliance = await app.inject({
      method: "POST", url: "/api/alliance", headers: { ...H(a) }, payload: { name: "Journey Guild", tag: "JRNY" },
    });
    expect(alliance.statusCode).toBe(201);

    // Boss: spawn directly, hit, chat round-trip.
    const now = Date.now();
    const event = await prisma.worldEvent.create({
      data: { kind: "boss", name: "E2E Boss", startsAt: new Date(now - 1000), endsAt: new Date(now + 86400000), payload: {} },
    });
    const boss = await prisma.worldBoss.create({ data: { eventId: event.id, name: "E2E Wyrm", hp: 500, maxHp: 500, status: "ACTIVE" } });
    const hit = await app.inject({ method: "POST", url: `/api/boss/${boss.id}/hit`, headers: { ...H(a) }, payload: {} });
    expect(hit.statusCode).toBe(200);
    const chat = await app.inject({ method: "POST", url: "/api/chat", headers: { ...H(a) }, payload: { channel: "global", body: "Hello E2E" } });
    expect(chat.statusCode).toBe(201);

    // Admin: promote via DB, exercise protected endpoints.
    await prisma.user.update({ where: { email: "journey@example.com" }, data: { role: "ADMIN" } });
    const overview = await app.inject({ method: "GET", url: "/api/admin/overview", headers: { cookie: cookieHeader(a.sessionJar) } });
    expect(overview.statusCode).toBe(200);
    expect(overview.json().data.players).toBe(1);

    // Reload persistence: world meta + economy still consistent.
    const meta2 = await app.inject({ method: "GET", url: "/api/world", headers: { cookie: cookieHeader(a.sessionJar) } });
    expect(meta2.json().data.tileCount).toBe(64);
    await app.close();
  }, 60000);
});
