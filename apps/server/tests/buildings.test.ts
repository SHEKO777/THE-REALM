import { beforeEach, describe, expect, it } from "vitest";
import { buildApp, prisma } from "../src/app.js";
import { cleanDb, cookieHeader, getCsrf, mergeCookieHeaders, parseSetCookies } from "./helpers.js";

const TEST_SEED = "buildings-test-seed";
const SIZE = 8;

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

async function setupWorldWithCapital(playerDisplayName: string) {
  const { generateGrid } = await import("../src/game/world/layout.js");
  const world = await prisma.world.create({ data: { name: "main", size: SIZE, seed: TEST_SEED } });
  const grid = generateGrid(TEST_SEED, SIZE);
  for (let i = 0; i < grid.length; i += 200) {
    await prisma.tile.createMany({
      data: grid.slice(i, i + 200).map((t) => ({ worldId: world.id, x: t.x, y: t.y, terrain: t.terrain })),
    });
  }
  const player = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: playerDisplayName.toLowerCase() } });
  const land = await prisma.tile.findFirstOrThrow({ where: { worldId: world.id, NOT: { terrain: "water" } }, orderBy: [{ y: "asc" }, { x: "asc" }] });
  await prisma.tile.update({ where: { id: land.id }, data: { ownerPlayerId: player.id, isCapital: true } });
  return { world, capital: { x: land.x, y: land.y }, playerId: player.id };
}

function authHeaders(ctx: Ctx) {
  return { "x-csrf-token": ctx.csrf.token, ...mergeCookieHeaders(ctx.csrf.jar, ctx.sessionJar) };
}

async function balances(playerId: string) {
  const rows = await prisma.playerResource.findMany({ where: { playerId } });
  return Object.fromEntries(rows.map((r) => [r.type, Number(r.amount)]));
}

