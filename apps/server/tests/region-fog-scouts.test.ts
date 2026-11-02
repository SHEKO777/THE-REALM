// Phase 25 — private region fog + server-authoritative frontier scouting.
//
// The suite proves the security and clock rules directly against the real
// region world: discovery is seeded from owned land plus real TileEdge
// adjacency (never a radius), hidden regions leak no owner/building/army
// data, the Scout HQ is persisted and one-per-ruler, and mission progress is
// driven only by server timestamps (10s per edge, 5s discovery). No test ever
// waits for a real 10s/5s timer: service calls accept an explicit `now`.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, prisma } from "../src/app.js";
import { gameConfig } from "../src/game/config.js";
import { INITIAL_ADJACENT_REVEALS } from "../src/modules/world/discovery.js";
import { regionGraphFor } from "../src/modules/world/regiongraph.js";
import {
  advanceRegionScoutMissions,
  cancelRegionScoutMission,
  getRegionScoutState,
  launchRegionScoutMission,
  recallRegionScout,
} from "../src/modules/world/scouts.js";
import { REGION_WORLD_NAME, seedRegionWorld } from "../src/scripts/seed-region-world.js";
import { cleanDb, getCsrf, mergeCookieHeaders, parseSetCookies } from "./helpers.js";
import type { RegionGraph } from "../src/game/world/regionRoute.js";

type Ctx = { csrf: { token: string; jar: Record<string, string> }; sessionJar: Record<string, string> };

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
  const res = await app.inject({
    method: "POST",
    url: "/api/players",
    headers: { ...authHeaders({ csrf, sessionJar }), "content-type": "application/json" },
    payload: { displayName: name, classId: "warden" },
  });
  expect(res.statusCode).toBe(201);
  return { csrf, sessionJar };
}

function authHeaders(ctx: Ctx) {
  return { "x-csrf-token": ctx.csrf.token, ...mergeCookieHeaders(ctx.csrf.jar, ctx.sessionJar) };
}

async function worldB() {
  return prisma.world.findUniqueOrThrow({ where: { name: REGION_WORLD_NAME } });
}

async function playerOf(name: string) {
  return prisma.player.findUniqueOrThrow({ where: { displayNameLower: name.toLowerCase() } });
}

async function ownedTiles(playerId: string) {
  const world = await worldB();
  return prisma.tile.findMany({ where: { worldId: world.id, ownerPlayerId: playerId } });
}

async function fund(name: string, amount = 100_000) {
  const p = await playerOf(name);
  for (const type of ["gold", "food", "wood", "stone"] as const) {
    const rows = await prisma.playerResource.findMany({ where: { playerId: p.id, type } });
    if (rows.length === 0) {
      await prisma.playerResource.create({ data: { playerId: p.id, type, amount } });
    } else {
      await prisma.playerResource.updateMany({ where: { playerId: p.id, type }, data: { amount } });
    }
  }
}

async function graph(): Promise<RegionGraph> {
  return regionGraphFor((await worldB()).id);
}

/** Every consecutive route pair must be a real region-graph edge. */
async function expectValidRoute(route: string[]): Promise<void> {
  const g = await graph();
  expect(route.length).toBeGreaterThan(1);
  for (let i = 0; i < route.length - 1; i++) {
    const a = g.byKey.get(route[i]!);
    const b = g.byKey.get(route[i + 1]!);
    expect(a, `unknown route region ${route[i]}`).toBeTruthy();
    expect(b, `unknown route region ${route[i + 1]}`).toBeTruthy();
    expect(g.adjacency.get(a!.id), `no edge ${route[i]} -> ${route[i + 1]}`).toContain(b!.id);
  }
}

/** Complete a real frontier mission using explicit server time (no waiting). */
async function completeScoutMission(
  userId: string,
  targetRegionKey: string,
  at: number,
): Promise<{ id: string; originRegionKey: string; targetRegionKey: string; discoveryEndsAt: string }> {
  const launched = await launchRegionScoutMission(userId, targetRegionKey, at);
  const mission = launched.mission;
  await getRegionScoutState(userId, Date.parse(mission.discoveryEndsAt) + 1);
  return mission;
}

let currentApp: Awaited<ReturnType<typeof buildApp>>;
async function appInject(ctx: Ctx, method: "GET" | "POST", url: string, payload?: unknown) {
  return currentApp.inject({
    method,
    url,
    headers: { ...authHeaders(ctx), ...(payload !== undefined ? { "content-type": "application/json" } : {}) },
    ...(payload !== undefined ? { payload } : {}),
  });
}

async function regionMap(ctx: Ctx) {
  const res = await appInject(ctx, "GET", "/api/world/regionmap");
  expect(res.statusCode).toBe(200);
  return res.json().data as {
    myPlayerId: string;
    players: { id: string; displayName: string }[];
    regions: { regionKey: string; ownerId: string | null; isCapital: boolean; buildings: { type: string; level: number }[]; landmark: unknown }[];
    armies: { id: string; playerId: string; regionKey: string; strength: number }[];
    discoveredRegionKeys: string[];
  };
}

/** True when `key` shares a real TileEdge boundary with any owned region. */
function adjacentToOwned(g: RegionGraph, key: string, ownedKeys: Set<string>): boolean {
  const node = g.byKey.get(key);
  if (!node) return false;
  return (g.adjacency.get(node.id) ?? []).some((id) => ownedKeys.has(g.byTileId.get(id)!.regionKey));
}

/** A hidden region that is NOT on the discovered frontier (unreachable legally). */
function distantHiddenRegion(g: RegionGraph, discovered: Set<string>, frontier: Set<string>): string | null {
  for (const node of g.byTileId.values()) {
    if (discovered.has(node.regionKey)) continue;
    if (frontier.has(node.regionKey)) continue;
    return node.regionKey;
  }
  return null;
}

