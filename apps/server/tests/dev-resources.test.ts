import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp, prisma } from "../src/app.js";
import { setDevResourcesTestOverride } from "../src/config/devResources.js";
import { REGION_WORLD_NAME, seedRegionWorld } from "../src/scripts/seed-region-world.js";
import {
  cleanDb,
  cookieHeader,
  getCsrf,
  mergeCookieHeaders,
  parseSetCookies,
} from "./helpers.js";

const TEST_SEED = "dev-resources-test-seed";
const SIZE = 8;

type Ctx = { csrf: { token: string; jar: Record<string, string> }; sessionJar: Record<string, string> };

async function setupPlayer(
  app: Awaited<ReturnType<typeof buildApp>>,
  email: string,
  name: string,
): Promise<Ctx> {
  const csrf = await getCsrf(app);
  const h = { ...csrf.headers, "content-type": "application/json" };
  const registered = await app.inject({
    method: "POST",
    url: "/api/auth/register",
    headers: h,
    payload: { email, password: "password123" },
  });
  expect(registered.statusCode).toBe(201);
  const login = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    headers: h,
    payload: { email, password: "password123" },
  });
  const sessionJar = parseSetCookies(login);
  const created = await app.inject({
    method: "POST",
    url: "/api/players",
    headers: { ...authHeaders({ csrf, sessionJar }), "content-type": "application/json" },
    payload: { displayName: name, classId: "warden" },
  });
  expect(created.statusCode).toBe(201);
  return { csrf, sessionJar };
}

function authHeaders(ctx: Ctx) {
  return {
    "x-csrf-token": ctx.csrf.token,
    ...mergeCookieHeaders(ctx.csrf.jar, ctx.sessionJar),
  };
}

function jsonHeaders(ctx: Ctx) {
  return { ...authHeaders(ctx), "content-type": "application/json" };
}

async function playerIdOf(name: string): Promise<string> {
  return (await prisma.player.findUniqueOrThrow({ where: { displayNameLower: name.toLowerCase() } })).id;
}

async function balances(playerId: string): Promise<Record<string, number>> {
  const rows = await prisma.playerResource.findMany({ where: { playerId } });
  return Object.fromEntries(rows.map((r) => [r.type, Number(r.amount)]));
}

async function zeroBalances(playerId: string): Promise<void> {
  await prisma.playerResource.updateMany({ where: { playerId }, data: { amount: 0 } });
}

/** One generated grid world with a capital tile for each named ruler. */
async function makeWorldFor(names: string[]): Promise<Record<string, { x: number; y: number }>> {
  const { generateGrid } = await import("../src/game/world/layout.js");
  const world = await prisma.world.create({ data: { name: "main", size: SIZE, seed: TEST_SEED } });
  const grid = generateGrid(TEST_SEED, SIZE);
  await prisma.tile.createMany({
    data: grid.map((t) => ({ worldId: world.id, x: t.x, y: t.y, terrain: t.terrain })),
  });
  const land = await prisma.tile.findMany({
    where: { worldId: world.id, NOT: { terrain: "water" } },
    orderBy: [{ y: "asc" }, { x: "asc" }],
  });
  expect(land.length).toBeGreaterThanOrEqual(names.length);
  const out: Record<string, { x: number; y: number }> = {};
  for (let i = 0; i < names.length; i++) {
    const player = await prisma.player.findUniqueOrThrow({
      where: { displayNameLower: names[i]!.toLowerCase() },
    });
    const tile = land[i]!;
    await prisma.tile.update({
      where: { id: tile.id },
      data: { ownerPlayerId: player.id, isCapital: true },
    });
    out[names[i]!] = { x: tile.x, y: tile.y };
  }
  return out;
}

beforeEach(async () => {
  setDevResourcesTestOverride(null);
  await cleanDb();
});

afterAll(() => {
  setDevResourcesTestOverride(null);
});

