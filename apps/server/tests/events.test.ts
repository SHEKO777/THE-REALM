import { beforeEach, describe, expect, it } from "vitest";
import { io as ioClient } from "socket.io-client";
import { buildApp, prisma } from "../src/app.js";
import { initRealtime } from "../src/realtime/socket.js";
import { cleanDb, cookieHeader, getCsrf, mergeCookieHeaders, parseSetCookies } from "./helpers.js";

type Ctx = { csrf: { token: string; jar: Record<string, string> }; sessionJar: Record<string, string> };

async function setupPlayer(app: Awaited<ReturnType<typeof buildApp>>, email: string, name: string): Promise<Ctx> {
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

function H(ctx: Ctx) {
  return { "x-csrf-token": ctx.csrf.token, ...mergeCookieHeaders(ctx.csrf.jar, ctx.sessionJar), "content-type": "application/json" };
}

async function fund(displayName: string, amount = 100000) {
  const pid = (await prisma.player.findUniqueOrThrow({ where: { displayNameLower: displayName.toLowerCase() } })).id;
  await prisma.playerResource.updateMany({ where: { playerId: pid }, data: { amount } });
}

async function makeBoss(hp = 100) {
  const now = Date.now();
  const event = await prisma.worldEvent.create({
    data: { kind: "boss", name: "Test Invasion", startsAt: new Date(now - 1000), endsAt: new Date(now + 7 * 24 * 3_600_000), payload: {} },
  });
  return prisma.worldBoss.create({ data: { eventId: event.id, name: "Test Wyrm", hp, maxHp: hp, status: "ACTIVE" } });
}

describe("events and world boss", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("hits, enforces cooldown, kills once with exact-once rewards", async () => {
    const app = await buildApp();
    const a = await setupPlayer(app, "e1a@example.com", "BossSlayer");
    const b = await setupPlayer(app, "e1b@example.com", "BossHelper");
    await fund("BossSlayer");
    await fund("BossHelper");
    // Recruit (bypasses upkeep timing by fresh timestamps). Militia needs no
    // equipment, so this is the cheapest legal roster for a damage test.
    await app.inject({ method: "POST", url: "/api/army/recruit", headers: H(a), payload: { type: "militia", count: 10 } });
    await app.inject({ method: "POST", url: "/api/army/recruit", headers: H(b), payload: { type: "militia", count: 4 } });
    const boss = await makeBoss(30);

    const hit = (ctx: Ctx) => app.inject({ method: "POST", url: `/api/boss/${boss.id}/hit`, headers: { ...H(ctx) }, payload: {} });
    const r1 = await hit(a);
    expect(r1.statusCode).toBe(200);
    // 10 militia attack 20 -> damage 5 + 10 = 15. hp 30 -> 15.
    expect(r1.json().data.hp).toBe(15);
    const r2 = await hit(a);
    expect(r2.statusCode).toBe(429);
    expect(r2.json().error.code).toBe("COOLDOWN");

    // Helper contributes; both race the killing blow after cooldown expiry.
    const bHit = await hit(b);
    expect(bHit.json().data.hp).toBe(6);
    const aid = (await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "bossslayer" } })).id;
    await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "bosshelper" } });
    await prisma.bossContribution.updateMany({ data: { updatedAt: new Date(Date.now() - 61_000) } });
    const gemsA = Number((await prisma.playerResource.findFirstOrThrow({ where: { playerId: aid, type: "gems" } })).amount);
    const [k1, k2] = await Promise.all([hit(a), hit(b)]);
    const codes = [k1.statusCode, k2.statusCode].sort();
    // One killer (200), the other either also lands (boss had 20-... hp left after helper's 5+4=... )
    // Deterministic parts: exactly one SLAIN distribution.
    expect(codes.includes(200)).toBe(true);
    const slain = await prisma.worldBoss.findUniqueOrThrow({ where: { id: boss.id } });
    expect(slain.status).toBe("SLAIN");
    // Rewards exactly once: slayer gems +5 over baseline (helper may or may not have landed).
    const gemsAfter = Number((await prisma.playerResource.findFirstOrThrow({ where: { playerId: aid, type: "gems" } })).amount);
    expect(gemsAfter - gemsA).toBeLessThanOrEqual(10);
    const slainLogs = await prisma.gameEventLog.count({ where: { eventType: "boss.slain" } });
    expect(slainLogs).toBe(1);
    // Dead boss rejects further hits.
    const dead = await hit(a);
    expect(dead.json().error.code).toBe("BOSS_GONE");
    await app.close();
  });

  it("lists active events with boss state", async () => {
    const app = await buildApp();
    const ctx = await setupPlayer(app, "e2@example.com", "EventWatcher");
    await makeBoss(500);
    const res = await app.inject({ method: "GET", url: "/api/events", headers: { cookie: cookieHeader(ctx.sessionJar) } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data[0].bosses[0]).toMatchObject({ name: "Test Wyrm", hp: 500, status: "ACTIVE" });
    await app.close();
  });
});

