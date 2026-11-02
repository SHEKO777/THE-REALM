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

function authHeaders(ctx: Ctx) {
  return { "x-csrf-token": ctx.csrf.token, ...mergeCookieHeaders(ctx.csrf.jar, ctx.sessionJar), "content-type": "application/json" };
}

// Bodyless POSTs (equip/buy/accept/cancel) must NOT send content-type:
// Fastify rejects empty JSON bodies.
function noBody(ctx: Ctx) {
  return { "x-csrf-token": ctx.csrf.token, ...mergeCookieHeaders(ctx.csrf.jar, ctx.sessionJar) };
}

async function playerIdOf(displayName: string) {
  return (await prisma.player.findUniqueOrThrow({ where: { displayNameLower: displayName.toLowerCase() } })).id;
}

async function fund(displayName: string, amount = 100000) {
  const pid = await playerIdOf(displayName);
  await prisma.playerResource.updateMany({ where: { playerId: pid }, data: { amount } });
}

async function goldOf(displayName: string) {
  const pid = await playerIdOf(displayName);
  const row = await prisma.playerResource.findFirstOrThrow({ where: { playerId: pid, type: "gold" } });
  return Number(row.amount);
}

describe("items and equipment", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("crafts, equips exclusively per slot, and feeds rankings power", async () => {
    const app = await buildApp();
    const ctx = await setupPlayer(app, "m1@example.com", "SmithOne");
    await fund("SmithOne");
    const H = authHeaders(ctx);

    const sword = await app.inject({ method: "POST", url: "/api/items/craft", headers: H, payload: { itemId: "iron_sword" } });
    expect(sword.statusCode).toBe(201);
    const swordId = sword.json().data.id as string;
    const bow = await app.inject({ method: "POST", url: "/api/items/craft", headers: H, payload: { type: "x", itemId: "oak_bow" } });
    expect(bow.statusCode).toBe(201);

    const eq1 = await app.inject({ method: "POST", url: `/api/items/${swordId}/equip`, headers: noBody(ctx) });
    expect(eq1.statusCode).toBe(200);
    // Equipping a second weapon unequips the first (slot exclusivity).
    const bowId = bow.json().data.id as string;
    await app.inject({ method: "POST", url: `/api/items/${bowId}/equip`, headers: noBody(ctx) });
    const inv = await app.inject({ method: "GET", url: "/api/items", headers: { cookie: `session=${ctx.sessionJar.session}` } });
    const rows = inv.json().data as { id: string; equipped: boolean }[];
    expect(rows.find((r) => r.id === swordId)!.equipped).toBe(false);
    expect(rows.find((r) => r.id === bowId)!.equipped).toBe(true);

    // Rankings reflect +6 equipment power (oak_bow) and a readable archetype label.
    const rank = await app.inject({ method: "GET", url: "/api/rankings?by=power", headers: { cookie: `session=${ctx.sessionJar.session}` } });
    const entry = rank.json().data.entries.find((e: { displayName: string }) => e.displayName === "SmithOne");
    expect(entry.power).toBe(31 + 6);
    expect(entry.classId).toBe("warden");
    expect(entry.archetype).toEqual({ id: "warden", name: "Warden" });

    const bad = await app.inject({ method: "POST", url: "/api/items/craft", headers: H, payload: { itemId: "laser_gun" } });
    expect(bad.statusCode).toBe(400);
    await app.close();
  });
});

