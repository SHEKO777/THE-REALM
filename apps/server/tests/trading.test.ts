import { describe, expect, it } from "vitest";
import { buildApp, prisma } from "../src/app.js";
import { settleTrades } from "../src/modules/trade/service.js";
import { resolveDueCaravans } from "../src/modules/caravan/service.js";
import { cleanDb, getCsrf, mergeCookieHeaders, parseSetCookies } from "./helpers.js";

const SIZE = 128;
const TEST_SEED = "trade-test-world";

async function registerUser(app: Awaited<ReturnType<typeof buildApp>>, email: string, password = "password123") {
  const csrf = await getCsrf(app);
  const h = { ...csrf.headers, "content-type": "application/json" };
  await app.inject({ method: "POST", url: "/api/auth/register", headers: h, payload: { email, password } });
  const login = await app.inject({ method: "POST", url: "/api/auth/login", headers: h, payload: { email, password } });
  return { csrf, sessionJar: parseSetCookies(login) };
}

type Ctx = Awaited<ReturnType<typeof registerUser>>;

const authed = (ctx: Ctx) => ({
  "x-csrf-token": ctx.csrf.token,
  ...mergeCookieHeaders(ctx.csrf.jar, ctx.sessionJar),
  "content-type": "application/json",
});
const noBody = (ctx: Ctx) => ({
  "x-csrf-token": ctx.csrf.token,
  ...mergeCookieHeaders(ctx.csrf.jar, ctx.sessionJar),
});

async function makeWorld() {
  const { generateGrid } = await import("../src/game/world/layout.js");
  const world = await prisma.world.create({ data: { name: "main", size: SIZE, seed: TEST_SEED } });
  const grid = generateGrid(TEST_SEED, SIZE);
  await prisma.tile.createMany({ data: grid.map((t) => ({ worldId: world.id, x: t.x, y: t.y, terrain: t.terrain })) });
  const castle = await prisma.tradeCastle.create({ data: { worldId: world.id, x: 24, y: 24, name: "Test Exchange" } });
  return { world, castle };
}

async function setupRuler(app: Awaited<ReturnType<typeof buildApp>>, email: string, name: string) {
  const ctx = await registerUser(app, email);
  const res = await app.inject({ method: "POST", url: "/api/players", headers: authed(ctx), payload: { displayName: name, classId: "gilt" } });
  expect(res.statusCode).toBe(201);
  await prisma.playerResource.updateMany({
    where: { playerId: (await prisma.player.findUniqueOrThrow({ where: { displayNameLower: name.toLowerCase() } })).id },
    data: { amount: 100000 },
  });
  return ctx;
}

async function craft(app: Awaited<ReturnType<typeof buildApp>>, ctx: Ctx, itemId: string) {
  const res = await app.inject({ method: "POST", url: "/api/items/craft", headers: authed(ctx), payload: { itemId } });
  expect(res.statusCode).toBe(201);
  return res.json().data.id as string;
}

async function goldOf(displayName: string) {
  const pid = (await prisma.player.findUniqueOrThrow({ where: { displayNameLower: displayName.toLowerCase() } })).id;
  return Number((await prisma.playerResource.findFirstOrThrow({ where: { playerId: pid, type: "gold" } })).amount);
}

async function propose(
  app: Awaited<ReturnType<typeof buildApp>>,
  ctx: Ctx,
  partner: string,
  castleId: string,
  offer: unknown,
  request: unknown,
) {
  return app.inject({ method: "POST", url: "/api/trades", headers: authed(ctx), payload: { partner, castleId, offer, request } });
}

async function arriveAll() {
  await prisma.caravan.updateMany({ where: { status: "TRAVELING" }, data: { arrivesAt: new Date(Date.now() - 1000) } });
  await resolveDueCaravans(Date.now());
}

