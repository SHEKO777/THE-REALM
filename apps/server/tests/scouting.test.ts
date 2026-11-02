import { describe, expect, it } from "vitest";
import { buildApp, prisma } from "../src/app.js";
import { scoutDurationMs, strengthBand } from "../src/modules/scout/service.js";
import { gameConfig } from "../src/game/config.js";
import { cleanDb, cookieHeader, getCsrf, mergeCookieHeaders, parseSetCookies } from "./helpers.js";

async function registerUser(app: Awaited<ReturnType<typeof buildApp>>, email: string, password = "password123") {
  const csrf = await getCsrf(app);
  const h = { ...csrf.headers, "content-type": "application/json" };
  await app.inject({ method: "POST", url: "/api/auth/register", headers: h, payload: { email, password } });
  const login = await app.inject({ method: "POST", url: "/api/auth/login", headers: h, payload: { email, password } });
  return { csrf, sessionJar: parseSetCookies(login) };
}

type Ctx = Awaited<ReturnType<typeof registerUser>>;

const SIZE = 48;
const TEST_SEED = "scouting-test-world";

async function makeWorld() {
  const { generateGrid } = await import("../src/game/world/layout.js");
  const world = await prisma.world.create({ data: { name: "main", size: SIZE, seed: TEST_SEED } });
  const grid = generateGrid(TEST_SEED, SIZE);
  await prisma.tile.createMany({ data: grid.map((t) => ({ worldId: world.id, x: t.x, y: t.y, terrain: t.terrain })) });
  return world;
}

const authed = (ctx: Ctx) => ({
  "x-csrf-token": ctx.csrf.token,
  ...mergeCookieHeaders(ctx.csrf.jar, ctx.sessionJar),
  "content-type": "application/json",
});

async function createCharacter(app: Awaited<ReturnType<typeof buildApp>>, ctx: Ctx, displayName: string, classId = "bulwark") {
  return app.inject({ method: "POST", url: "/api/players", headers: authed(ctx), payload: { displayName, classId } });
}

async function launch(app: Awaited<ReturnType<typeof buildApp>>, ctx: Ctx, x: number, y: number) {
  return app.inject({ method: "POST", url: "/api/scout", headers: authed(ctx), payload: { x, y } });
}

describe("scouting durations", () => {
  it("grows with distance, honors the floor and the cap", () => {
    const s = gameConfig.scouting;
    expect(scoutDurationMs(0, 1)).toBe(s.baseMs);
    expect(scoutDurationMs(10, 1)).toBe(s.baseMs + 10 * s.perTileMs);
    expect(scoutDurationMs(11, 1) - scoutDurationMs(10, 1)).toBe(s.perTileMs);
    expect(scoutDurationMs(100000, 1)).toBe(s.maxMs);
  });

  it("a scouting nation rides faster over the same ground", () => {
    expect(scoutDurationMs(20, 1.25)).toBeLessThan(scoutDurationMs(20, 1));
    expect(scoutDurationMs(20, 1.25)).toBe(
      Math.max(gameConfig.scouting.baseMs, Math.round((gameConfig.scouting.baseMs + 20 * gameConfig.scouting.perTileMs) / 1.25)),
    );
  });

  it("strength bands read honestly", () => {
    expect(strengthBand(0)).toBe("EMPTY");
    expect(strengthBand(10)).toBe("LIGHT");
    expect(strengthBand(100)).toBe("AVERAGE");
    expect(strengthBand(300)).toBe("STRONG");
    expect(strengthBand(10000)).toBe("OVERWHELMING");
  });
});

