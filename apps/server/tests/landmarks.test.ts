// Phase 17: strategic locations, garrison positions and MOVE marches.
//
// Everything here runs on `the_realm_test` only (the suite's DB guard is
// untouched). Each suite builds its own world so landmark placement, footprint
// conquest and relocation are exercised against real rows and the real HTTP
// surface, not stubs.
import { beforeEach, describe, expect, it } from "vitest";
import { buildApp, prisma } from "../src/app.js";
import { resolveDueAttacks } from "../src/modules/combat/service.js";
import { footprintTiles, generateLandmarks, landmarkBudget, landmarkSpec } from "../src/game/world/landmarks.js";
import { isConquerableTerrain } from "../src/game/territory/conquest.js";
import { cleanDb, cookieHeader, getCsrf, mergeCookieHeaders, parseSetCookies } from "./helpers.js";

const TEST_SEED = "landmarks-test-seed";
const SIZE = 20;

type Ctx = { csrf: { token: string; jar: Record<string, string> }; sessionJar: Record<string, string> };

async function setupPlayer(
  app: Awaited<ReturnType<typeof buildApp>>,
  email: string,
  name: string,
  classId = "warlord",
): Promise<Ctx> {
  const csrf = await getCsrf(app);
  const h = { ...csrf.headers, "content-type": "application/json" };
  await app.inject({ method: "POST", url: "/api/auth/register", headers: h, payload: { email, password: "password123" } });
  const login = await app.inject({ method: "POST", url: "/api/auth/login", headers: h, payload: { email, password: "password123" } });
  const sessionJar = parseSetCookies(login);
  const auth = { "x-csrf-token": csrf.token, ...mergeCookieHeaders(csrf.jar, sessionJar), "content-type": "application/json" };
  const created = await app.inject({ method: "POST", url: "/api/players", headers: auth, payload: { displayName: name, classId } });
  expect(created.statusCode).toBe(201);
  return { csrf, sessionJar };
}

function authHeaders(ctx: Ctx) {
  return { "x-csrf-token": ctx.csrf.token, ...mergeCookieHeaders(ctx.csrf.jar, ctx.sessionJar), "content-type": "application/json" };
}

async function makeWorld() {
  const { generateGrid } = await import("../src/game/world/layout.js");
  const world = await prisma.world.create({ data: { name: "main", size: SIZE, seed: TEST_SEED } });
  const grid = generateGrid(TEST_SEED, SIZE);
  await prisma.tile.createMany({ data: grid.map((t) => ({ worldId: world.id, x: t.x, y: t.y, terrain: t.terrain })) });
  return world;
}

async function owner(displayName: string) {
  return prisma.player.findUniqueOrThrow({ where: { displayNameLower: displayName.toLowerCase() } });
}

async function giveCapital(worldId: string, displayName: string, orderBy: "first" | "last") {
  const p = await owner(displayName);
  const spot = await prisma.tile.findFirstOrThrow({
    where: { worldId, ownerPlayerId: null, NOT: { terrain: "water" } },
    orderBy: orderBy === "first" ? [{ y: "asc" }, { x: "asc" }] : [{ y: "desc" }, { x: "desc" }],
  });
  await prisma.tile.update({ where: { id: spot.id }, data: { ownerPlayerId: p.id, isCapital: true } });
  await prisma.user.update({ where: { id: p.userId }, data: { createdAt: new Date(Date.now() - 72 * 3_600_000) } });
  // Mirror `assignHomeland`: a seat is registered as a strategic location in the
  // same breath as the capital itself, so the two can never disagree.
  await prisma.landmark.upsert({
    where: { worldId_x_y: { worldId, x: spot.x, y: spot.y } },
    create: { worldId, x: spot.x, y: spot.y, kind: "CAPITAL", name: `${p.displayName} Keep`, radius: landmarkSpec("CAPITAL").radius },
    update: {},
  });
  return { x: spot.x, y: spot.y, playerId: p.id };
}