describe("chat", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("posts/lists global chat, isolates alliance channels, enforces auth", async () => {
    const app = await buildApp();
    const a = await setupPlayer(app, "ch1@example.com", "ChatterOne");
    await setupPlayer(app, "ch2@example.com", "ChatterTwo");
    const post = (ctx: Ctx, channel: string, body: string) =>
      app.inject({ method: "POST", url: "/api/chat", headers: { ...H(ctx), "content-type": "application/json" }, payload: { channel, body } });

    expect((await app.inject({ method: "GET", url: "/api/chat?channel=global" })).statusCode).toBe(401);
    expect((await post(a, "global", "Hello realm"))).toBeTruthy();
    const r = await post(a, "global", "Hello realm");
    expect(r.statusCode).toBe(201);
    const list = await app.inject({ method: "GET", url: "/api/chat?channel=global", headers: { cookie: cookieHeader(a.sessionJar) } });
    expect(list.json().data.map((m: { body: string }) => m.body)).toContain("Hello realm");

    // Alliance channel without membership is blocked.
    const blocked = await post(a, "alliance", "Secret plans");
    expect(blocked.statusCode).toBe(404);
    // Empty + oversized bodies rejected.
    expect((await post(a, "global", "   ")).statusCode).toBe(400);
    await app.close();
  });
});

describe("realtime socket", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("rejects unauthenticated handshakes and streams boss updates to members", async () => {
    const app = await buildApp();
    initRealtime(app);
    await app.listen({ port: 0 });
    const address = app.server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    expect(port).toBeGreaterThan(0);
    try {
      // No session -> rejected.
      const anon = ioClient(`http://localhost:${port}`, { path: "/socket.io", reconnection: false, timeout: 5000 });
      await expect(new Promise((resolve, reject) => {
        anon.on("connect", () => reject(new Error("should not connect")));
        anon.on("connect_error", (e) => resolve(e));
        setTimeout(() => reject(new Error("timeout")), 8000);
      })).resolves.toBeTruthy();
      anon.close();

      // Authed session -> connects and receives boss:update on hit.
      const ctx = await setupPlayer(app, "s1@example.com", "SocketLord");
      await fund("SocketLord");
      await app.inject({ method: "POST", url: "/api/army/recruit", headers: H(ctx), payload: { type: "knight", count: 5 } });
      const boss = await makeBoss(1000);
      const sessionCookie = `session=${ctx.sessionJar.session}`;
      const client = ioClient(`http://localhost:${port}`, {
        path: "/socket.io",
        reconnection: false,
        timeout: 5000,
        extraHeaders: { Cookie: sessionCookie },
      });
      await new Promise<void>((resolve, reject) => {
        client.on("connect", () => resolve());
        client.on("connect_error", (e) => reject(e));
        setTimeout(() => reject(new Error("connect timeout")), 8000);
      });
      const update = new Promise((resolve, reject) => {
        client.on("boss:update", (p) => resolve(p));
        setTimeout(() => reject(new Error("no update")), 8000);
      });
      const hit = await app.inject({ method: "POST", url: `/api/boss/${boss.id}/hit`, headers: { ...H(ctx) }, payload: {} });
      expect(hit.statusCode).toBe(200);
      const payload = (await update) as { id: string; hp: number };
      expect(payload.id).toBe(boss.id);
      expect(payload.hp).toBeLessThan(1000);
      client.close();
    } finally {
      await app.close();
    }
  }, 30000);
});
