import { beforeEach, describe, expect, it } from "vitest";
import { buildApp, prisma } from "../src/app.js";
import { cleanDb, getCsrf, mergeCookieHeaders, parseSetCookies } from "./helpers.js";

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

function H(ctx: Ctx, extra: Record<string, string> = {}) {
  return { "x-csrf-token": ctx.csrf.token, ...mergeCookieHeaders(ctx.csrf.jar, ctx.sessionJar), ...extra };
}

async function makeAdmin(email: string) {
  await prisma.user.update({ where: { email }, data: { role: "ADMIN" } });
}

describe("admin", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("rejects non-admins on every admin route, even with valid CSRF", async () => {
    const app = await buildApp();
    const ctx = await setupPlayer(app, "u1@example.com", "OrdinaryJoe");
    const urls: [string, string][] = [
      ["GET", "/api/admin/overview"],
      ["GET", "/api/admin/players"],
      ["GET", "/api/admin/audit"],
      ["POST", "/api/admin/grant"],
      ["POST", "/api/admin/role"],
      ["POST", "/api/admin/events"],
    ];
    for (const [method, url] of urls) {
      const res = await app.inject({
        method, url,
        headers: { ...H(ctx), ...(method === "POST" ? { "content-type": "application/json" } : {}) },
        ...(method === "POST" ? { payload: {} } : {}),
      });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe("FORBIDDEN");
    }
    expect((await app.inject({ method: "GET", url: "/api/admin/overview" })).statusCode).toBe(401);
    await app.close();
  });

  it("admin manages players, grants, roles, events with full audit", async () => {
    const app = await buildApp();
    const admin = await setupPlayer(app, "ad@example.com", "AdminAlice");
    const user = await setupPlayer(app, "u2@example.com", "RegularBob");
    await makeAdmin("ad@example.com");
    const AH = (extra: Record<string, string> = {}) => H(admin, { "content-type": "application/json", ...extra });

    const overview = await app.inject({ method: "GET", url: "/api/admin/overview", headers: H(admin) });
    expect(overview.statusCode).toBe(200);
    expect(overview.json().data).toMatchObject({ users: 2, players: 2 });

    const search = await app.inject({ method: "GET", url: "/api/admin/players?q=regularbob", headers: H(admin) });
    expect(search.json().data.entries.map((e: { displayName: string }) => e.displayName)).toEqual(["RegularBob"]);
    expect(search.json().data.entries[0]).not.toHaveProperty("passwordHash");

    const grant = await app.inject({
      method: "POST", url: "/api/admin/grant", headers: AH(),
      payload: { displayName: "RegularBob", resource: "gold", amount: 1000 },
    });
    expect(grant.statusCode).toBe(200);
    const bob = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "regularbob" } });
    // Starting 400 + 1000 grant.
    expect(Number((await prisma.playerResource.findFirstOrThrow({ where: { playerId: bob.id, type: "gold" } })).amount)).toBe(1400);

    // Promote then verify; self-demote blocked.
    const role = await app.inject({
      method: "POST", url: "/api/admin/role", headers: AH(),
      payload: { displayName: "RegularBob", role: "ADMIN" },
    });
    expect(role.statusCode).toBe(200);
    expect((await prisma.user.findFirstOrThrow({ where: { email: "u2@example.com" } })).role).toBe("ADMIN");
    const selfDemote = await app.inject({
      method: "POST", url: "/api/admin/role", headers: AH(),
      payload: { displayName: "AdminAlice", role: "USER" },
    });
    expect(selfDemote.json().error.code).toBe("SELF_ROLE");

    // Spawn event creates boss; audit trail complete.
    const event = await app.inject({
      method: "POST", url: "/api/admin/events", headers: AH(),
      payload: { name: "Test Siege", durationHours: 24 },
    });
    expect(event.statusCode).toBe(200);
    expect(await prisma.worldBoss.count({ where: { status: "ACTIVE" } })).toBe(1);

    const audit = await app.inject({ method: "GET", url: "/api/admin/audit", headers: H(admin) });
    const actions = audit.json().data.entries.map((e: { action: string }) => e.action);
    expect(actions).toContain("resources.granted");
    expect(actions).toContain("role.changed");
    expect(actions).toContain("event.spawned");

    // Bob (now admin) passes; reverse: demote Bob, verify 403 again.
    await app.inject({ method: "POST", url: "/api/admin/role", headers: AH(), payload: { displayName: "RegularBob", role: "USER" } });
    const userHeaders = H(user);
    expect((await app.inject({ method: "GET", url: "/api/admin/overview", headers: userHeaders })).statusCode).toBe(403);
    await app.close();
  });

  it("validates grant input", async () => {
    const app = await buildApp();
    const admin = await setupPlayer(app, "ad2@example.com", "AdminTwo");
    await makeAdmin("ad2@example.com");
    const AH = () => H(admin, { "content-type": "application/json" });
    const badRes = await app.inject({ method: "POST", url: "/api/admin/grant", headers: AH(), payload: { displayName: "Nobody", resource: "gold", amount: 10 } });
    expect(badRes.json().error.code).toBe("NOT_FOUND");
    const badAmt = await app.inject({ method: "POST", url: "/api/admin/grant", headers: AH(), payload: { displayName: "AdminTwo", resource: "gold", amount: -5 } });
    expect(badAmt.statusCode).toBe(400);
    await app.close();
  });
});