async function fund(displayName: string, amount = 100000) {
  const p = await owner(displayName);
  await prisma.playerResource.updateMany({ where: { playerId: p.id }, data: { amount } });
}

/** An unowned, holdable neighbour of `from`. */
async function adjacentConquerable(worldId: string, from: { x: number; y: number }) {
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const t = await prisma.tile.findFirst({
        where: {
          worldId,
          x: from.x + dx,
          y: from.y + dy,
          ownerPlayerId: null,
          terrain: { in: ["plains", "forest", "hill"] },
        },
      });
      if (t) return t;
    }
  }
  throw new Error("no conquerable neighbour");
}

async function forceArrival(attackId: string) {
  await prisma.attack.update({
    where: { id: attackId },
    data: { arrivesAt: new Date(Date.now() - 2000) },
  });
  return resolveDueAttacks();
}

/**
 * A neighbour of `near` that can hold a fortress of `radius` and still have at
 * least `minTiles` holdable, unowned tiles inside its domain — so the test
 * never depends on the local terrain being cooperative.
 */
async function findSite(worldId: string, near: { x: number; y: number }, radius: number, minTiles: number) {
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const t = await prisma.tile.findFirst({
        where: {
          worldId, x: near.x + dx, y: near.y + dy,
          ownerPlayerId: null, terrain: { in: ["plains", "forest", "hill"] },
        },
      });
      if (!t) continue;
      const n = await prisma.tile.count({
        where: {
          worldId,
          x: { gte: t.x - radius, lte: t.x + radius },
          y: { gte: t.y - radius, lte: t.y + radius },
          terrain: { in: ["plains", "forest", "hill"] },
          ownerPlayerId: null,
          NOT: { x: near.x, y: near.y },
        },
      });
      if (n >= minTiles) return t;
    }
  }
  throw new Error("no site with room for a fortress domain");
}

// ---------------------------------------------------------------------------
describe("landmark generation is pure and deterministic", () => {
  it("produces the same sites for the same seed, on holdable ground, spaced apart", async () => {
    const { terrainAt } = await import("../src/game/world/terrain.js");
    const a = generateLandmarks(TEST_SEED, 256);
    const b = generateLandmarks(TEST_SEED, 256);
    expect(a).toEqual(b);
    // The budget is a ceiling, not a promise: sites that cannot find a free,
    // holdable, sufficiently spaced spot are simply not placed.
    expect(a.length).toBeGreaterThan(0);
    expect(a.length).toBeLessThanOrEqual(landmarkBudget(256));
    // Distinct sites, spaced apart, every one on land that can actually be held.
    const seen = new Set(a.map((l) => `${l.x},${l.y}`));
    expect(seen.size).toBe(a.length);
    for (const l of a) {
      expect(l.x).toBeGreaterThan(0);
      expect(l.y).toBeGreaterThan(0);
      expect(l.x).toBeLessThan(255);
      expect(l.y).toBeLessThan(255);
      // Terrain is recomputed rather than carried, proving the generator is a
      // pure function of (seed, size) alone -- and every site lands on ground a
      // ruler can actually hold (plains, forest, hill or desert).
      expect(isConquerableTerrain(terrainAt(TEST_SEED, 256, l.x, l.y))).toBe(true);
      expect(l.name.length).toBeGreaterThan(0);
      expect(l.radius).toBeGreaterThanOrEqual(1);
    }
    // A different seed scatters a different map.
    expect(generateLandmarks("another-seed", 256)).not.toEqual(a);
  });

  it("gives each kind a footprint and walls", () => {
    expect(landmarkSpec("CAPITAL")).toEqual({ radius: 3, fortification: 12 });
    expect(landmarkSpec("FORTRESS").radius).toBe(2);
    expect(landmarkSpec("STRONGHOLD").radius).toBe(2);
    expect(landmarkSpec("OUTPOST").radius).toBe(1);
    expect(landmarkSpec("MINE_SITE").radius).toBe(1);
    // An unknown kind degrades to the weakest site rather than throwing, so a
    // read path can never 500 on a row written by a future version.
    expect(landmarkSpec("SOMETHING_NEW")).toEqual(landmarkSpec("OUTPOST"));
  });
});

