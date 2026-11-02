import { beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { grantXp } from "../src/modules/players/service.js";
import { cleanDb, cookieHeader, getCsrf, mergeCookieHeaders, parseSetCookies } from "./helpers.js";

async function registerUser(app: Awaited<ReturnType<typeof buildApp>>, email: string, password = "password123") {
  const csrf = await getCsrf(app);
  const h = { ...csrf.headers, "content-type": "application/json" };
  await app.inject({ method: "POST", url: "/api/auth/register", headers: h, payload: { email, password } });
  const login = await app.inject({ method: "POST", url: "/api/auth/login", headers: h, payload: { email, password } });
  return { csrf, sessionJar: parseSetCookies(login) };
}

describe("POST /api/players + GET /api/players/me", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("creates L1/0 character with server-derived stats; second create rejected", async () => {
    const app = await buildApp();
    const { csrf, sessionJar } = await registerUser(app, "p1@example.com");
    const auth = { "x-csrf-token": csrf.token, ...mergeCookieHeaders(csrf.jar, sessionJar), "content-type": "application/json" };

    const res = await app.inject({
      method: "POST",
      url: "/api/players",
      headers: auth,
      payload: { displayName: "Aragorn_99", classId: "warden" },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json().data as {
      player: { displayName: string; classId: string; level: number; xp: number };
      stats: { attack: number; defense: number; vitality: number; power: number };
      xpNext: number;
    };
    expect(body.player).toMatchObject({ displayName: "Aragorn_99", classId: "warden", level: 1, xp: 0 });
    // Warden (former "Knight" role) base stats are server-derived, not client-supplied.
    expect(body.stats).toMatchObject({ attack: 8, defense: 11, vitality: 12, power: 31 });
    expect(body.xpNext).toBe(100);

    const again = await app.inject({
      method: "POST",
      url: "/api/players",
      headers: auth,
      payload: { displayName: "SomeoneElse", classId: "warlord" },
    });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe("PLAYER_EXISTS");

    const me = await app.inject({
      method: "GET",
      url: "/api/players/me",
      headers: { cookie: cookieHeader(sessionJar) },
    });
    expect(me.statusCode).toBe(200);
    await app.close();
  });

  it("rejects duplicate names case-insensitively, bad classes, reserved names", async () => {
    const app = await buildApp();
    const a = await registerUser(app, "pa@example.com");
    const b = await registerUser(app, "pb@example.com");
    const authA = { "x-csrf-token": a.csrf.token, ...mergeCookieHeaders(a.csrf.jar, a.sessionJar), "content-type": "application/json" };
    const authB = { "x-csrf-token": b.csrf.token, ...mergeCookieHeaders(b.csrf.jar, b.sessionJar), "content-type": "application/json" };

    const first = await app.inject({
      method: "POST",
      url: "/api/players",
      headers: authA,
      payload: { displayName: "ShadowFox", classId: "ranger" },
    });
    expect(first.statusCode).toBe(201);

    const dup = await app.inject({
      method: "POST",
      url: "/api/players",
      headers: authB,
      payload: { displayName: "shadowfox", classId: "warlord" },
    });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe("NAME_TAKEN");

    const badClass = await app.inject({
      method: "POST",
      url: "/api/players",
      headers: authB,
      payload: { displayName: "UniqueName1", classId: "paladin" },
    });
    expect(badClass.statusCode).toBe(400);

    const reserved = await app.inject({
      method: "POST",
      url: "/api/players",
      headers: authB,
      payload: { displayName: "Admin", classId: "warlord" },
    });
    expect(reserved.statusCode).toBe(400);

    const leadingDigit = await app.inject({
      method: "POST",
      url: "/api/players",
      headers: authB,
      payload: { displayName: "9lives", classId: "warlord" },
    });
    expect(leadingDigit.statusCode).toBe(400);
    await app.close();
  });

  it("ignores client-submitted stats/level/xp and hides email in public profile", async () => {
    const app = await buildApp();
    const { csrf, sessionJar } = await registerUser(app, "pc@example.com");
    const auth = { "x-csrf-token": csrf.token, ...mergeCookieHeaders(csrf.jar, sessionJar), "content-type": "application/json" };

    const res = await app.inject({
      method: "POST",
      url: "/api/players",
      headers: auth,
      payload: { displayName: "HonestAbe", classId: "steward", level: 99, xp: 9999, attack: 999, power: 9999 },
    });
    expect(res.statusCode).toBe(201);
    const data = res.json().data;
    expect(data.player.level).toBe(1);
    expect(data.stats.power).toBe(7 + 8 + 10);

    const pub = await app.inject({
      method: "GET",
      url: `/api/players/${data.player.id}`,
      headers: { cookie: cookieHeader(sessionJar) },
    });
    expect(pub.statusCode).toBe(200);
    expect(pub.json().data).not.toHaveProperty("email");
    expect(pub.json().data).toMatchObject({ displayName: "HonestAbe", level: 1 });
    await app.close();
  });

  it("grantXp carries remainder into next level with fresh stats (server-internal)", async () => {
    const app = await buildApp();
    const { csrf, sessionJar } = await registerUser(app, "px@example.com");
    const auth = { "x-csrf-token": csrf.token, ...mergeCookieHeaders(csrf.jar, sessionJar), "content-type": "application/json" };
    const created = await app.inject({
      method: "POST",
      url: "/api/players",
      headers: auth,
      payload: { displayName: "XpTester", classId: "warden" },
    });
    expect(created.statusCode).toBe(201);
    const { prisma } = await import("../src/app.js");
    const user = await prisma.user.findUniqueOrThrow({ where: { email: "px@example.com" } });
    const next = await grantXp(user.id, 120);
    expect(next).toMatchObject({ level: 2, xp: 20, levelsGained: 1 });
    const me = await app.inject({
      method: "GET",
      url: "/api/players/me",
      headers: { cookie: cookieHeader(sessionJar) },
    });
    expect(me.json().data.player).toMatchObject({ level: 2, xp: 20 });
    expect(me.json().data.xpNext).toBe(282);
    await app.close();
  });

  it("requires auth and CSRF", async () => {
    const app = await buildApp();
    const anon = await app.inject({ method: "GET", url: "/api/players/me" });
    expect(anon.statusCode).toBe(401);
    const noCsrf = await app.inject({
      method: "POST",
      url: "/api/players",
      headers: { "content-type": "application/json" },
      payload: { displayName: "NoCsrf", classId: "warden" },
    });
    expect([401, 403]).toContain(noCsrf.statusCode);
    await app.close();
  });

  it("a retried creation after success changes nothing: still exactly one character", async () => {
    // The reported registration loop: the first POST succeeds, the client gets
    // confused and submits again, and the retry must neither duplicate anything
    // nor destroy the character that already exists.
    const app = await buildApp();
    const { csrf, sessionJar } = await registerUser(app, "retry@example.com");
    const auth = { "x-csrf-token": csrf.token, ...mergeCookieHeaders(csrf.jar, sessionJar), "content-type": "application/json" };
    const { prisma } = await import("../src/app.js");
    const { STARTING_BALANCES } = await import("../src/game/economy/config.js");
    const resourceKinds = Object.keys(STARTING_BALANCES).length;

    const first = await app.inject({
      method: "POST",
      url: "/api/players",
      headers: auth,
      payload: { displayName: "RetryHero", classId: "warden" },
    });
    expect(first.statusCode).toBe(201);
    const playerId = (first.json().data as { player: { id: string } }).player.id;

    // Duplicate submission with the same name...
    const same = await app.inject({
      method: "POST",
      url: "/api/players",
      headers: auth,
      payload: { displayName: "RetryHero", classId: "warden" },
    });
    expect(same.statusCode).toBe(409);
    expect(same.json().error.code).toBe("PLAYER_EXISTS");

    // ...and with a different name: still one character per account, and the
    // original character (name, archetype, seat) is untouched.
    const other = await app.inject({
      method: "POST",
      url: "/api/players",
      headers: auth,
      payload: { displayName: "RetryHeroTwo", classId: "warlord" },
    });
    expect(other.statusCode).toBe(409);
    expect(other.json().error.code).toBe("PLAYER_EXISTS");

    const user = await prisma.user.findUniqueOrThrow({ where: { email: "retry@example.com" } });
    expect(await prisma.player.count({ where: { userId: user.id } })).toBe(1);
    expect(await prisma.playerStats.count({ where: { playerId } })).toBe(1);
    expect(await prisma.playerResource.count({ where: { playerId } })).toBe(resourceKinds);
    expect(await prisma.tile.count({ where: { ownerPlayerId: playerId, isCapital: true } })).toBeLessThanOrEqual(1);
    const kept = await prisma.player.findUniqueOrThrow({ where: { id: playerId } });
    expect(kept.displayName).toBe("RetryHero");
    expect(kept.classId).toBe("warden");

    // The stranded client recovers through the read path, not another create.
    const me = await app.inject({
      method: "GET",
      url: "/api/players/me",
      headers: { cookie: cookieHeader(sessionJar) },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().data.player).toMatchObject({ id: playerId, displayName: "RetryHero" });
    await app.close();
  });

  it("a name-taken failure leaves no partial character behind", async () => {
    const app = await buildApp();
    const a = await registerUser(app, "taken-a@example.com");
    const b = await registerUser(app, "taken-b@example.com");
    const authB = { "x-csrf-token": b.csrf.token, ...mergeCookieHeaders(b.csrf.jar, b.sessionJar), "content-type": "application/json" };
    const { prisma } = await import("../src/app.js");

    const first = await app.inject({
      method: "POST",
      url: "/api/players",
      headers: { "x-csrf-token": a.csrf.token, ...mergeCookieHeaders(a.csrf.jar, a.sessionJar), "content-type": "application/json" },
      payload: { displayName: "UniqueName", classId: "ranger" },
    });
    expect(first.statusCode).toBe(201);

    const dup = await app.inject({
      method: "POST",
      url: "/api/players",
      headers: authB,
      payload: { displayName: "uniquename", classId: "warlord" },
    });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe("NAME_TAKEN");

    // The failed account owns nothing: no player, and therefore no stats,
    // resources, tiles, or army rows that could haunt a later retry.
    const userB = await prisma.user.findUniqueOrThrow({ where: { email: "taken-b@example.com" } });
    expect(await prisma.player.findUnique({ where: { userId: userB.id } })).toBeNull();
    await app.close();
  });
});