describe("Phase 25 region fog + scouts", () => {
  beforeEach(async () => {
    await cleanDb();
    await seedRegionWorld(prisma);
    currentApp = await buildApp();
  });

  afterEach(async () => {
    await currentApp.close();
  });

  it("seeds private fog from owned land plus real adjacency, and recovers lazily", async () => {
    const a = await createKingdom(currentApp, "fog-a@example.com", "FogRulerA");
    await createKingdom(currentApp, "fog-b@example.com", "FogRulerB");
    const A = await playerOf("FogRulerA");

    const view = await regionMap(a);
    const discovered = new Set(view.discoveredRegionKeys);
    const owned = await ownedTiles(A.id);
    const ownedKeys = new Set(owned.map((t) => t.regionKey!));
    expect(owned).toHaveLength(6);

    // Every owned region is visible; only real one-edge neighbours are added.
    for (const key of ownedKeys) expect(discovered.has(key)).toBe(true);
    expect(discovered.size).toBeGreaterThanOrEqual(ownedKeys.size);
    expect(discovered.size).toBeLessThanOrEqual(ownedKeys.size + INITIAL_ADJACENT_REVEALS);
    const g = await graph();
    for (const key of discovered) {
      if (!ownedKeys.has(key)) expect(adjacentToOwned(g, key, ownedKeys)).toBe(true);
    }

    // Only discovered regions have a sparse gameplay row; nothing hidden leaks.
    for (const row of view.regions) expect(discovered.has(row.regionKey)).toBe(true);

    // Every seed region the ruler does NOT know is redacted from spawns.
    const spawnRes = await appInject(a, "GET", "/api/world/spawns");
    expect(spawnRes.statusCode).toBe(200);
    const spawns = spawnRes.json().data.spawns as { regionKeys: string[]; reservedBy: unknown }[];
    for (const spawn of spawns) {
      if (!spawn.regionKeys.some((key) => discovered.has(key))) {
        expect(spawn.reservedBy).toBeNull();
      }
    }

    // Delete the rows: the next authenticated read re-initialises the same way
    // (lazy recovery for accounts created before the migration).
    await prisma.regionDiscovery.deleteMany({ where: { playerId: A.id } });
    const after = await regionMap(a);
    expect(after.discoveredRegionKeys).toHaveLength(discovered.size);
    expect(new Set(after.discoveredRegionKeys)).toEqual(discovered);

    // Conquered/owned land is always readable, even without a discovery row.
    const neutral = await prisma.tile.findFirstOrThrow({
      where: { worldId: (await worldB()).id, ownerPlayerId: null, isCapital: false, regionKey: { not: null } },
      orderBy: { regionKey: "desc" },
    });
    await prisma.tile.update({ where: { id: neutral.id }, data: { ownerPlayerId: A.id } });
    const synced = await regionMap(a);
    expect(synced.discoveredRegionKeys).toContain(neutral.regionKey);
    expect(synced.regions.some((r) => r.regionKey === neutral.regionKey && r.ownerId === A.id)).toBe(true);
  });

  it("never leaks a hidden region's owner, buildings, army or stronghold", async () => {
    const a = await createKingdom(currentApp, "fog-leak-a@example.com", "LeakRulerA");
    await createKingdom(currentApp, "fog-leak-b@example.com", "LeakRulerB");
    const A = await playerOf("LeakRulerA");
    const B = await playerOf("LeakRulerB");
    const world = await worldB();

    const before = await regionMap(a);
    const discovered = new Set(before.discoveredRegionKeys);
    const hidden = await prisma.tile.findFirstOrThrow({
      where: {
        worldId: world.id,
        ownerPlayerId: B.id,
        regionKey: { notIn: [...discovered] },
      },
      orderBy: { isCapital: "desc" },
    });
    expect(hidden.regionKey).toBeTruthy();
    expect(discovered.has(hidden.regionKey!)).toBe(false);

    // Real gameplay attached to the hidden region must not show anywhere.
    await prisma.territoryBuilding.create({ data: { tileId: hidden.id, type: "farm", level: 2 } });
    const army = await prisma.army.upsert({
      where: { playerId: B.id },
      create: { playerId: B.id, lastUpkeepAt: new Date(), locationX: hidden.x, locationY: hidden.y },
      update: { locationX: hidden.x, locationY: hidden.y },
    });
    await prisma.armyUnit.upsert({
      where: { armyId_type_isMercenary: { armyId: army.id, type: "militia", isMercenary: false } },
      create: { armyId: army.id, type: "militia", count: 7 },
      update: { count: 7 },
    });

    const view = await regionMap(a);
    expect(view.discoveredRegionKeys).not.toContain(hidden.regionKey);
    expect(view.regions.some((r) => r.regionKey === hidden.regionKey)).toBe(false);
    expect(view.armies.some((r) => r.regionKey === hidden.regionKey)).toBe(false);
    // `players` is only the caller plus owners/armies of VISIBLE rows.
    const visibleOwnerIds = new Set(view.regions.map((r) => r.ownerId).filter((id): id is string => !!id));
    for (const p of view.players) {
      if (p.id !== view.myPlayerId) expect(visibleOwnerIds.has(p.id)).toBe(true);
    }

    const stronghold = await appInject(a, "GET", `/api/world/regions/${hidden.regionKey}/stronghold`);
    expect(stronghold.statusCode).toBe(404);
    expect(stronghold.json().error.code).toBe("NOT_FOUND");
    const buildings = await appInject(a, "GET", `/api/world/regions/${hidden.regionKey}/buildings`);
    expect(buildings.statusCode).toBe(404);
    expect(buildings.json().error.code).toBe("NOT_FOUND");
    const conquest = await appInject(a, "GET", `/api/world/regions/${hidden.regionKey}/conquest-info`);
    expect(conquest.statusCode).toBe(200);
    const info = conquest.json().data;
    expect(info.heldBy).toBeNull();
    expect(info.isCapital).toBe(false);
    expect(info.march).toBeNull();
    expect(info.reasons[0].code).toBe("NOT_FOUND");

    // Discovery is per player and additive: reveal it and the SAME endpoints
    // return the real owner, capital flag, building and garrison strength.
    await prisma.regionDiscovery.create({
      data: { playerId: A.id, worldId: world.id, regionKey: hidden.regionKey! },
    });
    const revealed = await regionMap(a);
    const row = revealed.regions.find((r) => r.regionKey === hidden.regionKey);
    expect(row).toMatchObject({ ownerId: B.id, isCapital: hidden.isCapital });
    expect(row!.buildings).toContainEqual({ type: "farm", level: 2 });
    expect(revealed.players.some((p) => p.id === B.id)).toBe(true);
    expect(revealed.armies.some((r) => r.regionKey === hidden.regionKey && r.playerId === B.id)).toBe(true);

    const strongholdAfter = await appInject(a, "GET", `/api/world/regions/${hidden.regionKey}/stronghold`);
    expect(strongholdAfter.statusCode).toBe(200);
    expect(strongholdAfter.json().data.heldBy.id).toBe(B.id);
    const buildingsAfter = await appInject(a, "GET", `/api/world/regions/${hidden.regionKey}/buildings`);
    expect(buildingsAfter.statusCode).toBe(200);
    expect(buildingsAfter.json().data.buildings).toContainEqual({ type: "farm", level: 2 });

    // The rival still does not inherit A's private discovery.
    const b = await createKingdom(currentApp, "fog-leak-b2@example.com", "LeakRulerB2");
    const bView = await regionMap(b);
    expect(bView.discoveredRegionKeys).not.toContain(hidden.regionKey);
  });

  it("persists one Scout HQ per ruler at the documented price and creates the scout", async () => {
    const a = await createKingdom(currentApp, "scout-hq-a@example.com", "HqRulerA");
    const b = await createKingdom(currentApp, "scout-hq-b@example.com", "HqRulerB");
    await fund("HqRulerA");
    const A = await playerOf("HqRulerA");
    const owned = await ownedTiles(A.id);
    const capital = owned.find((t) => t.isCapital)!;

    const before = Object.fromEntries(
      (await prisma.playerResource.findMany({ where: { playerId: A.id } })).map((r) => [r.type, r.amount]),
    );
    const build = await appInject(a, "POST", `/api/world/regions/${capital.regionKey}/buildings`, { type: "scout_hq" });
    expect(build.statusCode).toBe(201);
    const after = Object.fromEntries(
      (await prisma.playerResource.findMany({ where: { playerId: A.id } })).map((r) => [r.type, r.amount]),
    );
    expect(before.gold! - after.gold!).toBe(150);
    expect(before.wood! - after.wood!).toBe(100);
    expect(before.stone! - after.stone!).toBe(50);

    const hqRow = await prisma.territoryBuilding.findFirstOrThrow({
      where: { type: "scout_hq", tile: { ownerPlayerId: A.id } },
    });
    expect(hqRow.level).toBe(1);
    const scoutRow = await prisma.regionScout.findUniqueOrThrow({ where: { playerId: A.id } });
    expect(scoutRow).toMatchObject({ worldId: (await worldB()).id, regionKey: capital.regionKey, status: "IDLE" });

    // One per ruler: a second HQ anywhere is refused and nothing is charged.
    const other = owned.find((t) => t.id !== capital.id)!;
    const second = await appInject(a, "POST", `/api/world/regions/${other.regionKey}/buildings`, { type: "scout_hq" });
    expect(second.statusCode).toBe(409);
    expect(second.json().error.code).toBe("DUPLICATE_BUILDING");
    expect(await prisma.territoryBuilding.count({ where: { type: "scout_hq", tile: { ownerPlayerId: A.id } } })).toBe(1);

    // The scout endpoint reports the persisted HQ + legal frontier only.
    const state = await appInject(a, "GET", "/api/world/scout");
    expect(state.statusCode).toBe(200);
    const data = state.json().data;
    expect(data.hq).toEqual({ regionKey: capital.regionKey, level: 1 });
    expect(data.scout).toMatchObject({ regionKey: capital.regionKey, status: "IDLE" });
    expect(data.canLaunch).toBe(true);
    expect(data.reason).toBeNull();
    expect(data.discoveredRegionKeys.length).toBeGreaterThanOrEqual(6);
    expect(data.candidates.length).toBeGreaterThan(0);
    const discovered = new Set<string>(data.discoveredRegionKeys);
    for (const candidate of data.candidates) {
      expect(discovered.has(candidate.targetRegionKey)).toBe(false);
      expect(discovered.has(candidate.fromRegionKey)).toBe(true);
    }

    // A ruler with no HQ gets NO_SCOUT_HQ and cannot launch.
    const noHq = await appInject(b, "GET", "/api/world/scout");
    expect(noHq.statusCode).toBe(200);
    expect(noHq.json().data).toMatchObject({ hq: null, canLaunch: false, reason: "NO_SCOUT_HQ" });
    const refused = await appInject(b, "POST", "/api/world/scout/missions", { targetRegionKey: "region-1" });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.code).toBe("NO_SCOUT_HQ");
  });

  it("recalls an idle field scout as a timed ride home: CSRF, race-safe, idempotent, no teleport", async () => {
    const a = await createKingdom(currentApp, "scout-recall-a@example.com", "RecallRulerA");
    const b = await createKingdom(currentApp, "scout-recall-b@example.com", "RecallRulerB");
    await fund("RecallRulerA");
    const A = await playerOf("RecallRulerA");
    const owned = await ownedTiles(A.id);
    const capital = owned.find((t) => t.isCapital)!;
    const build = await appInject(a, "POST", `/api/world/regions/${capital.regionKey}/buildings`, { type: "scout_hq" });
    expect(build.statusCode).toBe(201);

    // No HQ: a clear 409, never a fabricated recall.
    const noHq = await appInject(b, "POST", "/api/world/scout/recall", { destination: "hq" });
    expect(noHq.statusCode).toBe(409);
    expect(noHq.json().error.code).toBe("NO_SCOUT_HQ");

    // A missing destination is VALIDATION, never an implicit camp fallback.
    const noDestination = await appInject(a, "POST", "/api/world/scout/recall", {});
    expect(noDestination.statusCode).toBe(400);
    expect(noDestination.json().error.code).toBe("VALIDATION");

    // Already at HQ: idempotent no-op, no event log row.
    const atHq = await appInject(a, "POST", "/api/world/scout/recall", { destination: "hq" });
    expect(atHq.statusCode).toBe(200);
    expect(atHq.json().data).toMatchObject({
      status: "IDLE",
      regionKey: capital.regionKey,
      recalled: false,
      destination: "hq",
      targetRegionKey: capital.regionKey,
    });
    expect(await prisma.gameEventLog.count({ where: { playerId: A.id, eventType: "scout.region.recalled" } })).toBe(0);

    // Move the persisted scout to a forward region (fixture setup only). Recall
    // must create a persisted RETURNING mission and leave the scout physically
    // there until the server-owned arrival time.
    const forward = owned.find((t) => !t.isCapital)!;
    await prisma.regionScout.update({ where: { playerId: A.id }, data: { regionKey: forward.regionKey! } });
    const missingCsrf = await currentApp.inject({
      method: "POST",
      url: "/api/world/scout/recall",
      headers: { ...mergeCookieHeaders(a.csrf.jar, a.sessionJar), "content-type": "application/json" },
      payload: { destination: "hq" },
    });
    expect(missingCsrf.statusCode).toBe(403);
    expect(missingCsrf.json().error.code).toBe("CSRF_INVALID");
    expect((await prisma.regionScout.findUniqueOrThrow({ where: { playerId: A.id } })).regionKey).toBe(forward.regionKey);

    const recallNow = Date.now();
    const recall = await recallRegionScout(A.userId, "hq", recallNow);
    expect(recall).toMatchObject({ status: "RETURNING", regionKey: forward.regionKey, recalled: true });
    const mission = recall.mission!;
    expect(mission).toMatchObject({
      originRegionKey: forward.regionKey,
      targetRegionKey: capital.regionKey,
      startFraction: 0,
      status: "RETURNING",
    });
    expect(mission.route[0]).toBe(forward.regionKey);
    expect(mission.route[mission.route.length - 1]).toBe(capital.regionKey);
    const edges = mission.route.length - 1;
    expect(edges).toBeGreaterThan(0);
    expect(Date.parse(mission.arrivesAt) - Date.parse(mission.departsAt)).toBe(
      edges * gameConfig.regionScouting.msPerEdge,
    );

    // Still on the road, not teleported: the scout row stays at the origin and
    // is marked RETURNING; exactly one mission row exists.
    const travelling = await prisma.regionScout.findUniqueOrThrow({ where: { playerId: A.id } });
    expect(travelling).toMatchObject({ regionKey: forward.regionKey, status: "RETURNING" });
    expect(await prisma.regionScoutMission.count({ where: { playerId: A.id, status: "RETURNING" } })).toBe(1);
    expect(await prisma.gameEventLog.count({ where: { playerId: A.id, eventType: "scout.region.recalled" } })).toBe(1);

    // Repeat clicks are idempotent: same mission, same timestamps, no reset and
    // no duplicate row.
    const repeat = await recallRegionScout(A.userId, "hq", recallNow + 1000);
    expect(repeat).toMatchObject({ status: "RETURNING", recalled: false });
    expect(repeat.mission!.id).toBe(mission.id);
    expect(repeat.mission!.departsAt).toBe(mission.departsAt);
    expect(repeat.mission!.arrivesAt).toBe(mission.arrivesAt);
    expect(await prisma.regionScoutMission.count({ where: { playerId: A.id, status: "RETURNING" } })).toBe(1);
    expect(await prisma.gameEventLog.count({ where: { playerId: A.id, eventType: "scout.region.recalled" } })).toBe(1);

    // Arrival is the only thing that moves the scout: IDLE at HQ, mission
    // terminal RETURNED, and no discovery was ever fabricated.
    const done = await getRegionScoutState(A.userId, Date.parse(mission.arrivesAt) + 1);
    expect(done.mission).toBeNull();
    expect(done.scout).toMatchObject({ regionKey: capital.regionKey, status: "IDLE" });
    expect(
      (await prisma.regionScoutMission.findUniqueOrThrow({ where: { id: mission.id } })).status,
    ).toBe("RETURNED");
    expect(await prisma.gameEventLog.count({ where: { playerId: A.id, eventType: "scout.region.completed" } })).toBe(0);
    expect(
      await prisma.gameEventLog.count({ where: { playerId: A.id, eventType: "scout.region.returned" } }),
    ).toBe(1);

    // Repeated sweep after delivery is a no-op, and the scout is free again.
    const later = await advanceRegionScoutMissions(Date.parse(mission.arrivesAt) + 60_000);
    expect(later.completed).toBe(0);
    expect(
      await prisma.gameEventLog.count({ where: { playerId: A.id, eventType: "scout.region.returned" } }),
    ).toBe(1);
    expect((await appInject(a, "GET", "/api/world/scout")).json().data.canLaunch).toBe(true);
  }, 120_000);

  it("converts an active MOVING mission to RETURNING in place with continuous timing", async () => {
    const a = await createKingdom(currentApp, "scout-active-a@example.com", "ActiveRecall");
    await fund("ActiveRecall");
    const A = await playerOf("ActiveRecall");
    const owned = await ownedTiles(A.id);
    const capital = owned.find((t) => t.isCapital)!;
    expect(
      (await appInject(a, "POST", `/api/world/regions/${capital.regionKey}/buildings`, { type: "scout_hq" }))
        .statusCode,
    ).toBe(201);

    const state = (await appInject(a, "GET", "/api/world/scout")).json().data as {
      candidates: { targetRegionKey: string; steps: number }[];
    };
    const candidate = [...state.candidates].sort((x, y) => y.steps - x.steps)[0]!;
    expect(candidate).toBeTruthy();
    const launchAt = Date.now();
    const launched = await launchRegionScoutMission(A.userId, candidate.targetRegionKey, launchAt);
    const mission = launched.mission;
    const step = gameConfig.regionScouting.msPerEdge;
    const edges = mission.route.length - 1;
    expect(edges).toBeGreaterThanOrEqual(2);

    // Recall while the scout is mid-segment (1.5 edges out).
    const recallAt = launchAt + Math.floor(step * 1.5);
    const recall = await recallRegionScout(A.userId, "hq", recallAt);
    expect(recall.status).toBe("RETURNING");
    expect(recall.recalled).toBe(true);
    const converted = recall.mission!;
    // Same persisted row — never a second mission.
    expect(converted.id).toBe(mission.id);
    expect(await prisma.regionScoutMission.count({ where: { playerId: A.id } })).toBe(1);
    expect(converted).toMatchObject({
      targetRegionKey: capital.regionKey,
      status: "RETURNING",
    });
    // Current position is preserved, not rounded to a region or teleported.
    expect(converted.startFraction).toBeGreaterThan(0);
    expect(converted.startFraction).toBeLessThan(1);
    const newEdges = converted.route.length - 1;
    const remainingEdges = newEdges - converted.startFraction * newEdges;
    expect(Date.parse(converted.arrivesAt) - recallAt).toBeCloseTo(remainingEdges * step, -2);
    expect((await prisma.regionScout.findUniqueOrThrow({ where: { playerId: A.id } })).regionKey).toBe(
      capital.regionKey,
    );
    expect(
      await prisma.regionDiscovery.count({ where: { playerId: A.id, regionKey: candidate.targetRegionKey } }),
    ).toBe(0);

    // A second recall request must not reset progress or timestamps.
    const repeat = await recallRegionScout(A.userId, "hq", recallAt + 5000);
    expect(repeat).toMatchObject({ status: "RETURNING", recalled: false });
    expect(repeat.mission!.id).toBe(mission.id);
    expect(repeat.mission!.startFraction).toBe(converted.startFraction);
    expect(repeat.mission!.departsAt).toBe(converted.departsAt);
    expect(repeat.mission!.arrivesAt).toBe(converted.arrivesAt);

    // Recall and cancel racing on the same mission resolve to the same single
    // returning row instead of duplicating or erroring.
    const [raceRecall, raceCancel] = await Promise.all([
      recallRegionScout(A.userId, "hq", recallAt + 6000),
      cancelRegionScoutMission(A.userId, mission.id, "hq", recallAt + 6000),
    ]);
    expect(raceRecall.status).toBe("RETURNING");
    expect(raceCancel.status).toBe("RETURNING");
    expect(raceRecall.mission!.id).toBe(mission.id);
    expect(raceCancel.id).toBe(mission.id);
    expect(await prisma.regionScoutMission.count({ where: { playerId: A.id } })).toBe(1);

    // Completion arrives at HQ with no discovery and no active mission.
    const done = await getRegionScoutState(A.userId, Date.parse(converted.arrivesAt) + 1);
    expect(done.mission).toBeNull();
    expect(done.scout).toMatchObject({ regionKey: capital.regionKey, status: "IDLE" });
    expect(
      (await prisma.regionScoutMission.findUniqueOrThrow({ where: { id: mission.id } })).status,
    ).toBe("RETURNED");
    expect(
      await prisma.regionDiscovery.count({ where: { playerId: A.id, regionKey: candidate.targetRegionKey } }),
    ).toBe(0);
    expect(await prisma.gameEventLog.count({ where: { playerId: A.id, eventType: "scout.region.completed" } })).toBe(0);
  }, 120_000);

  it("validates sequential routes and advances on the 10s/5s server clock only", async () => {
    const a = await createKingdom(currentApp, "scout-clock@example.com", "ClockRuler");
    await fund("ClockRuler");
    const A = await playerOf("ClockRuler");
    const owned = await ownedTiles(A.id);
    const capital = owned.find((t) => t.isCapital)!;
    const build = await appInject(a, "POST", `/api/world/regions/${capital.regionKey}/buildings`, { type: "scout_hq" });
    expect(build.statusCode).toBe(201);

    const state = (await appInject(a, "GET", "/api/world/scout")).json().data as {
      discoveredRegionKeys: string[];
      candidates: { targetRegionKey: string; steps: number; fromRegionKey: string }[];
    };
    const discovered = new Set(state.discoveredRegionKeys);
    const g = await graph();
    const candidate = [...state.candidates].sort((x, y) => y.steps - x.steps || x.targetRegionKey.localeCompare(y.targetRegionKey))[0]!;
    expect(candidate).toBeTruthy();

    // Already discovered / unreachable-in-one-frontier targets are refused.
    const known = [...discovered][0]!;
    const already = await appInject(a, "POST", "/api/world/scout/missions", { targetRegionKey: known });
    expect(already.statusCode).toBe(409);
    expect(already.json().error.code).toBe("ALREADY_DISCOVERED");
    const frontierTargets = new Set(state.candidates.map((c) => c.targetRegionKey));
    const distant = distantHiddenRegion(g, discovered, frontierTargets);
    if (distant) {
      const far = await appInject(a, "POST", "/api/world/scout/missions", { targetRegionKey: distant });
      expect(far.statusCode).toBe(409);
      expect(far.json().error.code).toBe("NOT_FRONTIER");
    }

    const launch = await appInject(a, "POST", "/api/world/scout/missions", { targetRegionKey: candidate.targetRegionKey });
    expect(launch.statusCode).toBe(200);
    const mission = launch.json().data.mission as {
      id: string;
      route: string[];
      routeIndex: number;
      status: string;
      departsAt: string;
      arrivesAt: string;
      discoveryEndsAt: string;
    };
    expect(mission.status).toBe("MOVING");
    expect(mission.route[0]).toBe(capital.regionKey);
    expect(mission.route[mission.route.length - 1]).toBe(candidate.targetRegionKey);
    for (const key of mission.route.slice(0, -1)) expect(discovered.has(key)).toBe(true);
    const edges = mission.route.length - 1;
    expect(edges).toBe(candidate.steps);
    expect(Date.parse(mission.arrivesAt) - Date.parse(mission.departsAt)).toBe(edges * gameConfig.regionScouting.msPerEdge);
    expect(Date.parse(mission.discoveryEndsAt) - Date.parse(mission.arrivesAt)).toBe(gameConfig.regionScouting.discoveryMs);

    // Busy: a second mission is refused while this one is active.
    const busy = await appInject(a, "POST", "/api/world/scout/missions", { targetRegionKey: candidate.targetRegionKey });
    expect(busy.statusCode).toBe(409);
    expect(busy.json().error.code).toBe("SCOUT_BUSY");

    // Refresh/restart: an authenticated read returns the persisted mission and
    // the server timestamps; no client state is needed to reconstruct it.
    const refresh = await appInject(a, "GET", "/api/world/scout");
    expect(refresh.statusCode).toBe(200);
    expect(refresh.json().data.mission).toMatchObject({
      id: mission.id,
      status: "MOVING",
      route: mission.route,
      departsAt: mission.departsAt,
      arrivesAt: mission.arrivesAt,
      discoveryEndsAt: mission.discoveryEndsAt,
    });

    // Deterministic clock: progress comes from route + timestamps, not sleeps.
    const departs = Date.parse(mission.departsAt);
    if (edges > 1) {
      const midway = await getRegionScoutState(A.userId, departs + gameConfig.regionScouting.msPerEdge);
      expect(midway.mission).toMatchObject({ status: "MOVING", routeIndex: 1 });
      expect(midway.discoveredRegionKeys).not.toContain(candidate.targetRegionKey);
      const nearly = await getRegionScoutState(A.userId, departs + (edges - 1) * gameConfig.regionScouting.msPerEdge);
      expect(nearly.mission).toMatchObject({ status: "MOVING", routeIndex: edges - 1 });
    }
    const arrived = await getRegionScoutState(A.userId, Date.parse(mission.arrivesAt));
    expect(arrived.mission).toMatchObject({ status: "DISCOVERING", routeIndex: edges });
    const beforeReveal = await getRegionScoutState(A.userId, Date.parse(mission.discoveryEndsAt) - 1);
    expect(beforeReveal.mission?.status).toBe("DISCOVERING");
    expect(beforeReveal.discoveredRegionKeys).not.toContain(candidate.targetRegionKey);

    // Two worker sweeps at the completion instant may race; exactly one completes.
    const end = Date.parse(mission.discoveryEndsAt) + 1;
    const [sweepA, sweepB] = await Promise.all([
      advanceRegionScoutMissions(end),
      advanceRegionScoutMissions(end),
    ]);
    expect(sweepA.completed + sweepB.completed).toBe(1);
    expect(await prisma.regionDiscovery.count({ where: { playerId: A.id, regionKey: candidate.targetRegionKey } })).toBe(1);
    expect(await prisma.regionScoutMission.count({ where: { id: mission.id, status: "COMPLETE" } })).toBe(1);
    expect(
      await prisma.gameEventLog.count({ where: { playerId: A.id, eventType: "scout.region.completed" } }),
    ).toBe(1);

    // Final state: the scout stands on the newly discovered region; the target
    // is now served by the authorized regionmap and no mission is active.
    const done = await getRegionScoutState(A.userId, end);
    expect(done.mission).toBeNull();
    expect(done.scout).toMatchObject({ regionKey: candidate.targetRegionKey, status: "IDLE" });
    expect(done.discoveredRegionKeys).toContain(candidate.targetRegionKey);
    const mapAfter = await regionMap(a);
    expect(mapAfter.discoveredRegionKeys).toContain(candidate.targetRegionKey);

    // A second sweep after completion is a no-op (idempotent).
    const later = await advanceRegionScoutMissions(end + 60_000);
    expect(later.completed).toBe(0);
    expect(await prisma.regionDiscovery.count({ where: { playerId: A.id, regionKey: candidate.targetRegionKey } })).toBe(1);
    expect(
      await prisma.gameEventLog.count({ where: { playerId: A.id, eventType: "scout.region.completed" } }),
    ).toBe(1);
  });

  it("cancel converts the outward mission into a timed return: scoped, no reveal, idempotent", async () => {
    const a = await createKingdom(currentApp, "scout-cancel-a@example.com", "CancelRulerA");
    await createKingdom(currentApp, "scout-cancel-b@example.com", "CancelRulerB");
    await fund("CancelRulerA");
    const A = await playerOf("CancelRulerA");
    const owned = await ownedTiles(A.id);
    const capital = owned.find((t) => t.isCapital)!;
    const build = await appInject(a, "POST", `/api/world/regions/${capital.regionKey}/buildings`, { type: "scout_hq" });
    expect(build.statusCode).toBe(201);

    const state = (await appInject(a, "GET", "/api/world/scout")).json().data as {
      discoveredRegionKeys: string[];
      scout: { regionKey: string };
      candidates: { targetRegionKey: string }[];
    };
    const target = state.candidates[0]!.targetRegionKey;
    const origin = state.scout.regionKey;

    const launch = await appInject(a, "POST", "/api/world/scout/missions", { targetRegionKey: target });
    expect(launch.statusCode).toBe(200);
    const launched = launch.json().data.mission as {
      id: string;
      departsAt: string;
      arrivesAt: string;
    };
    const missionId = launched.id;

    // Another ruler can never cancel it (or even see it).
    const otherCtx = await createKingdom(currentApp, "scout-cancel-c@example.com", "CancelRulerC");
    const foreign = await appInject(otherCtx, "POST", `/api/world/scout/missions/${missionId}/cancel`, { destination: "hq" });
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json().error.code).toBe("NOT_FOUND");
    expect((await prisma.regionScoutMission.findUniqueOrThrow({ where: { id: missionId } })).status).toBe("MOVING");
    const otherState = await appInject(otherCtx, "GET", "/api/world/scout");
    expect(otherState.json().data.mission).toBeNull();

    // Cancelling is "turn around and ride home", not a teleport or an instant
    // CANCELLED row. The scout remains at its real current position.
    const cancelAt = Date.parse(launched.departsAt) + 5_000;
    const cancel = await cancelRegionScoutMission(A.userId, missionId, "hq", cancelAt);
    expect(cancel).toMatchObject({ id: missionId, status: "RETURNING" });
    const row = await prisma.regionScoutMission.findUniqueOrThrow({ where: { id: missionId } });
    expect(row.status).toBe("RETURNING");
    expect(row.cancelledAt).toBeNull();
    expect(row.targetRegionKey).toBe(capital.regionKey);
    expect(row.route[row.route.length - 1]).toBe(capital.regionKey);
    const travelling = await prisma.regionScout.findUniqueOrThrow({ where: { playerId: A.id } });
    expect(travelling).toMatchObject({ regionKey: origin, status: "RETURNING" });
    expect(
      await prisma.regionDiscovery.count({ where: { playerId: A.id, regionKey: target } }),
    ).toBe(0);
    const map = await regionMap(a);
    expect(map.discoveredRegionKeys).not.toContain(target);

    // Idempotent: cancelling an already-returning mission is a no-op with the
    // same authoritative timestamps.
    const again = await cancelRegionScoutMission(A.userId, missionId, "hq", cancelAt + 1000);
    expect(again.status).toBe("RETURNING");
    expect(again.mission!.departsAt).toBe(row.departsAt.toISOString());
    expect(again.mission!.arrivesAt).toBe(row.arrivesAt.toISOString());

    // Arrival at HQ finishes the return without discovering the target.
    const done = await getRegionScoutState(A.userId, row.arrivesAt.getTime() + 1);
    expect(done.mission).toBeNull();
    expect(done.scout).toMatchObject({ regionKey: capital.regionKey, status: "IDLE" });
    expect(
      (await prisma.regionScoutMission.findUniqueOrThrow({ where: { id: missionId } })).status,
    ).toBe("RETURNED");
    expect(
      await prisma.regionDiscovery.count({ where: { playerId: A.id, regionKey: target } }),
    ).toBe(0);
    expect(await prisma.gameEventLog.count({ where: { playerId: A.id, eventType: "scout.region.completed" } })).toBe(0);

    // The scout is genuinely free again: a fresh mission can launch and its
    // cancellation is also a timed return.
    const next = await appInject(a, "POST", "/api/world/scout/missions", { targetRegionKey: target });
    expect(next.statusCode).toBe(200);
    expect(next.json().data.mission.status).toBe("MOVING");
    const nextMission = next.json().data.mission as { id: string; departsAt: string };
    const cancelled = await cancelRegionScoutMission(
      A.userId,
      nextMission.id,
      "hq",
      Date.parse(nextMission.departsAt) + 1000,
    );
    expect(cancelled.status).toBe("RETURNING");
    expect(cancelled.mission!.targetRegionKey).toBe(capital.regionKey);
  });

  it("returns an idle scout to its actual previous region and chains history without discovery", async () => {
    const a = await createKingdom(currentApp, "scout-prev-idle@example.com", "PrevIdle");
    await fund("PrevIdle");
    const A = await playerOf("PrevIdle");
    const owned = await ownedTiles(A.id);
    const capital = owned.find((t) => t.isCapital)!;
    expect(
      (await appInject(a, "POST", `/api/world/regions/${capital.regionKey}/buildings`, { type: "scout_hq" }))
        .statusCode,
    ).toBe(201);

    const t0 = Date.now();
    const start = await getRegionScoutState(A.userId, t0);
    const firstTarget = [...start.candidates].sort((x, y) => y.steps - x.steps)[0]!.targetRegionKey;
    const first = await completeScoutMission(A.userId, firstTarget, t0);

    const afterFirstAt = Date.parse(first.discoveryEndsAt) + 2;
    const atFirst = await getRegionScoutState(A.userId, afterFirstAt);
    expect(atFirst.scout).toMatchObject({ regionKey: firstTarget, status: "IDLE" });
    expect(atFirst.recall.previousRegionKey).toBe(capital.regionKey);

    // Second real mission starts from the field region, so its origin — the
    // scout's actual previous region — is NOT the camp.
    const secondCandidate = [...atFirst.candidates].sort((x, y) => y.steps - x.steps)[0];
    expect(secondCandidate).toBeTruthy();
    const second = await completeScoutMission(A.userId, secondCandidate!.targetRegionKey, afterFirstAt + 1000);
    const afterSecondAt = Date.parse(second.discoveryEndsAt) + 2;

    const atSecond = await getRegionScoutState(A.userId, afterSecondAt);
    expect(atSecond.scout).toMatchObject({ regionKey: second.targetRegionKey, status: "IDLE" });
    expect(atSecond.recall.previousRegionKey).toBe(firstTarget);
    expect(atSecond.recall.previousRegionKey).not.toBe(capital.regionKey);
    expect(atSecond.recall.canReturnToPrevious).toBe(true);
    expect(atSecond.recall.canReturnToHq).toBe(true);
    expect(atSecond.recall.hqReason).toBeNull();
    expect(atSecond.recall.previousReason).toBeNull();

    // The authenticated view exposes the same authoritative choice.
    const view = await appInject(a, "GET", "/api/world/scout");
    expect(view.json().data.recall).toMatchObject({
      previousRegionKey: firstTarget,
      canReturnToPrevious: true,
      canReturnToHq: true,
      returningTo: null,
    });

    const discoveriesBefore = await prisma.regionDiscovery.count({ where: { playerId: A.id } });
    const recallAt = afterSecondAt + 1000;
    const recall = await recallRegionScout(A.userId, "previous", recallAt);
    expect(recall).toMatchObject({
      destination: "previous",
      targetRegionKey: firstTarget,
      status: "RETURNING",
      recalled: true,
    });
    const mission = recall.mission!;
    expect(mission.route[0]).toBe(second.targetRegionKey);
    expect(mission.route[mission.route.length - 1]).toBe(firstTarget);
    await expectValidRoute(mission.route);

    // Real journey: the persisted scout does not move until the server-owned
    // arrival timestamp, and exactly one RETURNING row exists.
    const travelling = await prisma.regionScout.findUniqueOrThrow({ where: { playerId: A.id } });
    expect(travelling).toMatchObject({ regionKey: second.targetRegionKey, status: "RETURNING" });
    expect(await prisma.regionScoutMission.count({ where: { playerId: A.id, status: "RETURNING" } })).toBe(1);

    // Repeating the same destination never resets progress.
    const repeat = await recallRegionScout(A.userId, "previous", recallAt + 2000);
    expect(repeat).toMatchObject({ recalled: false, targetRegionKey: firstTarget });
    expect(repeat.mission!.id).toBe(mission.id);
    expect(repeat.mission!.arrivesAt).toBe(mission.arrivesAt);

    const doneAt = Date.parse(mission.arrivesAt) + 1;
    const done = await getRegionScoutState(A.userId, doneAt);
    expect(done.mission).toBeNull();
    expect(done.scout).toMatchObject({ regionKey: firstTarget, status: "IDLE" });
    expect((await prisma.regionScoutMission.findUniqueOrThrow({ where: { id: mission.id } })).status).toBe(
      "RETURNED",
    );
    // No discovery was granted by the return.
    expect(await prisma.regionDiscovery.count({ where: { playerId: A.id } })).toBe(discoveriesBefore);
    // Arrival at the previous region makes the region it just left the new
    // "previous" — the chain is real history, not a fixed camp shortcut.
    expect(done.recall.previousRegionKey).toBe(second.targetRegionKey);
  }, 120_000);

  it("returns an active mission to its previous region, locks a different destination, and stays idempotent", async () => {
    const a = await createKingdom(currentApp, "scout-prev-active@example.com", "PrevActive");
    await fund("PrevActive");
    const A = await playerOf("PrevActive");
    const owned = await ownedTiles(A.id);
    const capital = owned.find((t) => t.isCapital)!;
    expect(
      (await appInject(a, "POST", `/api/world/regions/${capital.regionKey}/buildings`, { type: "scout_hq" }))
        .statusCode,
    ).toBe(201);

    const t0 = Date.now();
    const start = await getRegionScoutState(A.userId, t0);
    const firstTarget = [...start.candidates].sort((x, y) => y.steps - x.steps)[0]!.targetRegionKey;
    const first = await completeScoutMission(A.userId, firstTarget, t0);
    const atFieldAt = Date.parse(first.discoveryEndsAt) + 2;
    const atField = await getRegionScoutState(A.userId, atFieldAt);
    expect(atField.recall.previousRegionKey).toBe(capital.regionKey);

    const target = [...atField.candidates].sort((x, y) => y.steps - x.steps)[0]!.targetRegionKey;
    const launchAt = atFieldAt + 1000;
    const launched = await launchRegionScoutMission(A.userId, target, launchAt);
    expect(launched.mission.route.length - 1).toBeGreaterThanOrEqual(2);
    const step = gameConfig.regionScouting.msPerEdge;
    const recallAt = launchAt + Math.floor(step * 1.5);

    const recall = await recallRegionScout(A.userId, "previous", recallAt);
    expect(recall).toMatchObject({
      destination: "previous",
      targetRegionKey: firstTarget,
      status: "RETURNING",
      recalled: true,
    });
    const mission = recall.mission!;
    expect(mission.id).toBe(launched.mission.id);
    expect(mission.route[mission.route.length - 1]).toBe(firstTarget);
    await expectValidRoute(mission.route);
    expect(mission.startFraction).toBeGreaterThan(0);
    expect(mission.startFraction).toBeLessThan(1);
    expect(await prisma.regionScoutMission.count({ where: { playerId: A.id } })).toBe(2);

    // Same destination is idempotent, including through the cancel endpoint.
    const repeat = await recallRegionScout(A.userId, "previous", recallAt + 1000);
    expect(repeat).toMatchObject({ recalled: false });
    expect(repeat.mission!.id).toBe(mission.id);
    expect(repeat.mission!.arrivesAt).toBe(mission.arrivesAt);
    const cancelSame = await cancelRegionScoutMission(A.userId, mission.id, "previous", recallAt + 2000);
    expect(cancelSame).toMatchObject({ status: "RETURNING", targetRegionKey: firstTarget });
    expect(cancelSame.mission!.arrivesAt).toBe(mission.arrivesAt);

    // A different destination is refused — no silent re-route to the camp.
    await expect(recallRegionScout(A.userId, "hq", recallAt + 3000)).rejects.toMatchObject({
      code: "SCOUT_RETURN_LOCKED",
    });
    await expect(
      cancelRegionScoutMission(A.userId, mission.id, "hq", recallAt + 3000),
    ).rejects.toMatchObject({ code: "SCOUT_RETURN_LOCKED" });
    const locked = await appInject(a, "POST", "/api/world/scout/recall", { destination: "hq" });
    expect(locked.statusCode).toBe(409);
    expect(locked.json().error.code).toBe("SCOUT_RETURN_LOCKED");
    const lockedCancel = await appInject(a, "POST", `/api/world/scout/missions/${mission.id}/cancel`, {
      destination: "hq",
    });
    expect(lockedCancel.statusCode).toBe(409);
    expect(lockedCancel.json().error.code).toBe("SCOUT_RETURN_LOCKED");
    expect((await prisma.regionScoutMission.findUniqueOrThrow({ where: { id: mission.id } })).targetRegionKey).toBe(
      firstTarget,
    );

    const done = await getRegionScoutState(A.userId, Date.parse(mission.arrivesAt) + 1);
    expect(done.mission).toBeNull();
    expect(done.scout).toMatchObject({ regionKey: firstTarget, status: "IDLE" });
    expect(
      await prisma.regionDiscovery.count({ where: { playerId: A.id, regionKey: target } }),
    ).toBe(0);
  }, 120_000);

  it("explains an unavailable previous region and refuses an unreachable one without falling back to camp", async () => {
    const a = await createKingdom(currentApp, "scout-prev-missing@example.com", "PrevMissing");
    await fund("PrevMissing");
    const A = await playerOf("PrevMissing");
    const owned = await ownedTiles(A.id);
    const capital = owned.find((t) => t.isCapital)!;
    expect(
      (await appInject(a, "POST", `/api/world/regions/${capital.regionKey}/buildings`, { type: "scout_hq" }))
        .statusCode,
    ).toBe(201);

    // No mission history yet: previous is honestly unavailable.
    const fresh = await getRegionScoutState(A.userId, Date.now());
    expect(fresh.recall.previousRegionKey).toBeNull();
    expect(fresh.recall.canReturnToPrevious).toBe(false);
    expect(fresh.recall.previousReason).toMatch(/No previous region/);
    const noPrevious = await appInject(a, "POST", "/api/world/scout/recall", { destination: "previous" });
    expect(noPrevious.statusCode).toBe(409);
    expect(noPrevious.json().error.code).toBe("NO_PREVIOUS_REGION");
    expect(await prisma.regionScoutMission.count({ where: { playerId: A.id } })).toBe(0);
    expect((await prisma.regionScout.findUniqueOrThrow({ where: { playerId: A.id } })).status).toBe("IDLE");

    // Build real history A -> B -> C, then hide B. "Previous" must be explained
    // as unreachable, never redirected to the camp.
    const t0 = Date.now();
    const start = await getRegionScoutState(A.userId, t0);
    const firstTarget = [...start.candidates].sort((x, y) => y.steps - x.steps)[0]!.targetRegionKey;
    const first = await completeScoutMission(A.userId, firstTarget, t0);
    const atFirst = await getRegionScoutState(A.userId, Date.parse(first.discoveryEndsAt) + 2);
    const secondTarget = [...atFirst.candidates].sort((x, y) => y.steps - x.steps)[0]!.targetRegionKey;
    const second = await completeScoutMission(A.userId, secondTarget, Date.parse(first.discoveryEndsAt) + 3);
    const atSecond = await getRegionScoutState(A.userId, Date.parse(second.discoveryEndsAt) + 2);
    expect(atSecond.recall.previousRegionKey).toBe(firstTarget);

    await prisma.regionDiscovery.deleteMany({ where: { playerId: A.id, regionKey: firstTarget } });
    const hidden = await getRegionScoutState(A.userId, Date.parse(second.discoveryEndsAt) + 3);
    expect(hidden.recall.previousRegionKey).toBe(firstTarget);
    expect(hidden.recall.canReturnToPrevious).toBe(false);
    expect(hidden.recall.previousReason).toMatch(/no longer in known territory/i);
    expect(hidden.recall.canReturnToHq).toBe(true);

    const missionsBefore = await prisma.regionScoutMission.count({ where: { playerId: A.id } });
    const unreachable = await appInject(a, "POST", "/api/world/scout/recall", { destination: "previous" });
    expect(unreachable.statusCode).toBe(409);
    expect(unreachable.json().error.code).toBe("NO_PREVIOUS_ROUTE");
    expect(await prisma.regionScoutMission.count({ where: { playerId: A.id } })).toBe(missionsBefore);
    const still = await prisma.regionScout.findUniqueOrThrow({ where: { playerId: A.id } });
    expect(still).toMatchObject({ regionKey: secondTarget, status: "IDLE" });

    // The camp return remains available and still targets the real HQ.
    const camp = await recallRegionScout(A.userId, "hq", Date.parse(second.discoveryEndsAt) + 4);
    expect(camp).toMatchObject({ destination: "hq", targetRegionKey: capital.regionKey, status: "RETURNING" });
    await expectValidRoute(camp.mission!.route);
  }, 120_000);

  it("keeps discovery and scout state isolated per ruler and refuses foreign ids", async () => {
    const a = await createKingdom(currentApp, "scout-iso-a@example.com", "IsoRulerA");
    const b = await createKingdom(currentApp, "scout-iso-b@example.com", "IsoRulerB");
    const A = await playerOf("IsoRulerA");
    const world = await worldB();

    // A private reveal for A must not appear on B's authenticated map.
    const hidden = await prisma.tile.findFirstOrThrow({
      where: { worldId: world.id, ownerPlayerId: null, isCapital: false, regionKey: { not: null } },
      orderBy: { regionKey: "desc" },
    });
    await prisma.regionDiscovery.create({
      data: { playerId: A.id, worldId: world.id, regionKey: hidden.regionKey! },
    });
    const aMap = await regionMap(a);
    const bMap = await regionMap(b);
    expect(aMap.discoveredRegionKeys).toContain(hidden.regionKey);
    expect(bMap.discoveredRegionKeys).not.toContain(hidden.regionKey);

    // Both may launch only their own HQ missions; timestamps are server-owned.
    await fund("IsoRulerA");
    const ownedA = await ownedTiles(A.id);
    const hqTile = ownedA.find((t) => t.isCapital)!;
    expect((await appInject(a, "POST", `/api/world/regions/${hqTile.regionKey}/buildings`, { type: "scout_hq" })).statusCode).toBe(201);

    // A client-supplied route/timing/discovery payload is ignored: only the
    // target is read, and unknown region ids are refused, never trusted.
    const forged = await appInject(a, "POST", "/api/world/scout/missions", {
      targetRegionKey: "region-999999",
      route: ["region-1"],
      arrivesAt: "2000-01-01T00:00:00.000Z",
      discoveryEndsAt: "2000-01-01T00:00:00.000Z",
      discovered: true,
    });
    expect([400, 409]).toContain(forged.statusCode);
    expect(await prisma.regionDiscovery.count({ where: { playerId: A.id, regionKey: "region-999999" } })).toBe(0);

    const invalid = await appInject(a, "POST", "/api/world/scout/missions", { targetRegionKey: "not-a-region" });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error.code).toBe("VALIDATION");

    // A ruler with no HQ on their own account keeps an empty, private state.
    const bState = await appInject(b, "GET", "/api/world/scout");
    expect(bState.statusCode).toBe(200);
    expect(bState.json().data).toMatchObject({ hq: null, mission: null, canLaunch: false });
  });
});