describe("footprintTiles transfers a domain, never a neighbour's land", () => {
  const anchor = { x: 5, y: 5 };
  const tile = (x: number, y: number, over: Partial<{ terrain: string; isCapital: boolean; ownerPlayerId: string | null }> = {}) => ({
    id: `${x},${y}`,
    x,
    y,
    terrain: over.terrain ?? "plains",
    isCapital: over.isCapital ?? false,
    ownerPlayerId: over.ownerPlayerId ?? "rival",
  });

  it("takes everything inside the radius that belongs to the defeated holder", () => {
    const around = [
      tile(5, 5), tile(6, 5), tile(4, 5), tile(5, 6), tile(5, 4),
      tile(7, 7), // inside radius 2
      tile(9, 9), // outside radius 2
      tile(6, 6, { terrain: "water" }), // not holdable
      tile(4, 4, { isCapital: true }), // capitals never move
      tile(6, 4, { ownerPlayerId: "me" }), // already mine
      tile(4, 6, { ownerPlayerId: "third-party" }), // somebody else's
    ];
    const got = footprintTiles(anchor, 2, around, "me", "rival");
    const ids = got.map((t) => t.id);
    expect(ids).toContain("5,5");
    expect(ids).toContain("6,5");
    expect(ids).toContain("7,7");
    expect(ids).not.toContain("9,9");
    expect(ids).not.toContain("6,6");
    expect(ids).not.toContain("4,4");
    expect(ids).not.toContain("6,4");
    expect(ids).not.toContain("4,6");
  });

  it("includes the anchor even when the anchor is unholdable", () => {
    const around = [tile(5, 5, { terrain: "mountain" })];
    expect(footprintTiles(anchor, 1, around, "me", null).map((t) => t.id)).toEqual(["5,5"]);
  });
});