describe("buildings", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("constructs a farm, deducts cost, logs event, boosts food rate", async () => {
    const app = await buildApp();
    const ctx = await setupPlayer(app, "b1@example.com", "BuilderOne");
    const { capital, playerId } = await setupWorldWithCapital("BuilderOne");

    const res = await app.inject({
      method: "POST", url: `/api/world/tiles/${capital.x}/${capital.y}/buildings`,
      headers: { ...authHeaders(ctx), "content-type": "application/json" }, payload: { type: "farm" },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().data).toMatchObject({ type: "farm", level: 1 });

    const b = await balances(playerId);
    expect(b.gold).toBeCloseTo(400 - 60, 6);
    expect(b.wood).toBeCloseTo(200 - 40, 6);

    const econ = await app.inject({ method: "GET", url: "/api/economy", headers: { cookie: cookieHeader(ctx.sessionJar) } });
    // Phase 16: the ONLY source of food income is this farm (18/h at level 1).
    expect(econ.json().data.productionLevels.food).toBe(1);
    expect(econ.json().data.ratesPerHour.food).toBeCloseTo(18, 6);

    const logs = await prisma.gameEventLog.findMany({ where: { playerId, eventType: "building.constructed" } });
    expect(logs).toHaveLength(1);
    await app.close();
  });

  it("rejects unowned tiles, duplicates, slots, max level, and insufficient funds", async () => {
    const app = await buildApp();
    const ctx = await setupPlayer(app, "b2@example.com", "BuilderTwo");
    const { world, capital, playerId } = await setupWorldWithCapital("BuilderTwo");
    const H = { ...authHeaders(ctx), "content-type": "application/json" };
    const url = `/api/world/tiles/${capital.x}/${capital.y}/buildings`;

    // Unowned wilderness tile.
    const wild = await prisma.tile.findFirstOrThrow({ where: { worldId: world.id, ownerPlayerId: null, NOT: { terrain: "water" } } });
    const notOwner = await app.inject({ method: "POST", url: `/api/world/tiles/${wild.x}/${wild.y}/buildings`, headers: H, payload: { type: "farm" } });
    expect(notOwner.statusCode).toBe(409);
    expect(notOwner.json().error.code).toBe("NOT_OWNER");

    // Normal tile: 2 slots.
    for (const t of ["farm", "sawmill"]) {
      const r = await app.inject({ method: "POST", url, headers: H, payload: { type: t } });
      expect(r.statusCode).toBe(201);
    }
    const dup = await app.inject({ method: "POST", url, headers: H, payload: { type: "farm" } });
    expect(dup.json().error.code).toBe("DUPLICATE_BUILDING");
    // Top up to afford slot test.
    const gold = await prisma.playerResource.findFirstOrThrow({ where: { playerId, type: "gold" } });
    await prisma.playerResource.update({ where: { id: gold.id }, data: { amount: 100000 } });
    const wood = await prisma.playerResource.findFirstOrThrow({ where: { playerId, type: "wood" } });
    await prisma.playerResource.update({ where: { id: wood.id }, data: { amount: 100000 } });
    const stone = await prisma.playerResource.findFirstOrThrow({ where: { playerId, type: "stone" } });
    await prisma.playerResource.update({ where: { id: stone.id }, data: { amount: 100000 } });
    // Capital tile: 6 slots (warden adds none). farm + sawmill are used, so
    // quarry, mine, gem_mine and warehouse fill it; the 7th type does not fit.
    for (const t of ["quarry", "mine", "gem_mine", "warehouse"]) {
      const r = await app.inject({ method: "POST", url, headers: H, payload: { type: t } });
      expect(r.statusCode).toBe(201);
    }
    const seventh = await app.inject({ method: "POST", url, headers: H, payload: { type: "barracks" } });
    expect(seventh.statusCode).toBe(409);
    expect(seventh.json().error.code).toBe("NO_SLOT");

    // Upgrade to max (10) then beyond.
    for (let i = 0; i < 9; i++) {
      const up = await app.inject({ method: "POST", url: `/api/world/tiles/${capital.x}/${capital.y}/buildings/farm/upgrade`, headers: authHeaders(ctx) });
      expect(up.statusCode).toBe(200);
    }
    const over = await app.inject({ method: "POST", url: `/api/world/tiles/${capital.x}/${capital.y}/buildings/farm/upgrade`, headers: authHeaders(ctx) });
    expect(over.statusCode).toBe(409);
    expect(over.json().error.code).toBe("MAX_LEVEL");

    // Insufficient funds leaves no row (fresh owned tile with free slots).
    await prisma.playerResource.updateMany({ where: { playerId }, data: { amount: 0 } });
    const extra = await prisma.tile.findFirstOrThrow({ where: { worldId: world.id, ownerPlayerId: null, NOT: { terrain: "water" } } });
    await prisma.tile.update({ where: { id: extra.id }, data: { ownerPlayerId: playerId } });
    const poor = await app.inject({ method: "POST", url: `/api/world/tiles/${extra.x}/${extra.y}/buildings`, headers: H, payload: { type: "mine" } });
    expect(poor.json().error.code).toBe("INSUFFICIENT");
    expect(await prisma.territoryBuilding.findMany({ where: { tileId: extra.id } })).toHaveLength(0);
    await app.close();
  });

  it("concurrent duplicate constructs yield exactly one success", async () => {
    const app = await buildApp();
    const ctx = await setupPlayer(app, "b3@example.com", "RacyBuilder");
    const { capital } = await setupWorldWithCapital("RacyBuilder");
    const H = { ...authHeaders(ctx), "content-type": "application/json" };
    const url = `/api/world/tiles/${capital.x}/${capital.y}/buildings`;
    const [r1, r2] = await Promise.all([
      app.inject({ method: "POST", url, headers: H, payload: { type: "farm" } }),
      app.inject({ method: "POST", url, headers: H, payload: { type: "farm" } }),
    ]);
    expect([r1.statusCode, r2.statusCode].sort()).toEqual([201, 409]);
    await app.close();
  });

  it("requires auth and CSRF, validates input", async () => {
    const app = await buildApp();
    expect((await app.inject({ method: "GET", url: "/api/world/tiles/1/1/buildings" })).statusCode).toBe(401);
    const ctx = await setupPlayer(app, "b4@example.com", "GuardedBuilder");
    const bad = await app.inject({
      method: "POST", url: "/api/world/tiles/1/1/buildings",
      headers: { ...authHeaders(ctx), "content-type": "application/json" }, payload: { type: "castle" },
    });
    expect(bad.statusCode).toBe(400);
    await app.close();
  });
});
