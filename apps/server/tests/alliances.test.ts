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

describe("alliances", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("creates, invites, accepts, and lists members", async () => {
    const app = await buildApp();
    const leader = await setupPlayer(app, "al1@example.com", "AlliLeader");
    const member = await setupPlayer(app, "al2@example.com", "AlliMember");

    const created = await app.inject({
      method: "POST", url: "/api/alliance",
      headers: { ...H(leader), "content-type": "application/json" }, payload: { name: "Iron Pact", tag: "IRON" },
    });
    expect(created.statusCode).toBe(201);

    // Duplicate membership blocked.
    const again = await app.inject({
      method: "POST", url: "/api/alliance",
      headers: { ...H(leader), "content-type": "application/json" }, payload: { name: "Other", tag: "OTH" },
    });
    expect(again.json().error.code).toBe("ALREADY_MEMBER");

    const invited = await app.inject({
      method: "POST", url: "/api/alliance/invite",
      headers: { ...H(leader), "content-type": "application/json" }, payload: { displayName: "AlliMember" },
    });
    expect(invited.statusCode).toBe(200);
    const inviteId = invited.json().data.id as string;

    const view = await app.inject({ method: "GET", url: "/api/alliance", headers: { cookie: `session=${member.sessionJar.session}` } });
    expect(view.json().data.invites).toHaveLength(1);

    const accepted = await app.inject({ method: "POST", url: `/api/alliance/invites/${inviteId}/accept`, headers: H(member) });
    expect(accepted.statusCode).toBe(200);

    const full = await app.inject({ method: "GET", url: "/api/alliance", headers: { cookie: `session=${leader.sessionJar.session}` } });
    expect(full.json().data.alliance.members).toHaveLength(2);

    // Double accept rejected.
    const dbl = await app.inject({ method: "POST", url: `/api/alliance/invites/${inviteId}/accept`, headers: H(member) });
    expect(dbl.json().error.code).toBe("INVITE_INVALID");
    await app.close();
  });

  it("enforces roles: kick, promote, transfer, leave, disband", async () => {
    const app = await buildApp();
    const leader = await setupPlayer(app, "al3@example.com", "PactLeader");
    const officer = await setupPlayer(app, "al4@example.com", "PactOfficer");
    const pleb = await setupPlayer(app, "al5@example.com", "PactPleb");
    const mk = (ctx: Ctx, payload: unknown, url = "/api/alliance") => app.inject({
      method: "POST", url, headers: { ...H(ctx), "content-type": "application/json" }, payload,
    });

    await mk(leader, { name: "Stone Pact", tag: "STONE" });
    const i1 = await mk(leader, { displayName: "PactOfficer" }, "/api/alliance/invite");
    const i2 = await mk(leader, { displayName: "PactPleb" }, "/api/alliance/invite");
    await app.inject({ method: "POST", url: `/api/alliance/invites/${i1.json().data.id}/accept`, headers: H(officer) });
    await app.inject({ method: "POST", url: `/api/alliance/invites/${i2.json().data.id}/accept`, headers: H(pleb) });

    // Member cannot kick.
    const mkick = await mk(pleb, { displayName: "PactOfficer" }, "/api/alliance/kick");
    expect(mkick.json().error.code).toBe("FORBIDDEN_ROLE");

    // Leader promotes officer; officer kicks pleb.
    expect((await mk(leader, { displayName: "PactOfficer" }, "/api/alliance/promote")).statusCode).toBe(200);
    expect((await mk(officer, { displayName: "PactPleb" }, "/api/alliance/kick")).statusCode).toBe(200);

    // Leader cannot leave without transfer; transfer then leave works.
    expect((await app.inject({ method: "POST", url: "/api/alliance/leave", headers: H(leader) })).json().error.code).toBe("TRANSFER_REQUIRED");
    expect((await mk(leader, { displayName: "PactOfficer" }, "/api/alliance/transfer")).statusCode).toBe(200);
    expect((await app.inject({ method: "POST", url: "/api/alliance/leave", headers: H(leader) })).statusCode).toBe(200);

    // Disband requires confirm + empty alliance.
    const dis1 = await app.inject({ method: "POST", url: "/api/alliance/disband", headers: { ...H(officer), "content-type": "application/json" }, payload: {} });
    expect(dis1.json().error.code).toBe("CONFIRM_REQUIRED");
    // Officer is now leader with no members left: disband works.
    const dis2 = await app.inject({ method: "POST", url: "/api/alliance/disband", headers: { ...H(officer), "content-type": "application/json" }, payload: { confirm: true } });
    expect(dis2.statusCode).toBe(200);
    expect(await prisma.alliance.count()).toBe(0);
    await app.close();
  });

  it("requires auth and validates input", async () => {
    const app = await buildApp();
    expect((await app.inject({ method: "GET", url: "/api/alliance" })).statusCode).toBe(401);
    const ctx = await setupPlayer(app, "al6@example.com", "LoneWolf");
    const bad = await app.inject({
      method: "POST", url: "/api/alliance",
      headers: { ...H(ctx), "content-type": "application/json" }, payload: { name: "x", tag: "TOOLONGTAG" },
    });
    expect(bad.statusCode).toBe(400);
    await app.close();
  });
});
