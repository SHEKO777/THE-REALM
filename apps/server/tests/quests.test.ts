import { beforeEach, describe, expect, it } from "vitest";
import { buildApp, prisma } from "../src/app.js";
import { recordProgress } from "../src/modules/quests/service.js";
import { cleanDb, cookieHeader, getCsrf, mergeCookieHeaders, parseSetCookies } from "./helpers.js";

async function setupPlayer(app: Awaited<ReturnType<typeof buildApp>>, email: string, name: string) {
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

function authHeaders(ctx: { csrf: { token: string; jar: Record<string, string> }; sessionJar: Record<string, string> }) {
  return { "x-csrf-token": ctx.csrf.token, ...mergeCookieHeaders(ctx.csrf.jar, ctx.sessionJar), "content-type": "application/json" };
}

async function setupWorld(app: Awaited<ReturnType<typeof buildApp>>, seedName: string) {
  const { generateGrid } = await import("../src/game/world/layout.js");
  const world = await prisma.world.create({ data: { name: "main", size: 8, seed: seedName } });
  const grid = generateGrid(seedName, 8);
  await prisma.tile.createMany({ data: grid.map((t) => ({ worldId: world.id, x: t.x, y: t.y, terrain: t.terrain })) });
  return world;
}

async function giveCapital(playerDisplayName: string) {
  const player = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: playerDisplayName.toLowerCase() } });
  const world = await prisma.world.findUniqueOrThrow({ where: { name: "main" } });
  const land = await prisma.tile.findFirstOrThrow({ where: { worldId: world.id, NOT: { terrain: "water" } }, orderBy: [{ y: "asc" }, { x: "asc" }] });
  await prisma.tile.update({ where: { id: land.id }, data: { ownerPlayerId: player.id, isCapital: true } });
  return { world, capital: { x: land.x, y: land.y }, playerId: player.id };
}