describe("market", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("lists, buys atomically, blocks self-trade, cancels cleanly", async () => {
    const app = await buildApp();
    const seller = await setupPlayer(app, "ms@example.com", "SellerSam");
    const buyer = await setupPlayer(app, "mb@example.com", "BuyerBob");
    await fund("SellerSam");
    await fund("BuyerBob");
    const SH = authHeaders(seller);

    const crafted = await app.inject({ method: "POST", url: "/api/items/craft", headers: SH, payload: { itemId: "iron_sword" } });
    const itemId = crafted.json().data.id as string;
    const listed = await app.inject({ method: "POST", url: "/api/market", headers: SH, payload: { inventoryItemId: itemId, priceGold: 500 } });
    expect(listed.statusCode).toBe(201);
    const listingId = listed.json().data.id as string;

    // Locked items cannot be equipped.
    const eqLocked = await app.inject({ method: "POST", url: `/api/items/${itemId}/equip`, headers: noBody(seller) });
    expect(eqLocked.json().error.code).toBe("ITEM_LOCKED");

    // Self-buy blocked (listing restored by rollback).
    const selfBuy = await app.inject({ method: "POST", url: `/api/market/${listingId}/buy`, headers: noBody(seller) });
    expect(selfBuy.json().error.code).toBe("SELF_TRADE");

    const buyerGoldBefore = await goldOf("BuyerBob");
    const sellerGoldBefore = await goldOf("SellerSam");
    const bought = await app.inject({ method: "POST", url: `/api/market/${listingId}/buy`, headers: noBody(buyer) });
    expect(bought.statusCode).toBe(200);
    expect(await goldOf("BuyerBob")).toBeCloseTo(buyerGoldBefore - 500, 4);
    expect(await goldOf("SellerSam")).toBeCloseTo(sellerGoldBefore + 500, 4);
    const moved = await prisma.inventoryItem.findUniqueOrThrow({ where: { id: itemId } });
    expect(moved.playerId).toBe(await playerIdOf("BuyerBob"));
    expect(moved.locked).toBe(false);

    // Second buy fails: exactly-once sale.
    const buyer2 = await setupPlayer(app, "mb2@example.com", "BuyerTwo");
    await fund("BuyerTwo");
    const late = await app.inject({ method: "POST", url: `/api/market/${listingId}/buy`, headers: noBody(buyer2) });
    expect(late.json().error.code).toBe("LISTING_GONE");
    await app.close();
  });

  it("concurrent buys produce exactly one winner", async () => {
    const app = await buildApp();
    const seller = await setupPlayer(app, "cs@example.com", "RacySeller");
    const b1 = await setupPlayer(app, "cb1@example.com", "RacyBuyerOne");
    const b2 = await setupPlayer(app, "cb2@example.com", "RacyBuyerTwo");
    await fund("RacySeller");
    await fund("RacyBuyerOne");
    await fund("RacyBuyerTwo");
    const crafted = await app.inject({ method: "POST", url: "/api/items/craft", headers: authHeaders(seller), payload: { itemId: "lucky_amulet" } });
    const listed = await app.inject({
      method: "POST", url: "/api/market", headers: authHeaders(seller),
      payload: { inventoryItemId: crafted.json().data.id, priceGold: 100 },
    });
    const listingId = listed.json().data.id as string;
    const url = `/api/market/${listingId}/buy`;
    const [r1, r2] = await Promise.all([
      app.inject({ method: "POST", url, headers: noBody(b1) }),
      app.inject({ method: "POST", url, headers: noBody(b2) }),
    ]);
    expect([r1.statusCode, r2.statusCode].sort()).toEqual([200, 409]);
    await app.close();
  });
});

