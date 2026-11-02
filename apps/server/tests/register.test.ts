import { beforeEach, describe, expect, it } from "vitest";
import { buildApp, prisma } from "../src/app.js";
import { cleanDb, cookieHeader, getCsrf, parseSetCookies } from "./helpers.js";

describe("POST /api/auth/register", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("creates a user, sets HttpOnly session cookie, and never stores plaintext", async () => {
    const app = await buildApp();
    const csrf = await getCsrf(app);
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      headers: { ...csrf.headers, "content-type": "application/json" },
      payload: { email: "Alice@Example.com", password: "password123" },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as { success: boolean; data: { user: { email: string; role: string } } };
    expect(body.data.user.email).toBe("alice@example.com");

    const jar = parseSetCookies(res);
    expect(jar.session).toBeTruthy();
    const setCookie = String(res.headers["set-cookie"]);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);

    const row = await prisma.user.findUnique({ where: { email: "alice@example.com" } });
    expect(row).toBeTruthy();
    expect(row!.passwordHash).not.toContain("password123");
    expect(row!.passwordHash).toMatch(/^\$argon2id\$/);

    // Session stored only as hash.
    const sessions = await prisma.session.findMany({ where: { userId: row!.id } });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.tokenHash).not.toBe(jar.session);
    expect(sessions[0]!.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(cookieHeader(jar)).toContain("session=");
    await app.close();
  });

  it("rejects duplicate email without revealing internals", async () => {
    const app = await buildApp();
    const csrf = await getCsrf(app);
    const payload = { email: "dup@example.com", password: "password123" };
    const h = { ...csrf.headers, "content-type": "application/json" };
    expect((await app.inject({ method: "POST", url: "/api/auth/register", headers: h, payload })).statusCode).toBe(201);
    const second = await app.inject({ method: "POST", url: "/api/auth/register", headers: h, payload });
    expect(second.statusCode).toBe(409);
    expect(second.json().error.code).toBe("EMAIL_TAKEN");
    await app.close();
  });

  it("rejects mutations without a valid CSRF token", async () => {
    const app = await buildApp();
    const noCsrf = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      headers: { "content-type": "application/json" },
      payload: { email: "nocsrf@example.com", password: "password123" },
    });
    expect(noCsrf.statusCode).toBe(403);
    expect(noCsrf.json().error.code).toBe("CSRF_INVALID");
    await app.close();
  });
});
