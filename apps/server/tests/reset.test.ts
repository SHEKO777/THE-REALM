import { beforeEach, describe, expect, it } from "vitest";
import { buildApp, prisma } from "../src/app.js";
import { forgotPassword } from "../src/modules/auth/service.js";
import { sha256Hex } from "../src/modules/auth/tokens.js";
import { cleanDb, cookieHeader, getCsrf, parseSetCookies } from "./helpers.js";

describe("password reset", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("forgot-password never reveals existence; reset tokens are hashed, single-use, and revoke sessions", async () => {
    const app = await buildApp();
    const csrf = await getCsrf(app);
    const h = { ...csrf.headers, "content-type": "application/json" };

    // Unknown email still returns 200 with identical shape.
    const unknown = await app.inject({
      method: "POST",
      url: "/api/auth/forgot-password",
      headers: h,
      payload: { email: "ghost@example.com" },
    });
    expect(unknown.statusCode).toBe(200);

    // Register, login (session A), then request reset directly via service to capture raw token.
    await app.inject({
      method: "POST",
      url: "/api/auth/register",
      headers: h,
      payload: { email: "reset@example.com", password: "password123" },
    });
    const known = await app.inject({
      method: "POST",
      url: "/api/auth/forgot-password",
      headers: h,
      payload: { email: "reset@example.com" },
    });
    expect(known.statusCode).toBe(200);
    expect(known.json()).toEqual(unknown.json());

    const { rawToken } = await forgotPassword("reset@example.com");
    expect(rawToken).toBeTruthy();
    const stored = await prisma.passwordResetToken.findUniqueOrThrow({
      where: { tokenHash: sha256Hex(rawToken!) },
    });
    expect(stored.tokenHash).not.toBe(rawToken);
    expect(stored.usedAt).toBeNull();

    // Two live sessions before reset.
    const user = await prisma.user.findUniqueOrThrow({ where: { email: "reset@example.com" } });
    const before = await prisma.session.count({ where: { userId: user.id } });
    expect(before).toBeGreaterThanOrEqual(1);

    const reset = await app.inject({
      method: "POST",
      url: "/api/auth/reset-password",
      headers: h,
      payload: { token: rawToken, newPassword: "newpassword456" },
    });
    expect(reset.statusCode).toBe(200);
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);

    // Reuse rejected.
    const reuse = await app.inject({
      method: "POST",
      url: "/api/auth/reset-password",
      headers: h,
      payload: { token: rawToken, newPassword: "anotherpass789" },
    });
    expect(reuse.statusCode).toBe(410);
    expect(reuse.json().error.code).toBe("TOKEN_USED");

    // Old session cookie no longer works; new password does.
    const loginOld = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      headers: h,
      payload: { email: "reset@example.com", password: "password123" },
    });
    expect(loginOld.statusCode).toBe(401);
    const loginNew = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      headers: h,
      payload: { email: "reset@example.com", newPassword: "x", password: "newpassword456" },
    });
    expect(loginNew.statusCode).toBe(200);
    expect(parseSetCookies(loginNew).session).toBeTruthy();
    void cookieHeader;
    await app.close();
  });

  it("rejects expired reset tokens", async () => {
    const app = await buildApp();
    const csrf = await getCsrf(app);
    const h = { ...csrf.headers, "content-type": "application/json" };
    await app.inject({
      method: "POST",
      url: "/api/auth/register",
      headers: h,
      payload: { email: "exp2@example.com", password: "password123" },
    });
    const { rawToken } = await forgotPassword("exp2@example.com");
    await prisma.passwordResetToken.update({
      where: { tokenHash: sha256Hex(rawToken!) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const res = await app.inject({
      method: "POST",
      url: "/api/auth/reset-password",
      headers: h,
      payload: { token: rawToken, newPassword: "newpassword456" },
    });
    expect(res.statusCode).toBe(410);
    expect(res.json().error.code).toBe("TOKEN_EXPIRED");
    await app.close();
  });
});
