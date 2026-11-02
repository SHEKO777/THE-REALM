// Map Phase 13: region-keyed building routes — identical construction rules,
// costs and slots as the legacy world; only the addressing changes (region id
// instead of coordinates). Both directions of the capability gate are
// asserted: grid-only routes refuse region rulers, region routes refuse grid
// rulers, and ownership is always read from the tile rows themselves.
import { beforeEach, describe, expect, it } from "vitest";
import { buildApp, prisma } from "../src/app.js";
import { BUILDING_DEFS } from "../src/game/buildings/config.js";
import { REGION_WORLD_NAME, seedRegionWorld } from "../src/scripts/seed-region-world.js";
import { cleanDb, getCsrf, mergeCookieHeaders, parseSetCookies } from "./helpers.js";

type Ctx = { csrf: { token: string; jar: Record<string, string> }; sessionJar: Record<string, string> };

function authHeaders(ctx: Ctx) {
  return { "x-csrf-token": ctx.csrf.token, ...mergeCookieHeaders(ctx.csrf.jar, ctx.sessionJar) };
}

async function createKingdom(
  app: Awaited<ReturnType<typeof buildApp>>,
  email: string,
  name: string,
): Promise<Ctx> {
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
  expect(res.statusCode).toBe(201);
  return ctx;
}

async function balances(playerId: string) {
  const rows = await prisma.playerResource.findMany({ where: { playerId } });
  return Object.fromEntries(rows.map((r) => [r.type, Number(r.amount)])) as Record<string, number>;
}

async function ownedRegions(playerId: string) {
  const world = await prisma.world.findUniqueOrThrow({ where: { name: REGION_WORLD_NAME } });
  const tiles = await prisma.tile.findMany({
    where: { worldId: world.id, ownerPlayerId: playerId },
    select: { regionKey: true, isCapital: true },
  });
  return { world, tiles, normal: tiles.find((t) => !t.isCapital)!, capital: tiles.find((t) => t.isCapital)! };
}

