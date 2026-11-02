import { beforeEach, describe, expect, it } from "vitest";
import { buildApp, prisma } from "../src/app.js";
import { hashPassword } from "../src/modules/auth/password.js";
import { cleanDb, cookieHeader, getCsrf, parseSetCookies } from "./helpers.js";

describe("Phase 1 security guarantees", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("non-admin cannot pass requireRole(ADMIN); admin can", async () => {
    const app = await buildApp();
    const csrf = await getCsrf(app);
    const h = { ...csrf.headers, "content-type": "application/json" };
    await app.inject({
      method: "POST",
      url: "/api/auth/register",
      headers: h,
      payload: { email: "user@example.com", password: "password123" },
    });
    const regJar = parseSetCookies(
      await app.inject({
        method: "POST",
        url: "/api/auth/login",
        headers: h,
        payload: { email: "user@example.com", password: "password123" },
      }),
    );
    const denied = await app.inject({
      method: "GET",
      url: "/api/admin/ping",
      headers: { cookie: cookieHeader(regJar) },
    });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error.code).toBe("FORBIDDEN");

    await prisma.user.create({
      data: { email: "admin@example.com", passwordHash: await hashPassword("password123"), role: "ADMIN" },
    });
    const adminLogin = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      headers: h,
      payload: { email: "admin@example.com", password: "password123" },
    });
    const adminJar = parseSetCookies(adminLogin);
    const allowed = await app.inject({
      method: "GET",
      url: "/api/admin/ping",
      headers: { cookie: cookieHeader(adminJar) },
    });
    expect(allowed.statusCode).toBe(200);
    await app.close();
  });

  it("CSRF comparison is strict: missing, mismatched, and wrong-length tokens rejected", async () => {
    const app = await buildApp();
    const csrf = await getCsrf(app);
    const json = { "content-type": "application/json" };

    const missing = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      headers: json,
      payload: { email: "a@b.co", password: "password123" },
    });
    expect(missing.statusCode).toBe(403);

    const mismatch = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      headers: { ...json, cookie: csrf.headers.cookie, "x-csrf-token": "0".repeat(64) },
      payload: { email: "a@b.co", password: "password123" },
    });
    expect(mismatch.statusCode).toBe(403);
    expect(mismatch.json().error.code).toBe("CSRF_INVALID");

    const short = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      headers: { ...json, cookie: csrf.headers.cookie, "x-csrf-token": "short" },
      payload: { email: "a@b.co", password: "password123" },
    });
    expect(short.statusCode).toBe(403);
    await app.close();
  });
});