describe("quests and achievements", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("tracks tutorial progress through real actions and pays XP exactly once", async () => {
    const app = await buildApp();
    const ctx = await setupPlayer(app, "q1@example.com", "QuestLord");
    await setupWorld(app, "quest-seed-1");
    const { capital, playerId } = await giveCapital("QuestLord");
    const cookie = { cookie: cookieHeader(ctx.sessionJar) };
    const H = authHeaders(ctx);

    // Collect -> first_collect progress.
    await app.inject({ method: "POST", url: "/api/economy/collect", headers: { "x-csrf-token": ctx.csrf.token, ...mergeCookieHeaders(ctx.csrf.jar, ctx.sessionJar) } });
    // Build -> first_build progress.
    await app.inject({ method: "POST", url: `/api/world/tiles/${capital.x}/${capital.y}/buildings`, headers: H, payload: { type: "farm" } });
    // Recruit -> first_recruit progress.
    await app.inject({ method: "POST", url: "/api/army/recruit", headers: H, payload: { type: "militia", count: 1 } });

    const list = await app.inject({ method: "GET", url: "/api/quests", headers: cookie });
    expect(list.statusCode).toBe(200);
    const quests = list.json().data.quests as { questId: string; progress: number; completed: boolean; claimed: boolean; id: string | null }[];
    const byId = Object.fromEntries(quests.map((q) => [q.questId, q]));
    expect(byId.first_collect!.completed).toBe(true);
    expect(byId.first_build!.completed).toBe(true);
    expect(byId.first_recruit!.completed).toBe(true);
    expect(byId.first_claim!.completed).toBe(false);

    // Claim all three rewards (120 XP -> level 2 with 20 carry + 5 gems).
    for (const qid of ["first_collect", "first_build", "first_recruit"]) {
      const claim = await app.inject({ method: "POST", url: `/api/quest-progress/${byId[qid]!.id}/claim`, headers: { "x-csrf-token": ctx.csrf.token, ...mergeCookieHeaders(ctx.csrf.jar, ctx.sessionJar) } });
      expect(claim.statusCode).toBe(200);
    }
    const me = await app.inject({ method: "GET", url: "/api/players/me", headers: cookie });
    expect(me.json().data.player).toMatchObject({ level: 2, xp: 20 });
    // Starting purse is 5 gems; +5 for reaching level 2.
    const gems = await prisma.playerResource.findFirstOrThrow({ where: { playerId, type: "gems" } });
    expect(Number(gems.amount)).toBe(5 + 5);

    // Double-claim rejected; gems unchanged.
    const again = await app.inject({ method: "POST", url: `/api/quest-progress/${byId.first_collect!.id}/claim`, headers: { "x-csrf-token": ctx.csrf.token, ...mergeCookieHeaders(ctx.csrf.jar, ctx.sessionJar) } });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe("ALREADY_CLAIMED_REWARD");
    expect(Number((await prisma.playerResource.findFirstOrThrow({ where: { playerId, type: "gems" } })).amount)).toBe(10);

    // Incomplete quest cannot be claimed.
    const incomplete = await app.inject({ method: "POST", url: `/api/quest-progress/${byId.first_claim!.id}/claim`, headers: { "x-csrf-token": ctx.csrf.token, ...mergeCookieHeaders(ctx.csrf.jar, ctx.sessionJar) } });
    expect(incomplete.statusCode).toBe(404); // no progress row exists yet
    await app.close();
  });

  it("reaches level 2 through the tutorial with no purchase step at all", async () => {
    const app = await buildApp();
    const ctx = await setupPlayer(app, "q2@example.com", "LockedLord");
    await setupWorld(app, "quest-seed-2");
    const { capital } = await giveCapital("LockedLord");
    const H = authHeaders(ctx);

    // Find an adjacent land tile — Phase 16: buying it is simply not a thing.
    let target: { x: number; y: number } | null = null;
    const world = await prisma.world.findUniqueOrThrow({ where: { name: "main" } });
    for (let dy = -1; dy <= 1 && !target; dy++) {
      for (let dx = -1; dx <= 1 && !target; dx++) {
        if (!dx && !dy) continue;
        const t = await prisma.tile.findUnique({ where: { worldId_x_y: { worldId: world.id, x: capital.x + dx, y: capital.y + dy } } });
        if (t && !t.ownerPlayerId && t.terrain !== "water" && t.terrain !== "mountain") target = { x: t.x, y: t.y };
      }
    }
    expect(target).toBeTruthy();
    const bought = await app.inject({
      method: "POST",
      url: `/api/world/tiles/${target!.x}/${target!.y}/claim`,
      headers: { "x-csrf-token": ctx.csrf.token, ...mergeCookieHeaders(ctx.csrf.jar, ctx.sessionJar) },
    });
    expect([404, 405]).toContain(bought.statusCode);
    expect((await prisma.tile.findUniqueOrThrow({ where: { worldId_x_y: { worldId: world.id, x: target!.x, y: target!.y } } })).ownerPlayerId).toBeNull();

    // Tutorial path: collect + build + recruit = 120 XP -> level 2.
    await app.inject({ method: "POST", url: "/api/economy/collect", headers: { "x-csrf-token": ctx.csrf.token, ...mergeCookieHeaders(ctx.csrf.jar, ctx.sessionJar) } });
    await app.inject({ method: "POST", url: `/api/world/tiles/${capital.x}/${capital.y}/buildings`, headers: H, payload: { type: "farm" } });
    await app.inject({ method: "POST", url: "/api/army/recruit", headers: H, payload: { type: "militia", count: 1 } });
    const list = await app.inject({ method: "GET", url: "/api/quests", headers: { cookie: cookieHeader(ctx.sessionJar) } });
    const quests = list.json().data.quests as { questId: string; id: string; completed: boolean; xpReward?: number }[];
    for (const q of quests.filter((q) => ["first_collect", "first_build", "first_recruit"].includes(q.questId))) {
      const claim = await app.inject({ method: "POST", url: `/api/quest-progress/${q.id}/claim`, headers: { "x-csrf-token": ctx.csrf.token, ...mergeCookieHeaders(ctx.csrf.jar, ctx.sessionJar) } });
      expect(claim.statusCode).toBe(200);
    }
    const me = await app.inject({ method: "GET", url: "/api/players/me", headers: { cookie: cookieHeader(ctx.sessionJar) } });
    expect(me.json().data.player.level).toBe(2);

    // "Take Ground" keeps its historical id but now waits for a real conquest.
    const takeGround = quests.find((q) => q.questId === "first_claim")!;
    expect(takeGround.completed).toBe(false);
    await app.close();
  });

  it("dailies reset on UTC date change and achievements unlock gems once", async () => {
    const app = await buildApp();
    await setupPlayer(app, "q3@example.com", "DailyLord");
    await setupWorld(app, "quest-seed-3");
    const player = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "dailylord" } });
    const day1 = Date.UTC(2026, 9, 1, 12);
    const day2 = Date.UTC(2026, 9, 2, 12);
    await recordProgress(player.id, "collect", 3, day1);
    const rows1 = await prisma.questProgress.findMany({ where: { playerId: player.id, questId: "daily_collect" } });
    expect(rows1).toHaveLength(1);
    expect(rows1[0]!.progress).toBe(3);
    await recordProgress(player.id, "collect", 3, day2);
    const rows2 = await prisma.questProgress.findMany({ where: { playerId: player.id, questId: "daily_collect" } });
    expect(rows2).toHaveLength(2);

    // Achievement unlock: give 10 tiles, record a claim event, expect gems +15 once.
    const world = await prisma.world.findUniqueOrThrow({ where: { name: "main" } });
    const free = await prisma.tile.findMany({ where: { worldId: world.id, ownerPlayerId: null, NOT: { terrain: "water" } }, take: 10 });
    expect(free.length).toBeGreaterThanOrEqual(10);
    for (const t of free.slice(0, 10)) {
      await prisma.tile.update({ where: { id: t.id }, data: { ownerPlayerId: player.id } });
    }
    const gemsBefore = Number((await prisma.playerResource.findFirstOrThrow({ where: { playerId: player.id, type: "gems" } })).amount);
    await recordProgress(player.id, "claim", 1);
    expect(await prisma.playerAchievement.findMany({ where: { playerId: player.id, achievementId: "landowner_10" } })).toHaveLength(1);
    expect(Number((await prisma.playerResource.findFirstOrThrow({ where: { playerId: player.id, type: "gems" } })).amount)).toBe(gemsBefore + 15);
    // Retry grants nothing more.
    await recordProgress(player.id, "claim", 1);
    expect(Number((await prisma.playerResource.findFirstOrThrow({ where: { playerId: player.id, type: "gems" } })).amount)).toBe(gemsBefore + 15);
    await app.close();
  });
});
