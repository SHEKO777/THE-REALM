// Map Phase 13: kingdom birth in the region world. A new ruler gets a random
// starting area (CAS-reserved, never rerolled), EXACTLY its six approved
// regions, a capital landmark with D7's radius 0, and world/spawn links — all
// atomically. The eleventh kingdom is refused with SPAWNS_FULL, concurrent
// registrations never overlap, and every grid-only surface refuses region
// rulers with a clear 409.
import { beforeEach, describe, expect, it } from "vitest";
import { buildApp, prisma } from "../src/app.js";
import { LANDMARK_SPECS } from "../src/game/world/landmarks.js";
import { REGION_WORLD_NAME, seedRegionWorld } from "../src/scripts/seed-region-world.js";
import { cleanDb, getCsrf, mergeCookieHeaders, parseSetCookies } from "./helpers.js";

type Ctx = { csrf: { token: string; jar: Record<string, string> }; sessionJar: Record<string, string> };

async function createKingdom(
  app: Awaited<ReturnType<typeof buildApp>>,
  email: string,
  name: string,
): Promise<{ ctx: Ctx; res: Awaited<ReturnType<typeof app.inject>> }> {
  const csrf = await getCsrf(app);
  const h = { ...csrf.headers, "content-type": "application/json" };
  await app.inject({ method: "POST", url: "/api/auth/register", headers: h, payload: { email, password: "password123" } });
  const login = await app.inject({ method: "POST", url: "/api/auth/login", headers: h, payload: { email, password: "password123" } });
  const sessionJar = parseSetCookies(login);
  const ctx: Ctx = { csrf, sessionJar };
  const res = await app.inject({
    method: "POST",
    url: "/api/players",
    headers: { ...authHeaders(ctx), "content-type": "application/json" },
    payload: { displayName: name, classId: "warden" },
  });
  return { ctx, res };
}

function authHeaders(ctx: Ctx) {
  return { "x-csrf-token": ctx.csrf.token, ...mergeCookieHeaders(ctx.csrf.jar, ctx.sessionJar) };
}

