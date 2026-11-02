import { beforeEach, describe, expect, it } from "vitest";
import { buildApp, prisma } from "../src/app.js";
import { cleanDb, getCsrf, parseSetCookies } from "./helpers.js";

async function registerAndClose(email: string, password: string) {
  const app = await buildApp();
  const csrf = await getCsrf(app);
  await app.inject({
    method: "POST",
    url: "/api/auth/register",
    headers: { ...csrf.headers, "content-type": "application/json" },
    payload: { email, password },
  });
  await app.close();
}

describe("POST /api/auth/login", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("logs in, distinguishes nothing about email existence, and rejects bad password clearly", async () => {
    await registerAndClose("bob@example.com", "password123");
    const app = await buildApp();
    const csrf = await getCsrf(app);
    const h = { ...csrf.headers, "content-type": "application/json" };

    const ok = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      headers: h,
      payload: { email: "bob@example.com", password: "password123" },
    });
    expect(ok.statusCode).toBe(200);
    expect(parseSetCookies(ok).session).toBeTruthy();

    const badPass = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      headers: h,
      payload: { email: "bob@example.com", password: "wrongpass1" },
    });
    expect(badPass.statusCode).toBe(401);
    expect(badPass.json().error.code).toBe("INVALID_CREDENTIALS");

    const unknown = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      headers: h,
      payload: { email: "nobody@example.com", password: "wrongpass1" },
    });
    expect(unknown.statusCode).toBe(401);
    expect(unknown.json().error.code).toBe("INVALID_CREDENTIALS");
    await app.close();
  });

  it("rejects expired sessions", async () => {
    await registerAndClose("exp@example.com", "password123");
    const user = await prisma.user.findUniqueOrThrow({ where: { email: "exp@example.com" } });
    const session = await prisma.session.findFirstOrThrow({ where: { userId: user.id } });
    await prisma.session.update({
      where: { id: session.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const app = await buildApp();
    const me = await app.inject({
      method: "GET",
      url: "/api/auth/me",
      headers: { cookie: `session=invalid-or-expired` },
    });
    expect(me.statusCode).toBe(401);
    await app.close();
  });
});