// ---------------------------------------------------------------------------
describe("the map is served real strategic locations and real buildings", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("exposes landmarks, and tiles carry the buildings and site actually there", async () => {
    const app = await buildApp();
    const a = await setupPlayer(app, "map1@example.com", "Cartographer");
    const world = await makeWorld();
    const cap = await giveCapital(world.id, "Cartographer", "first");
    await fund("Cartographer");

    // A real building on the capital, placed through the real endpoint.
    const built = await app.inject({
      method: "POST",
      url: `/api/world/tiles/${cap.x}/${cap.y}/buildings`,
      headers: authHeaders(a),
      payload: { type: "farm" },
    });
    expect(built.statusCode).toBe(201);

    // A neutral strategic site inside the viewport.
    const site = await adjacentConquerable(world.id, cap);
    await prisma.landmark.create({
      data: { worldId: world.id, x: site.x, y: site.y, kind: "OUTPOST", name: "Greywatch Redoubt", radius: 1 },
    });

    const tiles = await app.inject({
      method: "GET",
      url: `/api/world/tiles?minX=${Math.max(0, cap.x - 2)}&maxX=${cap.x + 2}&minY=${Math.max(0, cap.y - 2)}&maxY=${cap.y + 2}`,
      headers: { cookie: cookieHeader(a.sessionJar) },
    });
    expect(tiles.statusCode).toBe(200);
    const capTile = tiles.json().data.tiles.find((t: { x: number; y: number }) => t.x === cap.x && t.y === cap.y);
    // The building is described by type and level, not an anonymous count, so
    // the renderer can draw the structure that really exists.
    expect(capTile.buildings).toEqual([{ type: "farm", level: 1 }]);
    expect(capTile.buildingCount).toBe(1);
    expect(capTile.isCapital).toBe(true);
    expect(capTile.owner).toMatchObject({ displayName: "Cartographer" });
    const siteTile = tiles.json().data.tiles.find((t: { x: number; y: number }) => t.x === site.x && t.y === site.y);
    expect(capTile.landmark).toMatchObject({ kind: "CAPITAL" });
    expect(siteTile.landmark).toMatchObject({ kind: "OUTPOST", name: "Greywatch Redoubt", radius: 1 });

    // The catalogue of strategic locations, each with its current holder.
    const landmarks = await app.inject({
      method: "GET",
      url: "/api/world/landmarks",
      headers: { cookie: cookieHeader(a.sessionJar) },
    });
    expect(landmarks.statusCode).toBe(200);
    const list = landmarks.json().data.landmarks as { x: number; y: number; kind: string; heldBy: { displayName: string } | null }[];
    expect(list).toHaveLength(2); // the seat + the neutral outpost
    const seat = list.find((l) => l.kind === "CAPITAL");
    expect(seat).toMatchObject({ x: cap.x, y: cap.y, heldBy: { displayName: "Cartographer" } });
    const neutral = list.find((l) => l.kind === "OUTPOST");
    expect(neutral?.heldBy).toBeNull();
    await app.close();
  });

  it("describes a selected site: walls, domain, and a band of intelligence", async () => {
    const app = await buildApp();
    const a = await setupPlayer(app, "map2@example.com", "Scoutmaster");
    const world = await makeWorld();
    const cap = await giveCapital(world.id, "Scoutmaster", "first");
    await fund("Scoutmaster");
    const site = await adjacentConquerable(world.id, cap);
    await prisma.landmark.create({
      data: { worldId: world.id, x: site.x, y: site.y, kind: "FORTRESS", name: "Ironmaw Bastion", radius: 2 },
    });

    const res = await app.inject({
      method: "GET",
      url: `/api/world/tiles/${site.x}/${site.y}/stronghold`,
      headers: { cookie: cookieHeader(a.sessionJar) },
    });
    expect(res.statusCode).toBe(200);
    const info = res.json().data;
    // Walls the site itself provides, on top of any local buildings (none here).
    expect(info.fortification).toBe(landmarkSpec("FORTRESS").fortification);
    expect(info.landmark).toMatchObject({ kind: "FORTRESS", name: "Ironmaw Bastion", radius: 2 });
    // Unheld site: nothing defends it, so the band is EMPTY.
    expect(info.heldBy).toBeNull();
    expect(info.intel).toMatchObject({ band: "EMPTY" });
    // The panel reports where your own garrison actually stands.
    expect(info.yourGarrison).toMatchObject({ x: cap.x, y: cap.y });
    // The domain the site would transfer, and the conquest rules for taking it.
    expect(info.landmark.footprint.length).toBeGreaterThan(1);
    expect(info.conquest.terrain).toBe(site.terrain);
    await app.close();
  });
});

