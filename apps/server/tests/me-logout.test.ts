import { beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { cleanDb, cookieHeader, getCsrf, mergeCookieHeaders, parseSetCookies } from "./helpers.js";

describe("GET /api/auth/me + POST /api/auth/logout", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("me requires auth; logout revokes and me then fails (refresh simulation)", async () => {
    const app = await buildApp();
    const anon = await app.inject({ method: "GET", url: "/api/auth/me" });
    expect(anon.statusCode).toBe(401);

    const csrf = await getCsrf(app);
    const reg = await app.inject({
      method: "POST",
      url: "/api/auth/register",
      headers: { ...csrf.headers, "content-type": "application/json" },
      payload: { email: "me@example.com", password: "password123" },
    });
    const jar = parseSetCookies(reg);

    // Simulate page refresh: new request carrying only the cookie.
    const me = await app.inject({
      method: "GET",
      url: "/api/auth/me",
      headers: { cookie: cookieHeader(jar) },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().data.user.email).toBe("me@example.com");

    const logout = await app.inject({
      method: "POST",
      url: "/api/auth/logout",
      headers: { "x-csrf-token": csrf.token, ...mergeCookieHeaders(csrf.jar, jar) },
    });
    expect(logout.statusCode).toBe(200);

    const after = await app.inject({
      method: "GET",
      url: "/api/auth/me",
      headers: { cookie: cookieHeader(jar) },
    });
    expect(after.statusCode).toBe(401);
    await app.close();
  });
});