describe("region world spawns", () => {
  beforeEach(async () => {
    await cleanDb();
    await seedRegionWorld(prisma);
  });

  it("binds a new kingdom to exactly its six approved regions, atomically", async () => {
    const app = await buildApp();
    const { res } = await createKingdom(app, "r1@example.com", "RegentOne");
    expect(res.statusCode).toBe(201);

    const player = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "regentone" } });
    const world = await prisma.world.findUniqueOrThrow({ where: { name: REGION_WORLD_NAME } });
    expect(player.worldId).toBe(world.id);
    expect(player.spawnId).not.toBeNull();

    // Exactly the spawn's six regions — never a seventh tile.
    const owned = await prisma.tile.findMany({ where: { worldId: world.id, ownerPlayerId: player.id } });
    expect(owned).toHaveLength(6);
    const spawn = await prisma.kingdomSpawn.findUniqueOrThrow({
      where: { id: player.spawnId as string },
      include: { tiles: true },
    });
    expect(new Set(owned.map((t) => t.id))).toEqual(new Set(spawn.tiles.map((t) => t.tileId)));

    // Castle region is the capital; the reservation mirrors the player.
    const capital = owned.find((t) => t.isCapital);
    expect(capital?.id).toBe(spawn.castleTileId);
    expect(spawn.reservedByPlayerId).toBe(player.id);
    expect(spawn.reservedAt).not.toBeNull();

    // D7 (approved): the capital landmark carries radius 0 — the six
    // CAS-claimed regions ARE the domain. Kind and naming follow the grid
    // convention, so fortification and protection readers (kind-derived) are
    // untouched; radius only ever fed conquest footprint/preview.
    const landmark = await prisma.landmark.findUniqueOrThrow({
      where: { worldId_x_y: { worldId: world.id, x: (capital as { x: number }).x, y: (capital as { y: number }).y } },
    });
    expect(landmark).toMatchObject({ kind: "CAPITAL", radius: 0, name: "RegentOne Keep" });
    expect(LANDMARK_SPECS.CAPITAL.fortification).toBe(12);

    // Radius 0 grants nothing beyond the six: no footprint sweep, ever.
    const stray = await prisma.tile.count({
      where: { worldId: world.id, ownerPlayerId: player.id, id: { notIn: spawn.tiles.map((t) => t.tileId) } },
    });
    expect(stray).toBe(0);
    await app.close();
  }, 120_000);

  it("publishes the ten approved areas, keyed by server-owned region ids", async () => {
    const app = await buildApp();
    const { ctx, res } = await createKingdom(app, "r2@example.com", "RegentTwo");
    expect(res.statusCode).toBe(201);
    const player = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "regenttwo" } });

    const cat = await app.inject({ method: "GET", url: "/api/world/spawns", headers: authHeaders(ctx) });
    expect(cat.statusCode).toBe(200);
    const data = cat.json().data as {
      world: { name: string; kind: string };
      spawns: {
        index: number;
        name: string;
        center: { x: number; y: number };
        radius: number;
        castleRegionKey: string;
        regionKeys: string[];
        reservedBy: { playerId: string; displayName: string } | null;
      }[];
    };
    expect(data.world).toMatchObject({ name: REGION_WORLD_NAME, kind: "region" });
    expect(data.spawns).toHaveLength(10);
    expect(data.spawns.map((s) => s.index)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

    // The outlines the map draws come from exactly the DB's region ids.
    const mine = data.spawns.find((s) => s.reservedBy?.playerId === player.id);
    expect(mine).toBeDefined();
    expect(mine?.regionKeys).toHaveLength(6);
    expect(mine?.radius).toBe(1642.0);
    const frozen = await prisma.kingdomSpawnTile.findMany({
      where: { spawn: { worldId: player.worldId, spawnIndex: (mine as { index: number }).index } },
      select: { tile: { select: { regionKey: true } } },
    });
    expect(new Set(mine?.regionKeys)).toEqual(new Set(frozen.map((t) => t.tile.regionKey)));

    // A second kingdom takes a DIFFERENT area with disjoint regions.
    const { res: second } = await createKingdom(app, "r3@example.com", "RegentThree");
    expect(second.statusCode).toBe(201);
    const two = await prisma.player.findMany({ select: { spawnId: true } });
    expect(two[0]?.spawnId).not.toBe(two[1]?.spawnId);
    await app.close();
  }, 120_000);

  it("reports sparse region state for the map", async () => {
    const app = await buildApp();
    const { ctx, res } = await createKingdom(app, "r6@example.com", "RegentSix");
    expect(res.statusCode).toBe(201);
    const player = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "regentsix" } });

    // Auth-gated like every world endpoint.
    expect((await app.inject({ method: "GET", url: "/api/world/regionmap" })).statusCode).toBe(401);

    const map = await app.inject({ method: "GET", url: "/api/world/regionmap", headers: authHeaders(ctx) });
    expect(map.statusCode).toBe(200);
    const data = map.json().data as {
      world: { name: string; kind: string; regionCount: number };
      myPlayerId: string | null;
      players: { id: string; displayName: string }[];
      regions: {
        regionKey: string;
        ownerId: string | null;
        isCapital: boolean;
        buildings: unknown[];
        landmark: { kind: string; name: string } | null;
      }[];
      armies: unknown[];
    };
    expect(data.world).toMatchObject({ name: REGION_WORLD_NAME, kind: "region", regionCount: 7482 });
    expect(data.myPlayerId).toBe(player.id);
    // Sparse: only regions that carry something — here, the kingdom's own six.
    expect(data.regions).toHaveLength(6);
    for (const r of data.regions) expect(r.ownerId).toBe(player.id);
    const capital = data.regions.find((r) => r.isCapital);
    expect(capital?.landmark).toMatchObject({ kind: "CAPITAL", name: "RegentSix Keep" });
    expect(data.players).toEqual([{ id: player.id, displayName: "RegentSix" }]);
    expect(data.armies).toEqual([]);
    await app.close();
  }, 120_000);

  it("refuses the eleventh kingdom with 409 SPAWNS_FULL and no partial state", async () => {
    // Per-route rate limits cap character creation at 5/min/app, so the ten
    // kingdoms span fresh app instances (limit store is per app); the spawn
    // bookkeeping itself is database-global either way.
    const app1 = await buildApp();
    const app2 = await buildApp();
    const app3 = await buildApp();
    for (let i = 1; i <= 5; i++) {
      const { res } = await createKingdom(app1, `full${i}@example.com`, `FullLord${i}`);
      expect(res.statusCode, `kingdom ${i}`).toBe(201);
    }
    for (let i = 6; i <= 10; i++) {
      const { res } = await createKingdom(app2, `full${i}@example.com`, `FullLord${i}`);
      expect(res.statusCode, `kingdom ${i}`).toBe(201);
    }
    const { res: eleventh } = await createKingdom(app3, "full11@example.com", "FullLordEleven");
    expect(eleventh.statusCode).toBe(409);
    expect(eleventh.json().error).toMatchObject({ code: "SPAWNS_FULL", message: "All 10 starting areas are occupied." });

    // No partial kingdom: the account exists, the player row never committed.
    const user = await prisma.user.findUniqueOrThrow({ where: { email: "full11@example.com" } });
    expect(await prisma.player.findUnique({ where: { userId: user.id } })).toBeNull();

    // Ten reservations, sixty owned regions, ten landmarks — nothing over- or
    // under-granted by the refused attempt.
    const world = await prisma.world.findUniqueOrThrow({ where: { name: REGION_WORLD_NAME } });
    expect(await prisma.kingdomSpawn.count({ where: { worldId: world.id, reservedByPlayerId: { not: null } } })).toBe(10);
    expect(await prisma.tile.count({ where: { worldId: world.id, ownerPlayerId: { not: null } } })).toBe(60);
    expect(await prisma.landmark.count({ where: { worldId: world.id } })).toBe(10);

    // Retrying is cleanly idempotent: the account never got a player row, so
    // the second attempt re-enters the same flow and meets the same pristine
    // refusal — no spawn, no region, no landmark consumed by either attempt.
    const retry = await createKingdom(app3, "full11@example.com", "FullLordEleven");
    expect(retry.res.statusCode).toBe(409);
    expect(retry.res.json().error).toMatchObject({ code: "SPAWNS_FULL", message: "All 10 starting areas are occupied." });
    expect(await prisma.tile.count({ where: { worldId: world.id, ownerPlayerId: { not: null } } })).toBe(60);
    expect(await prisma.player.count()).toBe(10);
    await app1.close();
    await app2.close();
    await app3.close();
  }, 120_000);

  it("grants concurrent registrations disjoint spawns and regions", async () => {
    // Six rulers race at once, two per app instance (per-route rate limits).
    const [app1, app2, app3] = [await buildApp(), await buildApp(), await buildApp()];
    const results = await Promise.all([
      createKingdom(app1, "race0@example.com", "Racer0"),
      createKingdom(app1, "race1@example.com", "Racer1"),
      createKingdom(app2, "race2@example.com", "Racer2"),
      createKingdom(app2, "race3@example.com", "Racer3"),
      createKingdom(app3, "race4@example.com", "Racer4"),
      createKingdom(app3, "race5@example.com", "Racer5"),
    ]);
    for (const [i, { res }] of results.entries()) expect(res.statusCode, `racer ${i}`).toBe(201);

    const players = await prisma.player.findMany();
    expect(players).toHaveLength(6);
    const spawnIds = new Set(players.map((p) => p.spawnId));
    expect(spawnIds.size).toBe(6); // never shared
    const world = await prisma.world.findUniqueOrThrow({ where: { name: REGION_WORLD_NAME } });
    const owned = await prisma.tile.findMany({ where: { worldId: world.id, ownerPlayerId: { not: null } } });
    expect(owned).toHaveLength(36); // 6 x 6, zero overlap
    for (const p of players) {
      const mine = await prisma.tile.count({ where: { worldId: world.id, ownerPlayerId: p.id } });
      expect(mine).toBe(6);
    }
    await app1.close();
    await app2.close();
    await app3.close();
  }, 120_000);

  it("refuses every grid-only surface to region rulers with 409", async () => {
    const app = await buildApp();
    const { ctx } = await createKingdom(app, "r5@example.com", "RegentFive");
    const H = authHeaders(ctx);

    // The one thing meta does: it FOLLOWS the ruler's own world (so the map
    // client can detect kind: "region" in Phase 13C) instead of refusing.
    const meta = await app.inject({ method: "GET", url: "/api/world", headers: H });
    expect(meta.statusCode).toBe(200);
    expect(meta.json().data).toMatchObject({ name: REGION_WORLD_NAME, kind: "region" });

    const gets = [
      "/api/world/tiles?minX=0&maxX=2&minY=0&maxY=2",
      "/api/world/tiles/1/1/buildings",
      "/api/world/tiles/1/1/conquest-info",
      "/api/scout",
      "/api/world/bosses",
      "/api/world/caravans",
    ];
    for (const url of gets) {
      const r = await app.inject({ method: "GET", url, headers: H });
      expect(r.statusCode, url).toBe(409);
      expect(r.json().error.code, url).toBe("NOT_AVAILABLE_IN_WORLD");
    }
    const caravan = await app.inject({
      method: "POST",
      url: "/api/caravans",
      headers: { ...H, "content-type": "application/json" },
      payload: { toX: 2, toY: 2 },
    });
    expect(caravan.statusCode).toBe(409);
    expect(caravan.json().error.code).toBe("NOT_AVAILABLE_IN_WORLD");
    await app.close();
  }, 120_000);

  it("keeps the legacy path when no region world exists, and never re-links old accounts", async () => {
    await cleanDb(); // no seed: registrations take the legacy path
    const app = await buildApp();
    const { res } = await createKingdom(app, "old@example.com", "OldLord");
    expect(res.statusCode).toBe(201);
    const player = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "oldlord" } });
    expect(player.worldId).toBeNull();
    expect(player.spawnId).toBeNull();

    // Seeding afterwards must not touch the existing account in any way.
    await seedRegionWorld(prisma);
    const after = await prisma.player.findUniqueOrThrow({ where: { id: player.id } });
    expect(after.worldId).toBeNull();
    expect(after.spawnId).toBeNull();
    await app.close();
  }, 120_000);
});