// ---------------------------------------------------------------------------
describe("a fortress's domain changes hands with it", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("takes the seat and its holdings, but never a third party's land or a capital", async () => {
    const app = await buildApp();
    const a = await setupPlayer(app, "war1@example.com", "RealmTaker");
    const b = await setupPlayer(app, "war2@example.com", "IronLegion", "warden");
    const c = await setupPlayer(app, "war3@example.com", "ThirdParty");
    const world = await makeWorld();
    const capA = await giveCapital(world.id, "RealmTaker", "first");
    const capB = await giveCapital(world.id, "IronLegion", "last");
    await giveCapital(world.id, "ThirdParty", "first");
    await fund("RealmTaker");
    await fund("IronLegion");
    void c;

    // A fortress sits on a tile that touches A's land, held by B along with its
    // whole domain. Inside the domain: one capital (which must never move) and
    // one tile belonging to a third ruler (who must never be swept up).
    const radius = landmarkSpec("FORTRESS").radius;
    const anchor = await findSite(world.id, capA, radius, 5);
    await prisma.landmark.create({
      data: { worldId: world.id, x: anchor.x, y: anchor.y, kind: "FORTRESS", name: "Grimholt Keep", radius },
    });

    const domain = await prisma.tile.findMany({
      where: {
        worldId: world.id,
        x: { gte: anchor.x - radius, lte: anchor.x + radius },
        y: { gte: anchor.y - radius, lte: anchor.y + radius },
        terrain: { in: ["plains", "forest", "hill"] },
        ownerPlayerId: null,
        // The anchor is held separately; it is the seat being fought over.
        NOT: { OR: [{ x: capA.x, y: capA.y }, { x: anchor.x, y: anchor.y }] },
      },
    });
    expect(domain.length).toBeGreaterThanOrEqual(3);
    const pB = await owner("IronLegion");
    const pC = await owner("ThirdParty");
    const capitalTile = domain[0]!;
    const thirdTile = domain[1]!;
    const bTiles = domain.slice(2);
    await prisma.tile.update({ where: { id: capitalTile.id }, data: { ownerPlayerId: pB.id, isCapital: false } });
    // ...re-mark it as a capital afterwards so it reads as an immovable seat.
    await prisma.tile.update({ where: { id: capitalTile.id }, data: { isCapital: true } });
    await prisma.tile.update({ where: { id: thirdTile.id }, data: { ownerPlayerId: pC.id } });
    for (const t of bTiles) {
      await prisma.tile.update({ where: { id: t.id }, data: { ownerPlayerId: pB.id } });
    }
    await prisma.tile.update({ where: { id: anchor.id }, data: { ownerPlayerId: pB.id } });

    // B's field army is small; A musters a proper column.
    const recB = await app.inject({
      method: "POST", url: "/api/army/recruit", headers: authHeaders(b), payload: { type: "militia", count: 3 },
    });
    expect(recB.statusCode).toBe(201);
    const recA = await app.inject({
      method: "POST", url: "/api/army/recruit", headers: authHeaders(a), payload: { type: "militia", count: 30 },
    });
    expect(recA.statusCode).toBe(201);

    const ownedBefore = await prisma.tile.count({ where: { worldId: world.id, ownerPlayerId: capA.playerId } });
    const launched = await app.inject({
      method: "POST", url: "/api/attacks", headers: authHeaders(a),
      payload: { fromX: capA.x, fromY: capA.y, toX: anchor.x, toY: anchor.y, units: { militia: 30 } },
    });
    expect(launched.statusCode).toBe(201);
    const attackId = launched.json().data.id as string;

    await forceArrival(attackId);
    const attack = await prisma.attack.findUniqueOrThrow({ where: { id: attackId } });
    expect(attack.status).toBe("RESOLVED");
    const result = attack.result as { attackerWins: boolean; conquered: boolean; conqueredTiles: number };
    expect(result.attackerWins).toBe(true);
    expect(result.conquered).toBe(true);
    // The seat plus B's holdings inside the domain — more than one tile.
    expect(result.conqueredTiles).toBeGreaterThan(1);

    const ownedAfter = await prisma.tile.count({ where: { worldId: world.id, ownerPlayerId: capA.playerId } });
    expect(ownedAfter).toBe(ownedBefore + result.conqueredTiles);

    // The seat and B's domain now belong to A...
    const seatNow = await prisma.tile.findUniqueOrThrow({ where: { id: anchor.id } });
    expect(seatNow.ownerPlayerId).toBe(capA.playerId);
    for (const t of bTiles) {
      expect((await prisma.tile.findUniqueOrThrow({ where: { id: t.id } })).ownerPlayerId).toBe(capA.playerId);
    }
    // ...but the capital and the third party's tile did not move.
    expect((await prisma.tile.findUniqueOrThrow({ where: { id: capitalTile.id } })).ownerPlayerId).toBe(pB.id);
    expect((await prisma.tile.findUniqueOrThrow({ where: { id: thirdTile.id } })).ownerPlayerId).toBe(pC.id);
    void capB;
    await app.close();
  });
});