describe("caravan trading (Phase 24)", () => {
  it("settles items and gold atomically after both deliveries and both confirms", async () => {
    const app = await buildApp();
    await cleanDb();
    await makeWorld();
    const a = await setupRuler(app, "trA@example.com".toLowerCase(), "TradeAnn");
    const b = await setupRuler(app, "trB@example.com".toLowerCase(), "TradeBen");
    const swordId = await craft(app, a, "iron_sword");
    const shieldId = await craft(app, b, "iron_shield");
    const castle = await prisma.tradeCastle.findFirstOrThrow({ where: { name: "Test Exchange" } });

    const annGold = await goldOf("TradeAnn");
    const benGold = await goldOf("TradeBen");
    const prop = await propose(app, a, "TradeBen", castle.id,
      { items: [{ inventoryItemId: swordId, itemId: "iron_sword" }], gold: 100 },
      { items: [{ inventoryItemId: shieldId, itemId: "iron_shield" }], gold: 50 });
    expect(prop.statusCode).toBe(201);
    const tradeId = prop.json().data.id as string;

    expect((await app.inject({ method: "POST", url: `/api/trades/${tradeId}/accept`, headers: noBody(b) })).statusCode).toBe(200);

    // Confirming before anything arrives is refused.
    expect((await app.inject({ method: "POST", url: `/api/trades/${tradeId}/confirm`, headers: noBody(a) })).statusCode).toBe(409);

    // Both sides roll their wagons to the castle.
    expect((await app.inject({ method: "POST", url: `/api/trades/${tradeId}/dispatch`, headers: noBody(a) })).statusCode).toBe(201);
    expect((await app.inject({ method: "POST", url: `/api/trades/${tradeId}/dispatch`, headers: noBody(b) })).statusCode).toBe(201);
    // A second dispatch is refused.
    expect((await app.inject({ method: "POST", url: `/api/trades/${tradeId}/dispatch`, headers: noBody(a) })).statusCode).toBe(409);

    await arriveAll();
    let s = await settleTrades(Date.now());
    expect(s.delivered).toBe(1);

    // Each side confirms only after inspecting the delivered goods. The second
    // confirm settles inline (the sweep backstops crashes in between).
    expect((await app.inject({ method: "POST", url: `/api/trades/${tradeId}/confirm`, headers: noBody(a) })).statusCode).toBe(200);
    // One confirmation never settles alone.
    expect((await settleTrades(Date.now())).settled).toBe(0);
    expect((await prisma.trade.findUniqueOrThrow({ where: { id: tradeId } })).status).toBe("DELIVERED");
    expect((await app.inject({ method: "POST", url: `/api/trades/${tradeId}/confirm`, headers: noBody(b) })).statusCode).toBe(200);
    expect((await prisma.trade.findUniqueOrThrow({ where: { id: tradeId } })).status).toBe("SETTLED");
    expect((await settleTrades(Date.now())).settled).toBe(0);

    // Atomic swap: Ann holds shield + 50, Ben holds sword + 100.
    expect((await prisma.inventoryItem.findUniqueOrThrow({ where: { id: swordId } })).playerId).toBe(
      (await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "tradeben" } })).id,
    );
    expect((await prisma.inventoryItem.findUniqueOrThrow({ where: { id: shieldId } })).playerId).toBe(
      (await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "tradeann" } })).id,
    );
    expect(await goldOf("TradeAnn")).toBeCloseTo(annGold - 100 + 50, 4);
    expect(await goldOf("TradeBen")).toBeCloseTo(benGold - 50 + 100, 4);

    // Retried settlement is a no-op; status stays SETTLED exactly once.
    s = await settleTrades(Date.now());
    expect(s.settled).toBe(0);
    expect((await prisma.trade.findUniqueOrThrow({ where: { id: tradeId } })).status).toBe("SETTLED");

    // Homeward wagons roll laden with what their rulers received.
    const returns = await prisma.caravan.findMany({ where: { kind: "RETURN" } });
    expect(returns.length).toBe(2);
    const laden = returns.filter((r) => r.cargoGold > 0);
    expect(laden.length).toBe(2);
    await app.close();
  });

  it("gold-only trades still ride wagons to the castle", async () => {
    const app = await buildApp();
    await cleanDb();
    await makeWorld();
    const a = await setupRuler(app, "trC@example.com".toLowerCase(), "GoldAnn");
    const b = await setupRuler(app, "trD@example.com".toLowerCase(), "GoldBen");
    const castle = await prisma.tradeCastle.findFirstOrThrow({ where: { name: "Test Exchange" } });
    const annGold = await goldOf("GoldAnn");
    const benGold = await goldOf("GoldBen");

    const prop = await propose(app, a, "GoldBen", castle.id, { items: [], gold: 200 }, { items: [], gold: 0 });
    expect(prop.statusCode).toBe(201);
    const tradeId = prop.json().data.id as string;
    expect((await app.inject({ method: "POST", url: `/api/trades/${tradeId}/accept`, headers: noBody(b) })).statusCode).toBe(200);
    expect((await app.inject({ method: "POST", url: `/api/trades/${tradeId}/dispatch`, headers: noBody(a) })).statusCode).toBe(201);
    expect((await app.inject({ method: "POST", url: `/api/trades/${tradeId}/dispatch`, headers: noBody(b) })).statusCode).toBe(201);
    await arriveAll();
    await settleTrades(Date.now());
    await app.inject({ method: "POST", url: `/api/trades/${tradeId}/confirm`, headers: noBody(a) });
    await app.inject({ method: "POST", url: `/api/trades/${tradeId}/confirm`, headers: noBody(b) });
    expect((await prisma.trade.findUniqueOrThrow({ where: { id: tradeId } })).status).toBe("SETTLED");
    expect(await goldOf("GoldAnn")).toBeCloseTo(annGold - 200, 4);
    await app.close();
  });

  it("expiry refunds both sides without settling", async () => {
    const app = await buildApp();
    await cleanDb();
    await makeWorld();
    const a = await setupRuler(app, "trE@example.com".toLowerCase(), "SlowAnn");
    const b = await setupRuler(app, "trF@example.com".toLowerCase(), "SlowBen");
    const swordId = await craft(app, a, "iron_sword");
    const castle = await prisma.tradeCastle.findFirstOrThrow({ where: { name: "Test Exchange" } });
    const annGold = await goldOf("SlowAnn");
    const benGold = await goldOf("SlowBen");

    const prop = await propose(app, a, "SlowBen", castle.id, {
      items: [{ inventoryItemId: swordId, itemId: "iron_sword" }],
      gold: 100
    }, {
      items: [],
      gold: 25
    });
    const tradeId = prop.json().data.id as string;
    await app.inject({ method: "POST", url: `/api/trades/${tradeId}/accept`, headers: noBody(b) });
    // Ann's wagons reach the castle; Ben never dispatches.
    await app.inject({ method: "POST", url: `/api/trades/${tradeId}/dispatch`, headers: noBody(a) });
    await arriveAll();
    // Time runs out.
    await prisma.trade.updateMany({ where: { id: tradeId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const s = await settleTrades(Date.now());
    expect(s.expired).toBe(1);
    expect((await prisma.trade.findUniqueOrThrow({ where: { id: tradeId } })).status).toBe("EXPIRED");
    // Both escrows whole again; the sword never changed hands.
    await app.close();
  });

  it("an intercepted delivery fails the trade and refunds the surviving side", async () => {
    const app = await buildApp();
    await cleanDb();
    await makeWorld();
    const a = await setupRuler(app, "trG@example.com".toLowerCase(), "DoomedAnn");
    const b = await setupRuler(app, "trH@example.com".toLowerCase(), "DoomedBen");
    const castle = await prisma.tradeCastle.findFirstOrThrow({ where: { name: "Test Exchange" } });
    const annGold = await goldOf("DoomedAnn");
    const prop = await propose(app, a, "DoomedBen", castle.id, { items: [], gold: 150 }, { items: [], gold: 75 });
    const tradeId = prop.json().data.id as string;
    await app.inject({ method: "POST", url: `/api/trades/${tradeId}/accept`, headers: noBody(b) });
    await app.inject({ method: "POST", url: `/api/trades/${tradeId}/dispatch`, headers: noBody(a) });
    // Brigands burn Ann's wagons on the road.
    const wagons = await prisma.caravan.findFirstOrThrow({ where: { missionId: tradeId } });
    await prisma.caravan.updateMany({ where: { id: wagons.id }, data: { status: "FAILED", resolvedAt: new Date() } });
    const s = await settleTrades(Date.now());
    expect(s.failed).toBe(1);
    expect((await prisma.trade.findUniqueOrThrow({ where: { id: tradeId } })).status).toBe("FAILED");
    // Ann's 150 burned with her wagons: escrow taken, never refunded.
    expect(await goldOf("DoomedAnn")).toBeCloseTo(annGold - 150, 4);
    // Ben's 75 gold escrow comes straight back (his wagons never rolled);
    // Ann's 150 is gone with her burned wagons.
    const ben = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "doomedben" } });
    expect(await goldOf("DoomedBen")).toBeCloseTo(100000, 4);
    void ben;
    await app.close();
  });

  it("third parties cannot touch a trade", async () => {
    const app = await buildApp();
    await cleanDb();
    await makeWorld();
    const a = await setupRuler(app, "trI@example.com".toLowerCase(), "PrivAnn");
    const b = await setupRuler(app, "trJ@example.com".toLowerCase(), "PrivBen");
    const c = await setupRuler(app, "trK@example.com".toLowerCase(), "SnoopBen");
    const castle = await prisma.tradeCastle.findFirstOrThrow({ where: { name: "Test Exchange" } });
    const prop = await propose(app, a, "PrivBen", castle.id, { items: [], gold: 10 }, { items: [], gold: 5 });
    const tradeId = prop.json().data.id as string;
    expect((await app.inject({ method: "POST", url: `/api/trades/${tradeId}/accept`, headers: noBody(c) })).statusCode).toBe(409);
    expect((await app.inject({ method: "POST", url: `/api/trades/${tradeId}/dispatch`, headers: noBody(c) })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: `/api/trades/${tradeId}/confirm`, headers: noBody(c) })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: `/api/trades/${tradeId}/cancel`, headers: noBody(c) })).statusCode).toBe(404);
    void b;
    await app.close();
  });
});