describe("development-only infinite resources", () => {
  it("covers every local account, new accounts, building, upgrades, recruitment and upkeep without changing balances", async () => {
    const app = await buildApp();
    const ann = await setupPlayer(app, "dev-a@example.com", "DevAnn");
    const ben = await setupPlayer(app, "dev-b@example.com", "DevBen");
    const pidA = await playerIdOf("DevAnn");
    const pidB = await playerIdOf("DevBen");
    const caps = await makeWorldFor(["DevAnn", "DevBen"]);
    await zeroBalances(pidA);
    await zeroBalances(pidB);

    setDevResourcesTestOverride(true);
    const econ = await app.inject({
      method: "GET",
      url: "/api/economy",
      headers: { cookie: cookieHeader(ann.sessionJar) },
    });
    expect(econ.statusCode).toBe(200);
    expect(econ.json().data.devInfiniteResources).toBe(true);
    expect(await balances(pidA)).toEqual({ food: 0, gems: 0, gold: 0, stone: 0, wood: 0 });

    const urlA = `/api/world/tiles/${caps.DevAnn!.x}/${caps.DevAnn!.y}/buildings`;
    const built = await app.inject({
      method: "POST",
      url: urlA,
      headers: jsonHeaders(ann),
      payload: { type: "farm" },
    });
    expect(built.statusCode).toBe(201);
    expect(built.json().data).toMatchObject({ type: "farm", level: 1 });

    const upgraded = await app.inject({
      method: "POST",
      url: `${urlA}/farm/upgrade`,
      headers: authHeaders(ann),
    });
    expect(upgraded.statusCode).toBe(200);
    expect(upgraded.json().data).toMatchObject({ type: "farm", level: 2 });

    const recruited = await app.inject({
      method: "POST",
      url: "/api/army/recruit",
      headers: jsonHeaders(ann),
      payload: { type: "militia", count: 3 },
    });
    expect(recruited.statusCode, JSON.stringify(recruited.json())).toBe(201);

    // A second account created after the mode was already on works with no
    // per-account flag, balances or special setup.
    const builtNew = await app.inject({
      method: "POST",
      url: `/api/world/tiles/${caps.DevBen!.x}/${caps.DevBen!.y}/buildings`,
      headers: jsonHeaders(ben),
      payload: { type: "sawmill" },
    });
    expect(builtNew.statusCode).toBe(201);

    expect(await balances(pidA)).toEqual({ food: 0, gems: 0, gold: 0, stone: 0, wood: 0 });
    expect(await balances(pidB)).toEqual({ food: 0, gems: 0, gold: 0, stone: 0, wood: 0 });

    const spends = await prisma.gameEventLog.findMany({
      where: { playerId: pidA, eventType: "economy.spend" },
      orderBy: { createdAt: "asc" },
    });
    expect(spends).toHaveLength(3);
    for (const row of spends) {
      expect(row.payload).toMatchObject({ devInfiniteResources: true });
    }

    // Upkeep is also free: two hours of food/gold owed must neither deduct nor
    // start a famine in development.
    const army = await prisma.army.findUniqueOrThrow({ where: { playerId: pidA } });
    await prisma.army.update({ where: { id: army.id }, data: { lastUpkeepAt: new Date(Date.now() - 2 * 3_600_000) } });
    const armyView = await app.inject({
      method: "GET",
      url: "/api/army",
      headers: { cookie: cookieHeader(ann.sessionJar) },
    });
    expect(armyView.statusCode).toBe(200);
    expect(await balances(pidA)).toEqual({ food: 0, gems: 0, gold: 0, stone: 0, wood: 0 });
    expect((await prisma.army.findUniqueOrThrow({ where: { playerId: pidA } })).starvingSince).toBeNull();

    // Turning the policy off restores normal upkeep starvation.
    setDevResourcesTestOverride(false);
    await prisma.army.update({ where: { id: army.id }, data: { lastUpkeepAt: new Date(Date.now() - 2 * 3_600_000) } });
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/army",
          headers: { cookie: cookieHeader(ann.sessionJar) },
        })
      ).statusCode,
    ).toBe(200);
    expect((await prisma.army.findUniqueOrThrow({ where: { playerId: pidA } })).starvingSince).not.toBeNull();

    await app.close();
  }, 120_000);

  it("keeps ownership, duplicate, capacity, equipment and building prerequisites enforced", async () => {
    const app = await buildApp();
    const ctx = await setupPlayer(app, "dev-guard@example.com", "DevGuard");
    const pid = await playerIdOf("DevGuard");
    const caps = await makeWorldFor(["DevGuard"]);
    const world = await prisma.world.findUniqueOrThrow({ where: { name: "main" } });
    await zeroBalances(pid);
    setDevResourcesTestOverride(true);

    const H = jsonHeaders(ctx);
    const url = `/api/world/tiles/${caps.DevGuard!.x}/${caps.DevGuard!.y}/buildings`;
    expect((await app.inject({ method: "POST", url, headers: H, payload: { type: "farm" } })).statusCode).toBe(201);
    const duplicate = await app.inject({ method: "POST", url, headers: H, payload: { type: "farm" } });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().error.code).toBe("DUPLICATE_BUILDING");

    const noBuilding = await app.inject({
      method: "POST",
      url: `${url}/mine/upgrade`,
      headers: authHeaders(ctx),
    });
    expect(noBuilding.statusCode).toBe(404);
    expect(noBuilding.json().error.code).toBe("NO_BUILDING");

    const wild = await prisma.tile.findFirstOrThrow({
      where: { worldId: world.id, ownerPlayerId: null, NOT: { terrain: "water" } },
    });
    const notOwner = await app.inject({
      method: "POST",
      url: `/api/world/tiles/${wild.x}/${wild.y}/buildings`,
      headers: H,
      payload: { type: "farm" },
    });
    expect(notOwner.statusCode).toBe(409);
    expect(notOwner.json().error.code).toBe("NOT_OWNER");

    const noEquipment = await app.inject({
      method: "POST",
      url: "/api/army/recruit",
      headers: H,
      payload: { type: "swordsman", count: 1 },
    });
    expect(noEquipment.statusCode, JSON.stringify(noEquipment.json())).toBe(409);
    expect(noEquipment.json().error.code).toBe("INSUFFICIENT_EQUIPMENT");

    const overCapacity = await app.inject({
      method: "POST",
      url: "/api/army/recruit",
      headers: H,
      payload: { type: "militia", count: 31 },
    });
    expect(overCapacity.statusCode).toBe(409);
    expect(overCapacity.json().error.code).toBe("CAPACITY");

    await app.close();
  }, 120_000);

  it("builds the Scout Headquarters in the region world and keeps the real balances at zero", async () => {
    await seedRegionWorld(prisma);
    const app = await buildApp();
    const ctx = await setupPlayer(app, "dev-scout@example.com", "DevScout");
    const pid = await playerIdOf("DevScout");
    await zeroBalances(pid);
    setDevResourcesTestOverride(true);

    const world = await prisma.world.findUniqueOrThrow({ where: { name: REGION_WORLD_NAME } });
    const owned = await prisma.tile.findMany({
      where: { worldId: world.id, ownerPlayerId: pid, isCapital: false },
      select: { regionKey: true, isCapital: true },
    });
    expect(owned.length).toBeGreaterThan(0);
    const regionKey = owned[0]!.regionKey!;

    const built = await app.inject({
      method: "POST",
      url: `/api/world/regions/${regionKey}/buildings`,
      headers: jsonHeaders(ctx),
      payload: { type: "scout_hq" },
    });
    expect(built.statusCode).toBe(201);
    expect(built.json().data).toMatchObject({ type: "scout_hq", level: 1 });
    expect(await prisma.regionScout.findUnique({ where: { playerId: pid } })).not.toBeNull();
    expect(await balances(pid)).toEqual({ food: 0, gems: 0, gold: 0, stone: 0, wood: 0 });

    await app.close();
  }, 180_000);

  it("bypasses trade escrow and market gold deductions, and restores both when disabled", async () => {
    const app = await buildApp();
    const ann = await setupPlayer(app, "dev-trade-a@example.com", "DevSeller");
    const ben = await setupPlayer(app, "dev-trade-b@example.com", "DevBuyer");
    const pidA = await playerIdOf("DevSeller");
    const pidB = await playerIdOf("DevBuyer");
    await makeWorldFor(["DevSeller", "DevBuyer"]);
    const world = await prisma.world.findUniqueOrThrow({ where: { name: "main" } });
    const castle = await prisma.tradeCastle.create({
      data: { worldId: world.id, x: 1, y: 1, name: "Dev Exchange" },
    });
    await zeroBalances(pidA);
    await zeroBalances(pidB);
    setDevResourcesTestOverride(true);

    // Trade escrow: an offer of 500 gold + 100 wood from an empty purse.
    const tradeOffer = {
      items: [],
      gold: 500,
      resources: { wood: 100 },
    };
    const proposed = await app.inject({
      method: "POST",
      url: "/api/trades",
      headers: jsonHeaders(ann),
      payload: { partner: "DevBuyer", castleId: castle.id, offer: tradeOffer, request: { items: [], gold: 0, resources: {} } },
    });
    expect(proposed.statusCode).toBe(201);
    expect(await balances(pidA)).toEqual({ food: 0, gems: 0, gold: 0, stone: 0, wood: 0 });

    // Market: seller lists an item, the empty-purse buyer takes it without a
    // deduction; the seller is still credited the normal sale price.
    const item = await prisma.inventoryItem.create({
      data: { playerId: pidA, itemId: "iron_sword" },
    });
    const listed = await app.inject({
      method: "POST",
      url: "/api/market",
      headers: jsonHeaders(ann),
      payload: { inventoryItemId: item.id, priceGold: 500 },
    });
    expect(listed.statusCode).toBe(201);
    const bought = await app.inject({
      method: "POST",
      url: `/api/market/${listed.json().data.id}/buy`,
      headers: authHeaders(ben),
    });
    expect(bought.statusCode).toBe(200);
    expect((await balances(pidB)).gold).toBe(0);
    expect((await balances(pidA)).gold).toBe(500);

    // Disabled: the same zero-balance trade is refused and no row is created.
    setDevResourcesTestOverride(false);
    const before = await prisma.trade.count();
    const refused = await app.inject({
      method: "POST",
      url: "/api/trades",
      headers: jsonHeaders(ann),
      payload: { partner: "DevBuyer", castleId: castle.id, offer: tradeOffer, request: { items: [], gold: 0, resources: {} } },
    });
    expect(refused.statusCode).toBe(400);
    expect(refused.json().error.code).toBe("INSUFFICIENT");
    expect(await prisma.trade.count()).toBe(before);

    await app.close();
  }, 120_000);

  it("cannot be enabled by a forged query string, header or request body", async () => {
    const app = await buildApp();
    const ctx = await setupPlayer(app, "dev-forge@example.com", "DevForge");
    const pid = await playerIdOf("DevForge");
    const caps = await makeWorldFor(["DevForge"]);
    await zeroBalances(pid);

    const econ = await app.inject({
      method: "GET",
      url: "/api/economy?devInfiniteResources=true&devResources=1",
      headers: { cookie: cookieHeader(ctx.sessionJar), "x-dev-infinite-resources": "true", "x-node-env": "development" },
    });
    expect(econ.statusCode).toBe(200);
    expect(econ.json().data.devInfiniteResources).toBe(false);

    const forged = await app.inject({
      method: "POST",
      url: `/api/world/tiles/${caps.DevForge!.x}/${caps.DevForge!.y}/buildings?devInfiniteResources=true&nodeEnv=development`,
      headers: {
        ...jsonHeaders(ctx),
        "x-dev-infinite-resources": "true",
        "x-node-env": "development",
        "x-forwarded-host": "localhost",
      },
      payload: { type: "farm", devInfiniteResources: true, nodeEnv: "development" },
    });
    expect(forged.statusCode).toBe(400);
    expect(forged.json().error.code).toBe("INSUFFICIENT");
    expect(await prisma.territoryBuilding.count({ where: { tile: { ownerPlayerId: pid } } })).toBe(0);
    expect(await balances(pid)).toEqual({ food: 0, gems: 0, gold: 0, stone: 0, wood: 0 });

    await app.close();
  }, 120_000);

  it("restores normal affordability and deductions as soon as the policy is disabled", async () => {
    const app = await buildApp();
    const ctx = await setupPlayer(app, "dev-off@example.com", "DevOff");
    const pid = await playerIdOf("DevOff");
    const caps = await makeWorldFor(["DevOff"]);
    const url = `/api/world/tiles/${caps.DevOff!.x}/${caps.DevOff!.y}/buildings`;

    setDevResourcesTestOverride(true);
    await zeroBalances(pid);
    expect(
      (await app.inject({ method: "POST", url, headers: jsonHeaders(ctx), payload: { type: "farm" } })).statusCode,
    ).toBe(201);

    setDevResourcesTestOverride(false);
    const denied = await app.inject({
      method: "POST",
      url: `${url}/farm/upgrade`,
      headers: authHeaders(ctx),
    });
    expect(denied.statusCode).toBe(400);
    expect(denied.json().error.code).toBe("INSUFFICIENT");
    expect(
      (await prisma.territoryBuilding.findFirstOrThrow({ where: { tile: { ownerPlayerId: pid }, type: "farm" } })).level,
    ).toBe(1);
    expect(await balances(pid)).toEqual({ food: 0, gems: 0, gold: 0, stone: 0, wood: 0 });

    await app.close();
  }, 120_000);
});