// ---------------------------------------------------------------------------
describe("a garrison has a real position on the map", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("stands on its seat, musters where it marches from, and lands on ground it takes", async () => {
    const app = await buildApp();
    const a = await setupPlayer(app, "pos1@example.com", "Marchwarden");
    const world = await makeWorld();
    const cap = await giveCapital(world.id, "Marchwarden", "first");
    await fund("Marchwarden");

    const rec = await app.inject({
      method: "POST", url: "/api/army/recruit", headers: authHeaders(a), payload: { type: "militia", count: 30 },
    });
    expect(rec.statusCode).toBe(201);

    // Born standing on the seat.
    const standing = await app.inject({ method: "GET", url: "/api/army", headers: { cookie: cookieHeader(a.sessionJar) } });
    expect(standing.json().data.location).toMatchObject({ x: cap.x, y: cap.y });

    const target = await adjacentConquerable(world.id, cap);
    const launched = await app.inject({
      method: "POST", url: "/api/attacks", headers: authHeaders(a),
      payload: { fromX: cap.x, fromY: cap.y, toX: target.x, toY: target.y, units: { militia: 30 } },
    });
    expect(launched.statusCode).toBe(201);

    // While the column is on the road it stands where it departed, so the
    // drawn garrison and the head of the march line agree.
    const midMarch = await prisma.army.findUniqueOrThrow({ where: { playerId: cap.playerId } });
    expect(midMarch.locationX).toBe(cap.x);
    expect(midMarch.locationY).toBe(cap.y);

    await forceArrival(launched.json().data.id as string);
    const after = await prisma.army.findUniqueOrThrow({ where: { playerId: cap.playerId } });
    expect(after.locationX).toBe(target.x);
    expect(after.locationY).toBe(target.y);

    // And from the ground it just took it can march again.
    const again = await prisma.tile.findFirst({
      where: {
        worldId: world.id,
        ownerPlayerId: null,
        terrain: { in: ["plains", "forest", "hill"] },
        OR: [
          { x: target.x + 1, y: target.y }, { x: target.x - 1, y: target.y },
          { x: target.x, y: target.y + 1 }, { x: target.x, y: target.y - 1 },
          { x: target.x + 1, y: target.y + 1 }, { x: target.x - 1, y: target.y - 1 },
          { x: target.x + 1, y: target.y - 1 }, { x: target.x - 1, y: target.y + 1 },
        ],
      },
    });
    expect(again).not.toBeNull();
    const next = await app.inject({
      method: "POST", url: "/api/attacks", headers: authHeaders(a),
      payload: { fromX: target.x, fromY: target.y, toX: again!.x, toY: again!.y, units: { militia: 5 } },
    });
    expect(next.statusCode).toBe(201);
    await app.close();
  });
});

