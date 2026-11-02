import { beforeEach, describe, expect, it } from "vitest";
import { buildApp, prisma } from "../src/app.js";
import { gameConfig } from "../src/game/config.js";
import { generateGrid } from "../src/game/world/layout.js";
import { cleanDb, cookieHeader, getCsrf, mergeCookieHeaders, parseSetCookies } from "./helpers.js";

const TEST_SEED = "world-api-test-seed";
const SIZE = 8;

async function setupWorldAndPlayer(app: Awaited<ReturnType<typeof buildApp>>, email: string, name: string) {
  const csrf = await getCsrf(app);
  const h = { ...csrf.headers, "content-type": "application/json" };
  await app.inject({ method: "POST", url: "/api/auth/register", headers: h, payload: { email, password: "password123" } });
  const login = await app.inject({ method: "POST", url: "/api/auth/login", headers: h, payload: { email, password: "password123" } });
  const sessionJar = parseSetCookies(login);
  const auth = { "x-csrf-token": csrf.token, ...mergeCookieHeaders(csrf.jar, sessionJar), "content-type": "application/json" };
  const created = await app.inject({
    method: "POST",
    url: "/api/players",
    headers: auth,
    payload: { displayName: name, classId: "warden" },
  });
  expect(created.statusCode).toBe(201);

  const world = await prisma.world.create({ data: { name: "main", size: SIZE, seed: TEST_SEED } });
  const grid = generateGrid(TEST_SEED, SIZE);
  for (let i = 0; i < grid.length; i += 200) {
    await prisma.tile.createMany({
      data: grid.slice(i, i + 200).map((t) => ({ worldId: world.id, x: t.x, y: t.y, terrain: t.terrain })),
    });
  }
  const player = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: name.toLowerCase() } });
  // Capital on a known land tile: find first non-water tile.
  const land = await prisma.tile.findFirstOrThrow({ where: { worldId: world.id, NOT: { terrain: "water" } }, orderBy: [{ y: "asc" }, { x: "asc" }] });
  await prisma.tile.update({ where: { id: land.id }, data: { ownerPlayerId: player.id, isCapital: true } });
  return { csrf, sessionJar, capital: { x: land.x, y: land.y } };
}

describe("world API", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("requires auth and reports missing world", async () => {
    const app = await buildApp();
    expect((await app.inject({ method: "GET", url: "/api/world" })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/api/world/tiles?minX=0&maxX=1&minY=0&maxY=1" })).statusCode).toBe(401);

    const csrf = await getCsrf(app);
    const h = { ...csrf.headers, "content-type": "application/json" };
    await app.inject({ method: "POST", url: "/api/auth/register", headers: h, payload: { email: "w0@example.com", password: "password123" } });
    const login = await app.inject({ method: "POST", url: "/api/auth/login", headers: h, payload: { email: "w0@example.com", password: "password123" } });
    const me = await app.inject({ method: "GET", url: "/api/world", headers: { cookie: cookieHeader(parseSetCookies(login)) } });
    expect(me.statusCode).toBe(404);
    expect(me.json().error.code).toBe("NO_WORLD");
    await app.close();
  });

  it("returns meta with capital, exact bbox sets in order, and owner names without emails", async () => {
    const app = await buildApp();
    const { sessionJar, capital } = await setupWorldAndPlayer(app, "w1@example.com", "WorldWalker");
    const cookie = { cookie: cookieHeader(sessionJar) };

    const meta = await app.inject({ method: "GET", url: "/api/world", headers: cookie });
    expect(meta.statusCode).toBe(200);
    expect(meta.json().data).toMatchObject({ name: "main", size: SIZE, tileCount: SIZE * SIZE, myCapital: capital });

    const full = await app.inject({
      method: "GET",
      url: `/api/world/tiles?minX=0&maxX=${SIZE - 1}&minY=0&maxY=${SIZE - 1}`,
      headers: cookie,
    });
    expect(full.statusCode).toBe(200);
    const tiles = full.json().data.tiles as { x: number; y: number }[];
    expect(tiles).toHaveLength(SIZE * SIZE);
    // Ordered by y, then x.
    for (let i = 1; i < tiles.length; i++) {
      const prev = tiles[i - 1]!;
      const cur = tiles[i]!;
      expect(cur.y > prev.y || (cur.y === prev.y && cur.x > prev.x)).toBe(true);
    }

    const part = await app.inject({ method: "GET", url: "/api/world/tiles?minX=2&maxX=3&minY=1&maxY=2", headers: cookie });
    const subset = part.json().data.tiles as { x: number; y: number }[];
    expect(subset.map((t) => [t.x, t.y])).toEqual([[2, 1], [3, 1], [2, 2], [3, 2]]);

    // Ownership visible, emails never leak.
    const raw = JSON.stringify(full.json());
    expect(raw).not.toContain("w1@example.com");
    expect(raw).not.toContain("email");
    expect(raw).toContain("WorldWalker");

    // Unique coordinates enforced at the database level.
    const world = await prisma.world.findUniqueOrThrow({ where: { name: "main" } });
    await expect(
      prisma.tile.create({ data: { worldId: world.id, x: 0, y: 0, terrain: "plains" } }),
    ).rejects.toMatchObject({ code: "P2002" });
    await app.close();
  });

  it("rejects bad viewports and honors the configurable tile cap", async () => {
    const app = await buildApp();
    const { sessionJar } = await setupWorldAndPlayer(app, "w2@example.com", "BorderLord");
    const cookie = { cookie: cookieHeader(sessionJar) };
    const q = (s: string) => app.inject({ method: "GET", url: `/api/world/tiles?${s}`, headers: cookie });

    expect((await q("minX=5&maxX=2&minY=0&maxY=2")).json().error.code).toBe("VALIDATION");
    expect((await q("minX=-1&maxX=2&minY=0&maxY=2")).json().error.code).toBe("OUT_OF_BOUNDS");
    expect((await q(`minX=0&maxX=${SIZE}&minY=0&maxY=2`)).json().error.code).toBe("OUT_OF_BOUNDS");

    // maxViewportTiles is config, not hard-coded: shrink it and refetch.
    const original = gameConfig.world.maxViewportTiles;
    (gameConfig.world as { maxViewportTiles: number }).maxViewportTiles = 4;
    try {
      const res = await q("minX=0&maxX=2&minY=0&maxY=2");
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe("VIEWPORT_TOO_LARGE");
    } finally {
      (gameConfig.world as { maxViewportTiles: number }).maxViewportTiles = original;
    }
    await app.close();
  });
});
