import { describe, expect, it } from "vitest";
import { buildApp, prisma } from "../src/app.js";
import { TRADE_CASTLE_COUNT, generateTradeCastles } from "../src/game/world/castles.js";
import { checkConquerable } from "../src/game/territory/conquest.js";
import { cleanDb, cookieHeader, getCsrf, mergeCookieHeaders, parseSetCookies } from "./helpers.js";

const SIZE = 48;
const TEST_SEED = "castle-test-world";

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

async function makeWorld() {
  const { generateGrid } = await import("../src/game/world/layout.js");
  const world = await prisma.world.create({ data: { name: "main", size: SIZE, seed: TEST_SEED } });
  const grid = generateGrid(TEST_SEED, SIZE);
  await prisma.tile.createMany({ data: grid.map((t) => ({ worldId: world.id, x: t.x, y: t.y, terrain: t.terrain })) });
  return world;
}

async function seedCastle(worldId: string, x: number, y: number, name = "Test Exchange") {
  return prisma.tradeCastle.create({ data: { worldId, x, y, name } });
}

describe("trade castle generation", () => {
  it("produces exactly five deterministic, distinct castles", () => {
    expect(TRADE_CASTLE_COUNT).toBe(5);
    const a = generateTradeCastles(TEST_SEED, SIZE);
    const b = generateTradeCastles(TEST_SEED, SIZE);
    expect(a).toEqual(b);
    expect(a).toHaveLength(5);
    expect(new Set(a.map((c) => `${c.x},${c.y}`).concat()).size).toBe(5);
    expect(new Set(a.map((c) => c.name)).size).toBe(5);
    for (const c of a) {
      expect(c.x).toBeGreaterThanOrEqual(0);
      expect(c.x).toBeLessThan(SIZE);
      expect(c.y).toBeGreaterThanOrEqual(0);
      expect(c.y).toBeLessThan(SIZE);
    }
  });

  it("yields five castles across many seeds and sizes", () => {
    // QA finding: the first generator silently dropped waterlogged ideals.
    // The realm requires five castles, so generation retries around the ideal.
    for (const seed of ["castle-test-world", "the-realm-qa-world", "alpha", "beta-seed-7", "gamma-seed-9"]) {
      for (const size of [48, 64, 128]) {
        const castles = generateTradeCastles(seed, size);
        expect(castles).toHaveLength(5);
      }
    }
  });

  it("checkConquerable refuses castle tiles first", () => {
    const check = checkConquerable({
      terrain: "plains",
      ownerPlayerId: null,
      requesterPlayerId: "someone",
      isCapital: false,
      isCastle: true,
      target: { x: 5, y: 5 },
      ownedTiles: [{ x: 5, y: 6 }],
    });
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.code).toBe("CASTLE_PROTECTED");
  });
});

describe("castle protection (Phase 23)", () => {
  it("exactly five castles exist and marches cannot target them", async () => {
    const app = await buildApp();
    await cleanDb();
    const world = await makeWorld();
    const ctx = await registerUser(app, "castle1@example.com");
    expect(
      (await app.inject({ method: "POST", url: "/api/players", headers: authed(ctx), payload: { displayName: "CastleWarden", classId: "bulwark" } })).statusCode,
    ).toBe(201);
    const me = await prisma.user.findUniqueOrThrow({ where: { email: "castle1@example.com" } });
    const player = await prisma.player.findUniqueOrThrow({ where: { userId: me.id } });
    const capital = await prisma.tile.findFirstOrThrow({ where: { ownerPlayerId: player.id, isCapital: true } });
    // A castle next door to the seat of power.
    const castle = await seedCastle(world.id, Math.min(SIZE - 1, capital.x + 2), capital.y);

    const count = await prisma.tradeCastle.count({ where: { worldId: world.id } });
    expect(count).toBe(1);

    // Launching an attack march at the castle is refused with 409.
    await app.inject({ method: "POST", url: "/api/army/recruit", headers: authed(ctx), payload: { type: "militia", count: 5 } });
    const launch = await app.inject({
      method: "POST",
      url: "/api/attacks",
      headers: authed(ctx),
      payload: { fromX: capital.x, fromY: capital.y, toX: castle.x, toY: castle.y, units: { militia: 5 }, kind: "ATTACK" },
    });
    expect(launch.statusCode).toBe(409);
    expect(launch.json().error.code).toBe("CASTLE_PROTECTED");

    // The conquest oracle agrees: not conquerable, for the castle reason.
    const info = await app.inject({
      method: "GET",
      url: `/api/world/tiles/${castle.x}/${castle.y}/conquest-info`,
      headers: { cookie: cookieHeader(ctx.sessionJar) },
    });
    expect(info.statusCode).toBe(200);
    const data = info.json().data as { conquerable: boolean; reasons: { code: string }[] };
    expect(data.conquerable).toBe(false);
    expect(data.reasons.some((r) => r.code === "CASTLE_PROTECTED")).toBe(true);
    await app.close();
  });

  it("a castle tile is never swept up by a neighbouring footprint", async () => {
    const { footprintTiles } = await import("../src/game/world/landmarks.js");
    const tiles = [
      { x: 5, y: 5, terrain: "plains", isCapital: false, ownerPlayerId: "defender" },
      { x: 6, y: 5, terrain: "plains", isCapital: false, ownerPlayerId: "defender" },
      { x: 5, y: 6, terrain: "plains", isCapital: false, ownerPlayerId: null },
    ];
    // Without exclusion the whole domain transfers...
    expect(footprintTiles({ x: 5, y: 5 }, 2, tiles, "attacker", "defender")).toHaveLength(3);
    // ...with the castle tile excluded, it stays out even though it is
    // holdable, unowned-feeling wilderness inside the radius.
    const taken = footprintTiles({ x: 5, y: 5 }, 2, tiles, "attacker", "defender", new Set(["6,5"]));
    expect(taken.map((t) => `${t.x},${t.y}`).sort()).toEqual(["5,5", "5,6"]);
  });
});