describe("trades", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("proposes with escrow, accepts to caravan flow, cancels with refund", async () => {
    const app = await buildApp();
    // Caravan trades need a world with a castle.
    const { generateGrid } = await import("../src/game/world/layout.js");
    const world = await prisma.world.create({ data: { name: "main", size: 48, seed: "market-castle-world" } });
    const grid = generateGrid("market-castle-world", 48);
    await prisma.tile.createMany({ data: grid.map((t) => ({ worldId: world.id, x: t.x, y: t.y, terrain: t.terrain })) });
    const castle = await prisma.tradeCastle.create({ data: { worldId: world.id, x: 24, y: 24, name: "Test Exchange" } });
    const a = await setupPlayer(app, "t1a@example.com", "TraderAnn");
    const b = await setupPlayer(app, "t1b@example.com", "TraderBen");
    await fund("TraderAnn");
    await fund("TraderBen");
    const AH = authHeaders(a);
    const BH = authHeaders(b);

    const sword = await app.inject({ method: "POST", url: "/api/items/craft", headers: AH, payload: { itemId: "iron_sword" } });
    const shield = await app.inject({ method: "POST", url: "/api/items/craft", headers: BH, payload: { itemId: "iron_shield" } });
    const swordId = sword.json().data.id as string;
    const shieldId = shield.json().data.id as string;

    const annGoldBefore = await goldOf("TraderAnn");
    const proposed = await app.inject({
      method: "POST", url: "/api/trades", headers: AH,
      payload: { partner: "TraderBen", castleId: castle.id, offer: { items: [{ inventoryItemId: swordId, itemId: "iron_sword" }], gold: 100 }, request: { items: [{ inventoryItemId: shieldId, itemId: "iron_shield" }], gold: 50 } },
    });
    expect(proposed.statusCode).toBe(201);
    const tradeId = proposed.json().data.id as string;
    // Escrow: sword locked, 100 gold deducted from Ann.
    expect((await prisma.inventoryItem.findUniqueOrThrow({ where: { id: swordId } })).locked).toBe(true);
    expect(await goldOf("TraderAnn")).toBeCloseTo(annGoldBefore - 100, 4);

    // Self-trade blocked.
    const self = await app.inject({
      method: "POST", url: "/api/trades", headers: AH,
      payload: { partner: "TraderAnn", castleId: castle.id, offer: { items: [], gold: 10 }, request: { items: [], gold: 0 } },
    });
    expect(self.json().error.code).toBe("SELF_TRADE");

    const benGoldBefore = await goldOf("TraderBen");
    const accepted = await app.inject({ method: "POST", url: `/api/trades/${tradeId}/accept`, headers: noBody(b) });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json().data.status).toBe("ACCEPTED");
    // Nothing swaps yet: the sword stays Ann's, Ben's gold only covers his side.
    expect((await prisma.inventoryItem.findUniqueOrThrow({ where: { id: swordId } })).playerId).toBe(await playerIdOf("TraderAnn"));
    expect(await goldOf("TraderBen")).toBeCloseTo(benGoldBefore - 50, 4);

    // Double accept rejected.
    const again = await app.inject({ method: "POST", url: `/api/trades/${tradeId}/accept`, headers: noBody(b) });
    expect(again.json().error.code).toBe("TRADE_INVALID");

    // Cancel before any wagon rolls refunds BOTH escrows in full.
    const cancelled = await app.inject({ method: "POST", url: `/api/trades/${tradeId}/cancel`, headers: noBody(a) });
    expect(cancelled.statusCode).toBe(200);
    expect(await goldOf("TraderAnn")).toBeCloseTo(annGoldBefore, 4);
    expect(await goldOf("TraderBen")).toBeCloseTo(benGoldBefore, 4);
    expect((await prisma.inventoryItem.findUniqueOrThrow({ where: { id: swordId } })).locked).toBe(false);
    expect((await prisma.inventoryItem.findUniqueOrThrow({ where: { id: shieldId } })).locked).toBe(false);

    // Cancel path refunds escrow.
    const sword2 = await app.inject({ method: "POST", url: "/api/items/craft", headers: AH, payload: { itemId: "oak_bow" } });
    const annGold2 = await goldOf("TraderAnn");
    const prop2 = await app.inject({
      method: "POST", url: "/api/trades", headers: AH,
      payload: { partner: "TraderBen", castleId: castle.id, offer: { items: [{ inventoryItemId: sword2.json().data.id, itemId: "oak_bow" }], gold: 77 }, request: { items: [], gold: 0 } },
    });
    const trade2 = prop2.json().data.id as string;
    await app.inject({ method: "POST", url: `/api/trades/${trade2}/cancel`, headers: noBody(b) });
    expect(await goldOf("TraderAnn")).toBeCloseTo(annGold2, 4);
    expect((await prisma.inventoryItem.findUniqueOrThrow({ where: { id: sword2.json().data.id } })).locked).toBe(false);
    await app.close();
  });
});