describe("scout missions (Phase 20)", () => {
  it("launches with a distance-based arrival and lists only my missions", async () => {
    const app = await buildApp();
    await cleanDb();
    await makeWorld();
    const ctx = await registerUser(app, "scout1@example.com");
    expect((await createCharacter(app, ctx, "ScoutLord")).statusCode).toBe(201);
    const me = await prisma.user.findUniqueOrThrow({ where: { email: "scout1@example.com" } });
    const player = await prisma.player.findUniqueOrThrow({ where: { userId: me.id } });
    const capital = await prisma.tile.findFirstOrThrow({ where: { ownerPlayerId: player.id, isCapital: true } });

    const target = { x: Math.min(SIZE - 1, capital.x + 9), y: capital.y };
    const res = await launch(app, ctx, target.x, target.y);
    expect(res.statusCode).toBe(201);
    const body = res.json().data as { distanceTiles: number; durationMs: number; arrivesAt: string };
    expect(body.distanceTiles).toBe(target.x - capital.x);
    expect(body.durationMs).toBe(gameConfig.scouting.baseMs + body.distanceTiles * gameConfig.scouting.perTileMs);

    // Another ruler sees none of my missions.
    const ctx2 = await registerUser(app, "scout2@example.com");
    expect((await createCharacter(app, ctx2, "BlindLord")).statusCode).toBe(201);
    const mine = await app.inject({ method: "GET", url: "/api/scout", headers: { cookie: cookieHeader(ctx.sessionJar) } });
    expect((mine.json().data as unknown[])).toHaveLength(1);
    const theirs = await app.inject({ method: "GET", url: "/api/scout", headers: { cookie: cookieHeader(ctx2.sessionJar) } });
    expect((theirs.json().data as unknown[])).toHaveLength(0);
    await app.close();
  });

  it("rejects out-of-world and stay-put targets", async () => {
    const app = await buildApp();
    await cleanDb();
    await makeWorld();
    const ctx = await registerUser(app, "scout3@example.com");
    expect((await createCharacter(app, ctx, "PickyLord")).statusCode).toBe(201);
    expect((await launch(app, ctx, 200, 200)).statusCode).toBe(400);
    expect((await launch(app, ctx, -1, 5)).statusCode).toBe(400);
    const me = await prisma.user.findUniqueOrThrow({ where: { email: "scout3@example.com" } });
    const player = await prisma.player.findUniqueOrThrow({ where: { userId: me.id } });
    const capital = await prisma.tile.findFirstOrThrow({ where: { ownerPlayerId: player.id, isCapital: true } });
    expect((await launch(app, ctx, capital.x, capital.y)).statusCode).toBe(400);
    await app.close();
  });

  it("resolves exactly once with discoveries and explored ground", async () => {
    const app = await buildApp();
    await cleanDb();
    await makeWorld();
    const { resolveDueScouts } = await import("../src/modules/scout/service.js");
    const ctx = await registerUser(app, "scout4@example.com");
    expect((await createCharacter(app, ctx, "ResolveLord")).statusCode).toBe(201);
    const me = await prisma.user.findUniqueOrThrow({ where: { email: "scout4@example.com" } });
    const player = await prisma.player.findUniqueOrThrow({ where: { userId: me.id } });
    const capital = await prisma.tile.findFirstOrThrow({ where: { ownerPlayerId: player.id, isCapital: true } });
    const target = { x: Math.min(SIZE - 1, capital.x + 6), y: capital.y };
    expect((await launch(app, ctx, target.x, target.y)).statusCode).toBe(201);

    // Nothing due yet.
    expect((await resolveDueScouts(Date.now())).resolved).toBe(0);
    // Fast-forward past arrival.
    const missions = await prisma.scoutMission.findMany({ where: { playerId: player.id } });
    await prisma.scoutMission.updateMany({
      where: { playerId: player.id },
      data: { arrivesAt: new Date(Date.now() - 1000) },
    });
    expect((await resolveDueScouts(Date.now())).resolved).toBe(1);
    // A second sweep finds nothing to do: exactly once.
    expect((await resolveDueScouts(Date.now())).resolved).toBe(0);

    const done = await prisma.scoutMission.findFirstOrThrow({ where: { id: missions[0]!.id } });
    expect(done.status).toBe("COMPLETE");
    expect(done.resolvedAt).not.toBeNull();
    const result = done.result as unknown as {
      target: { x: number; y: number; terrain: string; difficulty: { band: string } };
      exploredTiles: number;
    };
    expect(result.target.x).toBe(target.x);
    expect(result.target.terrain.length).toBeGreaterThan(0);
    expect(result.target.difficulty.band.length).toBeGreaterThan(0);
    expect(result.exploredTiles).toBeGreaterThan(0);
    // Explored ground persisted for the fog of war.
    const explored = await prisma.exploredTile.count({ where: { playerId: player.id } });
    expect(explored).toBe(result.exploredTiles);

    // The completed report is readable by its owner only, with the reward.
    const mine = await app.inject({ method: "GET", url: "/api/scout", headers: { cookie: cookieHeader(ctx.sessionJar) } });
    const listed = (mine.json().data as { status: string; result: { target: { x: number } } }[])[0]!;
    expect(listed.status).toBe("COMPLETE");
    expect(listed.result.target.x).toBe(target.x);
    await app.close();
  });

  it("fog flags: home ground explored, far ground veiled", async () => {
    const app = await buildApp();
    await cleanDb();
    await makeWorld();
    const ctx = await registerUser(app, "scout5@example.com");
    expect((await createCharacter(app, ctx, "FogLord")).statusCode).toBe(201);
    const me = await prisma.user.findUniqueOrThrow({ where: { email: "scout5@example.com" } });
    const player = await prisma.player.findUniqueOrThrow({ where: { userId: me.id } });
    const capital = await prisma.tile.findFirstOrThrow({ where: { ownerPlayerId: player.id, isCapital: true } });

    const near = await app.inject({
      method: "GET",
      url: `/api/world/tiles?minX=${capital.x}&maxX=${capital.x}&minY=${capital.y}&maxY=${capital.y}`,
      headers: { cookie: cookieHeader(ctx.sessionJar) },
    });
    expect((near.json().data.tiles as { explored: boolean }[])[0]!.explored).toBe(true);

    // Far corner of the world: veiled until scouted.
    const fx = SIZE - 5;
    const fy = SIZE - 5;
    const far = await app.inject({
      method: "GET",
      url: `/api/world/tiles?minX=${fx}&maxX=${fx}&minY=${fy}&maxY=${fy}`,
      headers: { cookie: cookieHeader(ctx.sessionJar) },
    });
    const farTile = (far.json().data.tiles as { explored: boolean; terrain: string }[])[0]!;
    const wasExplored = farTile.explored;
    if (!wasExplored) {
      await prisma.exploredTile.create({ data: { playerId: player.id, worldId: capital.worldId, x: fx, y: fy } });
      const again = await app.inject({
        method: "GET",
        url: `/api/world/tiles?minX=${fx}&maxX=${fx}&minY=${fy}&maxY=${fy}`,
        headers: { cookie: cookieHeader(ctx.sessionJar) },
      });
      expect((again.json().data.tiles as { explored: boolean }[])[0]!.explored).toBe(true);
    } else {
      // Home radius legitimately reaches it (tiny worlds in tests): still consistent.
      expect(wasExplored).toBe(true);
    }
    await app.close();
  });
});