// ---------------------------------------------------------------------------
describe("MOVE marches reposition a garrison without fighting", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("refuses to walk into land you do not hold", async () => {
    const app = await buildApp();
    const a = await setupPlayer(app, "mv1@example.com", "MoverOne");
    const world = await makeWorld();
    const cap = await giveCapital(world.id, "MoverOne", "first");
    await fund("MoverOne");
    await app.inject({ method: "POST", url: "/api/army/recruit", headers: authHeaders(a), payload: { type: "militia", count: 5 } });

    const unowned = await prisma.tile.findFirstOrThrow({
      where: { worldId: world.id, ownerPlayerId: null, terrain: { in: ["plains", "forest", "hill"] } },
      orderBy: [{ y: "desc" }, { x: "desc" }],
    });
    const refused = await app.inject({
      method: "POST", url: "/api/attacks", headers: authHeaders(a),
      payload: { fromX: cap.x, fromY: cap.y, toX: unowned.x, toY: unowned.y, kind: "MOVE" },
    });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.code).toBe("NOT_OWNER");
    await app.close();
  });

  it("refuses to reposition a ruler who has no garrison", async () => {
    const app = await buildApp();
    const a = await setupPlayer(app, "mv2@example.com", "MoverTwo");
    const world = await makeWorld();
    const cap = await giveCapital(world.id, "MoverTwo", "first");
    const other = await prisma.tile.findFirstOrThrow({
      where: { worldId: world.id, ownerPlayerId: null, terrain: { in: ["plains", "forest", "hill"] } },
      orderBy: [{ y: "asc" }, { x: "asc" }],
    });
    await prisma.tile.update({ where: { id: other.id }, data: { ownerPlayerId: cap.playerId } });

    const refused = await app.inject({
      method: "POST", url: "/api/attacks", headers: authHeaders(a),
      payload: { fromX: cap.x, fromY: cap.y, toX: other.x, toY: other.y, kind: "MOVE" },
    });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.code).toBe("INSUFFICIENT_UNITS");
    await app.close();
  });

  it("walks the whole garrison across your own land and fights nobody", async () => {
    const app = await buildApp();
    const a = await setupPlayer(app, "mv3@example.com", "MoverThree");
    const world = await makeWorld();
    const cap = await giveCapital(world.id, "MoverThree", "first");
    await fund("MoverThree");

    // A camp inside the ruler's own domain — the only legal kind of MOVE target.
    const camp = await prisma.tile.findFirstOrThrow({
      where: { worldId: world.id, ownerPlayerId: null, terrain: { in: ["plains", "forest", "hill"] } },
      orderBy: [{ y: "asc" }, { x: "asc" }],
    });
    await prisma.tile.update({ where: { id: camp.id }, data: { ownerPlayerId: cap.playerId } });

    const rec = await app.inject({
      method: "POST", url: "/api/army/recruit", headers: authHeaders(a), payload: { type: "militia", count: 6 },
    });
    expect(rec.statusCode).toBe(201);

    const moved = await app.inject({
      method: "POST", url: "/api/attacks", headers: authHeaders(a),
      payload: { fromX: cap.x, fromY: cap.y, toX: camp.x, toY: camp.y, kind: "MOVE" },
    });
    expect(moved.statusCode).toBe(201);
    expect(moved.json().data.status).toBe("MARCHING");

    // A relocation escrows nothing: the column is on the road, not held in a box.
    const attackId = moved.json().data.id as string;
    const escrowed = await prisma.attack.findUniqueOrThrow({ where: { id: attackId } });
    expect(escrowed.kind).toBe("MOVE");
    expect(escrowed.defenderPlayerId).toBeNull();
    expect(escrowed.units).toEqual({ roster: {}, mercenary: {} });

    await forceArrival(attackId);
    const resolved = await prisma.attack.findUniqueOrThrow({ where: { id: attackId } });
    expect(resolved.status).toBe("RESOLVED");
    expect(resolved.result).toMatchObject({ kind: "MOVE", landed: true });

    // The garrison is standing on the camp, whole, and no land changed hands.
    const army = await prisma.army.findUniqueOrThrow({ where: { playerId: cap.playerId } });
    expect(army.locationX).toBe(camp.x);
    expect(army.locationY).toBe(camp.y);
    const units = await prisma.armyUnit.findMany({ where: { armyId: army.id } });
    expect(units.reduce((s, u) => s + u.count, 0)).toBe(6);
    expect((await prisma.tile.findUniqueOrThrow({ where: { id: camp.id } })).ownerPlayerId).toBe(cap.playerId);
    const seat = await prisma.tile.findUniqueOrThrow({
      where: { worldId_x_y: { worldId: world.id, x: cap.x, y: cap.y } },
    });
    expect(seat.ownerPlayerId).toBe(cap.playerId);

    // Resolving it a second time is a no-op — the garrison cannot be dragged twice.
    await forceArrival(attackId);
    const armyAgain = await prisma.army.findUniqueOrThrow({ where: { playerId: cap.playerId } });
    expect(armyAgain.locationX).toBe(camp.x);
    expect(armyAgain.locationY).toBe(camp.y);
    await app.close();
  });
});