describe("region buildings", () => {
  beforeEach(async () => {
    await cleanDb();
    await seedRegionWorld(prisma);
  });

  it("lists, constructs and upgrades a region exactly like a tile", async () => {
    const app = await buildApp();
    const ctx = await createKingdom(app, "c1@example.com", "CastellanOne");
    const player = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "castellanone" } });
    const { normal } = await ownedRegions(player.id);
    const url = `/api/world/regions/${normal.regionKey}/buildings`;
    const H = { ...authHeaders(ctx), "content-type": "application/json" };

    const before = await app.inject({ method: "GET", url, headers: H });
    expect(before.statusCode).toBe(200);
    expect(before.json().data).toMatchObject({ isOwner: true, slotsUsed: 0, buildings: [] });
    expect(before.json().data.tile).toMatchObject({ regionKey: normal.regionKey, isCapital: false });

    const beforeBal = await balances(player.id);
    const built = await app.inject({ method: "POST", url, headers: H, payload: { type: "farm" } });
    expect(built.statusCode).toBe(201);
    expect(built.json().data).toMatchObject({ type: "farm", level: 1 });
    const afterBal = await balances(player.id);
    const cost = BUILDING_DEFS.farm.costFor(1);
    expect(beforeBal.gold! - afterBal.gold!).toBe(cost.gold);
    expect(beforeBal.wood! - afterBal.wood!).toBe(cost.wood);
    expect(beforeBal.stone! - afterBal.stone!).toBe(cost.stone);

    const after = await app.inject({ method: "GET", url, headers: H });
    expect(after.json().data).toMatchObject({ slotsUsed: 1, buildings: [{ type: "farm", level: 1 }] });

    // No content-type: bodyless POSTs must not declare an empty JSON body.
    const upgraded = await app.inject({ method: "POST", url: `${url}/farm/upgrade`, headers: authHeaders(ctx) });
    expect(upgraded.statusCode).toBe(200);
    expect(upgraded.json().data).toMatchObject({ type: "farm", level: 2 });

    // The game log records the region id, not coordinates.
    const log = await prisma.gameEventLog.findFirstOrThrow({
      where: { playerId: player.id, eventType: "building.constructed" },
    });
    expect(log.payload).toMatchObject({ regionKey: normal.regionKey, type: "farm", level: 1 });
    await app.close();
  }, 120_000);

  it("enforces ownership, existence and slots with the legacy codes", async () => {
    const app = await buildApp();
    const ctxA = await createKingdom(app, "c2@example.com", "CastellanTwo");
    await createKingdom(app, "c3@example.com", "CastellanThree");
    const a = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "castellantwo" } });
    const b = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "castellanthree" } });
    const HA = { ...authHeaders(ctxA), "content-type": "application/json" };
    const { normal: regionA } = await ownedRegions(a.id);
    const { normal: regionB } = await ownedRegions(b.id);

    // Another ruler's region: owned, but not theirs.
    const notOwner = await app.inject({
      method: "POST",
      url: `/api/world/regions/${regionB.regionKey}/buildings`,
      headers: HA,
      payload: { type: "farm" },
    });
    expect(notOwner.statusCode).toBe(409);
    expect(notOwner.json().error.code).toBe("NOT_OWNER");

    // A region that does not exist at all (valid id shape, outside the map).
    const unknown = await app.inject({ method: "GET", url: "/api/world/regions/region-999999/buildings", headers: HA });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().error.code).toBe("NOT_FOUND");
    const unknownBuild = await app.inject({
      method: "POST",
      url: "/api/world/regions/region-999999/buildings",
      headers: HA,
      payload: { type: "farm" },
    });
    expect(unknownBuild.statusCode).toBe(404);
    expect(unknownBuild.json().error.code).toBe("NOT_FOUND");

    // Normal region: 3 base slots (same rule as a grid tile), then NO_SLOT.
    const url = `/api/world/regions/${regionA.regionKey}/buildings`;
    for (const t of ["farm", "sawmill", "quarry"]) {
      const r = await app.inject({ method: "POST", url, headers: HA, payload: { type: t } });
      expect(r.statusCode, t).toBe(201);
    }
    const dup = await app.inject({ method: "POST", url, headers: HA, payload: { type: "farm" } });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe("DUPLICATE_BUILDING");
    const full = await app.inject({ method: "POST", url, headers: HA, payload: { type: "mine" } });
    expect(full.statusCode).toBe(409);
    expect(full.json().error.code).toBe("NO_SLOT");

    // Upgrading a building that was never constructed (bodyless POST).
    const noSuch = await app.inject({ method: "POST", url: `${url}/mine/upgrade`, headers: authHeaders(ctxA) });
    expect(noSuch.statusCode).toBe(404);
    expect(noSuch.json().error.code).toBe("NO_BUILDING");
    await app.close();
  }, 120_000);

  it("refuses grid routes to region rulers and region routes to grid rulers", async () => {
    // Region ruler vs the legacy coordinate routes.
    const app = await buildApp();
    const ctx = await createKingdom(app, "c4@example.com", "CastellanFour");
    const H = { ...authHeaders(ctx), "content-type": "application/json" };
    const gridCalls = [
      await app.inject({ method: "GET", url: "/api/world/tiles/0/0/buildings", headers: H }),
      await app.inject({ method: "POST", url: "/api/world/tiles/0/0/buildings", headers: H, payload: { type: "farm" } }),
      // Bodyless upgrade: no content-type (the gate fires before any body).
      await app.inject({ method: "POST", url: "/api/world/tiles/0/0/buildings/farm/upgrade", headers: authHeaders(ctx) }),
    ];
    for (const r of gridCalls) {
      expect(r.statusCode).toBe(409);
      expect(r.json().error.code).toBe("NOT_AVAILABLE_IN_WORLD");
    }

    // CSRF is still required on the region routes.
    const noCsrf = await app.inject({
      method: "POST",
      url: "/api/world/regions/region-0/buildings",
      headers: { cookie: mergeCookieHeaders(ctx.csrf.jar, ctx.sessionJar).cookie },
      payload: { type: "farm" },
    });
    expect(noCsrf.statusCode).toBe(403);

    // Grid ruler (no region world in the database) vs the region routes.
    await cleanDb();
    const app2 = await buildApp();
    const legacy = await createKingdom(app2, "grid@example.com", "GridLord");
    const LH = { ...authHeaders(legacy), "content-type": "application/json" };
    const regionCalls = [
      await app2.inject({ method: "GET", url: "/api/world/regions/region-0/buildings", headers: LH }),
      await app2.inject({ method: "POST", url: "/api/world/regions/region-0/buildings", headers: LH, payload: { type: "farm" } }),
      await app2.inject({ method: "POST", url: "/api/world/regions/region-0/buildings/farm/upgrade", headers: authHeaders(legacy) }),
    ];
    for (const r of regionCalls) {
      expect(r.statusCode).toBe(409);
      expect(r.json().error.code).toBe("NO_REGION_WORLD");
    }
    await app.close();
    await app2.close();
  }, 120_000);

  it("builds on the capital region with the capital slot rule", async () => {
    const app = await buildApp();
    const ctx = await createKingdom(app, "c5@example.com", "CastellanFive");
    const player = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "castellanfive" } });
    const { capital } = await ownedRegions(player.id);
    // Top up like the legacy suite: the six types together exceed starting loot.
    await prisma.playerResource.updateMany({ where: { playerId: player.id }, data: { amount: 100000 } });
    const H = { ...authHeaders(ctx), "content-type": "application/json" };
    const url = `/api/world/regions/${capital.regionKey}/buildings`;

    // Capital: 6 slots; the seventh type does not fit.
    for (const t of ["farm", "sawmill", "quarry", "mine", "gem_mine", "warehouse"]) {
      const r = await app.inject({ method: "POST", url, headers: H, payload: { type: t } });
      expect(r.statusCode, t).toBe(201);
    }
    const seventh = await app.inject({ method: "POST", url, headers: H, payload: { type: "barracks" } });
    expect(seventh.statusCode).toBe(409);
    expect(seventh.json().error.code).toBe("NO_SLOT");

    const view = await app.inject({ method: "GET", url, headers: H });
    expect(view.json().data).toMatchObject({ slotsUsed: 6 });
    expect(view.json().data.tile).toMatchObject({ regionKey: capital.regionKey, isCapital: true });
    await app.close();
  }, 120_000);
});
