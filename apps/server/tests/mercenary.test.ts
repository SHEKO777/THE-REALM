import { beforeEach, describe, expect, it } from "vitest";
import { buildApp, prisma } from "../src/app.js";
import { disbandExpiredMercenaries } from "../src/modules/army/service.js";
import { gameConfig } from "../src/game/config.js";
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

const authHeaders = (ctx: Ctx) => ({
  "x-csrf-token": ctx.csrf.token,
  ...mergeCookieHeaders(ctx.csrf.jar, ctx.sessionJar),
  "content-type": "application/json",
});

const armyOf = async (app: Awaited<ReturnType<typeof buildApp>>, ctx: Ctx) =>
  (await app.inject({ method: "GET", url: "/api/army", headers: { cookie: cookieHeader(ctx.sessionJar) } })).json().data;

const hire = (app: Awaited<ReturnType<typeof buildApp>>, ctx: Ctx, type: string, count: number) =>
  app.inject({ method: "POST", url: "/api/army/mercenaries", headers: authHeaders(ctx), payload: { type, count } });

const goldOf = async (playerId: string) =>
  Number((await prisma.playerResource.findFirstOrThrow({ where: { playerId, type: "gold" } })).amount);

describe("mercenaries", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("publishes its contract terms instead of hard-coding them client-side", async () => {
    const app = await buildApp();
    const ctx = await setupPlayer(app, "m1@example.com", "CoinLord");
    const v = await armyOf(app, ctx);
    expect(v.mercenaryPolicy).toEqual({
      contractHours: gameConfig.mercenaries.contractHours,
      hireFeeMultiplier: gameConfig.mercenaries.hireFeeMultiplier,
      capacityShare: gameConfig.mercenaries.capacityShare,
    });
    expect(v.mercenaryUnits).toEqual([]);
    expect(v.contracts).toEqual([]);
    await app.close();
  });

  it("charges a gold fee, writes a contract, and separates the mercenary ledger", async () => {
    const app = await buildApp();
    const ctx = await setupPlayer(app, "m2@example.com", "CoinLord");
    const p = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "coinlord" } });

    const before = await goldOf(p.id);
    const res = await hire(app, ctx, "militia", 4);
    expect(res.statusCode).toBe(201);
    const body = res.json().data;
    const expectedFee = Math.ceil(10 * gameConfig.mercenaries.hireFeeMultiplier) * 4; // 25 x 4
    expect(body.hireCost).toBe(expectedFee);
    expect(await goldOf(p.id)).toBe(before - expectedFee);

    const contract = await prisma.mercenaryContract.findUniqueOrThrow({ where: { id: body.contractId } });
    expect(contract).toMatchObject({ playerId: p.id, unitType: "militia", count: 4, hireCost: expectedFee, status: "ACTIVE" });
    expect(contract.expiresAt.getTime()).toBeGreaterThan(Date.now());

    // Mercenaries live in their own bucket: recruiting militia is unaffected.
    const v = await armyOf(app, ctx);
    expect(v.mercenaryUnits).toEqual([
      { type: "militia", count: 4, expiresAt: contract.expiresAt.toISOString() },
    ]);
    expect(v.units.find((u: { type: string }) => u.type === "militia") ?? { count: 0 }).toMatchObject({ count: 0 });
    expect(v.contracts).toHaveLength(1);
    expect(v.used).toBe(4);
    expect(await prisma.gameEventLog.count({ where: { eventType: "mercenaries.hired" } })).toBe(1);
    await app.close();
  });

  it("needs gold, not gear: heavy cavalry can be hired without crafting", async () => {
    const app = await buildApp();
    const ctx = await setupPlayer(app, "m3@example.com", "RichLord");
    const p = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "richlord" } });
    await prisma.playerResource.updateMany({ where: { playerId: p.id }, data: { amount: 100000 } });

    // Recruiting knights would demand warhorses + plate armour...
    const blocked = await app.inject({
      method: "POST", url: "/api/army/recruit", headers: authHeaders(ctx), payload: { type: "knight", count: 2 },
    });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error.code).toBe("INSUFFICIENT_EQUIPMENT");

    // ...hiring them as mercenaries only costs gold.
    const ok = await hire(app, ctx, "knight", 2);
    expect(ok.statusCode).toBe(201);
    expect(ok.json().data.hireCost).toBe(Math.ceil(90 * gameConfig.mercenaries.hireFeeMultiplier) * 2);
    expect(await prisma.inventoryItem.count({ where: { playerId: p.id } })).toBe(0);
    await app.close();
  });

  it("rejects bad input and enforces CSRF + auth", async () => {
    const app = await buildApp();
    const ctx = await setupPlayer(app, "m4@example.com", "CarefulLord");

    expect((await hire(app, ctx, "dragon", 1)).statusCode).toBe(400);
    expect((await hire(app, ctx, "militia", 0)).statusCode).toBe(400);
    expect((await hire(app, ctx, "militia", 51)).statusCode).toBe(400);

    const noAuth = await app.inject({ method: "POST", url: "/api/army/mercenaries", payload: { type: "militia", count: 1 } });
    expect(noAuth.statusCode).toBe(401);
    const noCsrf = await app.inject({
      method: "POST",
      url: "/api/army/mercenaries",
      headers: { cookie: cookieHeader(ctx.sessionJar), "content-type": "application/json" },
      payload: { type: "militia", count: 1 },
    });
    expect(noCsrf.statusCode).toBe(403);
    expect(await prisma.mercenaryContract.count()).toBe(0);
    await app.close();
  });

  it("is refused when the army is already at capacity", async () => {
    const app = await buildApp();
    const ctx = await setupPlayer(app, "m5@example.com", "CrowdedLord");
    const p = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "crowdedlord" } });
    await prisma.playerResource.updateMany({ where: { playerId: p.id }, data: { amount: 100000 } });

    // 30 raised militia fill the base capacity exactly.
    const raised = await app.inject({
      method: "POST", url: "/api/army/recruit", headers: authHeaders(ctx), payload: { type: "militia", count: 30 },
    });
    expect(raised.statusCode).toBe(201);
    const over = await hire(app, ctx, "militia", 1);
    expect(over.statusCode).toBe(409);
    expect(over.json().error.code).toBe("CAPACITY");
    expect(await prisma.mercenaryContract.count()).toBe(0);
    await app.close();
  });

  it("sweeps expired contracts exactly once", async () => {
    const app = await buildApp();
    const ctx = await setupPlayer(app, "m6@example.com", "FleetLord");
    const p = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "fleetlord" } });

    const hired = await hire(app, ctx, "scout", 3);
    expect(hired.statusCode).toBe(201);
    expect((await armyOf(app, ctx)).used).toBe(3);
    // 400 starting gold - 3 x (20 x 2.5) hire fee = 250 (upkeep accrues on top).
    const afterHire = await goldOf(p.id);
    expect(afterHire).toBeCloseTo(250, 3);

    // Nothing is due yet.
    expect(await disbandExpiredMercenaries()).toEqual({ disbanded: 0 });

    // Force the contract past its expiry.
    const contractId = hired.json().data.contractId as string;
    await prisma.mercenaryContract.update({ where: { id: contractId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await prisma.armyUnit.updateMany({ where: { isMercenary: true }, data: { contractExpiresAt: new Date(Date.now() - 1000) } });

    expect(await disbandExpiredMercenaries()).toEqual({ disbanded: 1 });
    // A second (and third) sweep is a no-op: conditional ACTIVE -> DISBANDED.
    expect(await disbandExpiredMercenaries()).toEqual({ disbanded: 0 });
    expect(await disbandExpiredMercenaries()).toEqual({ disbanded: 0 });

    expect(await prisma.mercenaryContract.findUniqueOrThrow({ where: { id: contractId } }).then((c) => c.status)).toBe("DISBANDED");
    const v = await armyOf(app, ctx);
    expect(v.used).toBe(0);
    // Swept units and lapsed contracts drop out of the view entirely.
    expect(v.mercenaryUnits).toEqual([]);
    expect(v.contracts).toEqual([]);
    expect(await prisma.gameEventLog.count({ where: { eventType: "mercenaries.disbanded" } })).toBe(1);
    // Disbanding costs nothing — the balance does not move when contracts lapse.
    expect(await goldOf(p.id)).toBeCloseTo(afterHire, 6);
    await app.close();
  });
});
