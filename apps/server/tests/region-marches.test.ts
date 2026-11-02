// Map Phase 13B: expansion on the region graph. A region kingdom starts with
// exactly its six regions, marches over real TileEdge adjacency with the
// Phase 25 clock (30s per crossed boundary), conquers exactly what the rules
// allow, and can never touch capitals, protected players, other worlds, or the
// legacy grid.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp, prisma } from "../src/app.js";
import { resolveDueAttacks } from "../src/modules/combat/service.js";
import { gameConfig } from "../src/game/config.js";
import { findRegionRoute, regionFootprintTileIds, type RegionGraph } from "../src/game/world/regionRoute.js";
import { regionGraphFor } from "../src/modules/world/regiongraph.js";
import { REGION_WORLD_NAME, seedRegionWorld } from "../src/scripts/seed-region-world.js";
import { cleanDb, getCsrf, mergeCookieHeaders, parseSetCookies } from "./helpers.js";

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

async function fund(name: string, amount = 100_000) {
  const p = await playerOf(name);
  for (const type of ["gold", "food", "wood"] as const) {
    const row = await prisma.playerResource.findFirstOrThrow({ where: { playerId: p.id, type } });
    await prisma.playerResource.update({ where: { id: row.id }, data: { amount } });
  }
}

/** Past the 48h new-player protection window, like the grid suites do. */
async function age(name: string, hours = 72) {
  const p = await playerOf(name);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: p.userId } });
  await prisma.user.update({ where: { id: user.id }, data: { createdAt: new Date(Date.now() - hours * 3_600_000) } });
}

async function recruit(ctx: Ctx, count: number) {
  const res = await appInject(ctx, "POST", "/api/army/recruit", { type: "militia", count });
  expect(res.statusCode).toBe(201);
}

// All API calls go through one helper so headers never drift.
let currentApp: Awaited<ReturnType<typeof buildApp>>;
async function appInject(ctx: Ctx, method: "GET" | "POST", url: string, payload?: unknown) {
  return currentApp.inject({
    method,
    url,
    headers: { ...authHeaders(ctx), ...(payload !== undefined ? { "content-type": "application/json" } : {}) },
    ...(payload !== undefined ? { payload } : {}),
  });
}

async function ownedTiles(playerId: string) {
  const world = await worldB();
  return prisma.tile.findMany({ where: { worldId: world.id, ownerPlayerId: playerId } });
}

async function ownedIdsOf(playerId: string): Promise<Set<string>> {
  return new Set((await ownedTiles(playerId)).map((t) => t.id));
}

function rIdx(graph: RegionGraph, tileId: string): number {
  return Number(graph.byTileId.get(tileId)!.regionKey.slice("region-".length));
}

async function graph(): Promise<RegionGraph> {
  return regionGraphFor((await worldB()).id);
}

async function ownerOfTileId(tileId: string): Promise<string | null> {
  return (await prisma.tile.findUniqueOrThrow({ where: { id: tileId }, select: { ownerPlayerId: true } })).ownerPlayerId;
}

/** Deterministic neutral region sharing a boundary with the owned regions. */
async function neutralNeighbourOf(ownedIds: Set<string>): Promise<{ id: string; regionKey: string }> {
  const g = await graph();
  for (const id of [...ownedIds].sort((a, b) => rIdx(g, a) - rIdx(g, b))) {
    for (const nId of g.adjacency.get(id) ?? []) {
      if ((await ownerOfTileId(nId)) === null) return { id: nId, regionKey: g.byTileId.get(nId)!.regionKey };
    }
  }
  throw new Error("No neutral neighbour of the owned regions.");
}

/** Deterministic region at graph distance exactly 2: reachable, not adjacent. */
async function distantNeutralRegion(ownedIds: Set<string>): Promise<{ id: string; regionKey: string }> {
  const g = await graph();
  const depth1 = new Set<string>();
  for (const id of ownedIds) for (const n of g.adjacency.get(id) ?? []) depth1.add(n);
  for (const id of [...depth1].sort((a, b) => rIdx(g, a) - rIdx(g, b))) {
    for (const n of g.adjacency.get(id) ?? []) {
      if (ownedIds.has(n) || depth1.has(n)) continue;
      if ((await ownerOfTileId(n)) === null) return { id: n, regionKey: g.byTileId.get(n)!.regionKey };
    }
  }
  throw new Error("No distant neutral region found.");
}

/** A region in another connected component — no road can ever reach it. */
async function disconnectedRegion(ownedIds: Set<string>): Promise<{ id: string; regionKey: string }> {
  const g = await graph();
  const seen = new Set(ownedIds);
  let frontier = [...ownedIds];
  while (frontier.length > 0) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const n of g.adjacency.get(id) ?? []) {
        if (!seen.has(n)) {
          seen.add(n);
          next.push(n);
        }
      }
    }
    frontier = next;
  }
  const other = [...g.byTileId.keys()].find((id) => !seen.has(id));
  if (!other) throw new Error("Geometry is fully connected: no island region exists.");
  return { id: other, regionKey: g.byTileId.get(other)!.regionKey };
}

async function capitalKeyOf(playerId: string): Promise<string> {
  const tiles = await ownedTiles(playerId);
  const capital = tiles.find((t) => t.isCapital);
  if (!capital) throw new Error("No capital region.");
  return capital.regionKey as string;
}

async function forceDue(attackId: string, ms = 1000) {
  await prisma.attack.update({ where: { id: attackId }, data: { arrivesAt: new Date(Date.now() - ms) } });
}

describe("region world marches", () => {
  beforeEach(async () => {
    await cleanDb();
    await seedRegionWorld(prisma);
    currentApp = await buildApp();
  });

  afterEach(async () => {
    await currentApp.close();
  });

  it("marches over the region graph and conquers a legal neighbour exactly once", async () => {
    const a = await createKingdom(currentApp, "m1a@example.com", "MarcherOne");
    await createKingdom(currentApp, "m1b@example.com", "KeeperOne");
    await age("MarcherOne");
    await age("KeeperOne");
    await fund("MarcherOne");
    await recruit(a, 20);

    const A = await playerOf("MarcherOne");
    const B = await playerOf("KeeperOne");
    // A fresh kingdom starts with EXACTLY its six regions.
    const owned = await ownedTiles(A.id);
    expect(owned).toHaveLength(6);
    const capital = owned.find((t) => t.isCapital)!;

    // The target: a neutral region sharing a boundary with A's land, then held
    // by the defender (with a building, which transfers on conquest).
    const target = await neutralNeighbourOf(new Set(owned.map((t) => t.id)));
    await prisma.tile.update({ where: { id: target.id }, data: { ownerPlayerId: B.id } });
    await prisma.territoryBuilding.create({ data: { tileId: target.id, type: "farm", level: 2 } });
    // Phase 25 fog: the panel is only readable for a region the ruler knows.
    // Reveal the target directly; this suite is about marches/conquest, not
    // scouting. On the map, a scout mission would have revealed it first.
    await prisma.regionDiscovery.createMany({
      data: [{ playerId: A.id, worldId: (await worldB()).id, regionKey: target.regionKey }],
      skipDuplicates: true,
    });

    // Read-only guidance agrees with the graph before anything is launched.
    const info = await appInject(a, "GET", `/api/world/regions/${target.regionKey}/conquest-info`);
    expect(info.statusCode).toBe(200);
    const infoData = info.json().data as {
      conquerable: boolean;
      adjacent: boolean;
      march: { fromRegion: string; steps: number; cost: number; estimatedMs: number } | null;
      heldBy: { displayName: string } | null;
    };
    expect(infoData.conquerable).toBe(true);
    expect(infoData.adjacent).toBe(true);
    expect(infoData.heldBy?.displayName).toBe("KeeperOne");
    expect(owned.map((t) => t.regionKey)).toContain(infoData.march!.fromRegion);
    // Phase 25: every crossed region boundary costs a flat 30 seconds.
    expect(infoData.march!.estimatedMs).toBe(infoData.march!.steps * 30_000);

    // Launch over the graph, from the capital region.
    const t0 = Date.now();
    const launch = await appInject(a, "POST", "/api/attacks", {
      fromRegion: capital.regionKey,
      toRegion: target.regionKey,
      units: { militia: 15 },
    });
    expect(launch.statusCode).toBe(201);
    const march = launch.json().data as {
      id: string;
      fromRegion: string;
      toRegion: string;
      path: string[];
      distanceTiles: number;
      arrivesAt: string;
    };
    expect(march.fromRegion).toBe(capital.regionKey);
    expect(march.toRegion).toBe(target.regionKey);
    expect(march.path[0]).toBe(capital.regionKey);
    expect(march.path[march.path.length - 1]).toBe(target.regionKey);
    for (const key of march.path) expect(key).toMatch(/^region-\d{1,6}$/);
    expect(march.distanceTiles).toBe(march.path.length - 1);
    // Phase 25: region marching is 30s per adjacent edge, regardless of the
    // unit composition or the warden's old grid march-speed modifier.
    const expected = march.distanceTiles * 30_000;
    expect(Math.abs(new Date(march.arrivesAt).getTime() - t0 - expected)).toBeLessThan(2000);

    // Escrow is immediate, exactly like the grid.
    const atkArmy = await prisma.army.findUniqueOrThrow({ where: { playerId: A.id } });
    expect((await prisma.armyUnit.findFirst({ where: { armyId: atkArmy.id, type: "militia" } }))!.count).toBe(5);

    // The list view exposes region ids and a region-keyed path.
    const list = await appInject(a, "GET", "/api/attacks");
    const row = (list.json().data as { id: string; fromRegion: string; toRegion: string; path: string[]; status: string }[])[0]!;
    expect(row).toMatchObject({ id: march.id, fromRegion: capital.regionKey, toRegion: target.regionKey, status: "MARCHING" });
    expect(row.path).toEqual(march.path);

    // Resolution (a "restart" reads the same durable Postgres rows).
    await forceDue(march.id);
    expect((await resolveDueAttacks()).resolved).toBe(1);
    const done = await prisma.attack.findUniqueOrThrow({ where: { id: march.id } });
    expect(done.status).toBe("RESOLVED");
    const result = done.result as { attackerWins: boolean; conquered: boolean; conqueredTiles: number };
    expect(result.attackerWins).toBe(true);
    expect(result.conquered).toBe(true);
    expect(result.conqueredTiles).toBe(1);

    // Phase 28: the authoritative event carries the pre-battle counts and the
    // survivors used to stage the client vignette. Nothing is client-derived.
    const battleEvent = await prisma.gameEventLog.findFirstOrThrow({
      where: { playerId: A.id, eventType: "battle.resolved" },
    });
    const battlePayload = battleEvent.payload as Record<string, unknown>;
    expect(battlePayload).toMatchObject({
      attackId: march.id,
      fromRegion: capital.regionKey,
      toRegion: target.regionKey,
      attackerPlayerId: A.id,
      defenderPlayerId: B.id,
      attackerTroops: 15,
      defenderTroops: 0,
      defenderSurvivors: 0,
    });
    expect(battlePayload.attackerSurvivors).toBeGreaterThan(0);
    expect(battlePayload.attackerSurvivors).toBeLessThanOrEqual(15);

    // The region (and its building) transferred; survivors returned; garrison
    // stands on the captured region; the defender lost exactly that region.
    expect((await prisma.tile.findUniqueOrThrow({ where: { id: target.id } })).ownerPlayerId).toBe(A.id);
    expect(await prisma.territoryBuilding.findMany({ where: { tileId: target.id } })).toHaveLength(1);
    expect((await prisma.armyUnit.findFirst({ where: { armyId: atkArmy.id, type: "militia" } }))!.count).toBeGreaterThan(5);
    expect(await prisma.army.findUniqueOrThrow({ where: { playerId: A.id } })).toMatchObject({
      locationX: (await prisma.tile.findUniqueOrThrow({ where: { id: target.id } })).x,
      locationY: (await prisma.tile.findUniqueOrThrow({ where: { id: target.id } })).y,
    });
    expect(await ownedTiles(A.id)).toHaveLength(7);
    expect(await ownedTiles(B.id)).toHaveLength(6);
    const map = await appInject(a, "GET", "/api/world/regionmap");
    // (The defender also has an army row — resolution settles upkeep on both
    // sides — so filter to the attacker's garrison, now standing on the target.)
    const armyViews = (map.json().data as { armies: { playerId: string; regionKey: string; strength: number }[] }).armies;
    expect(armyViews.filter((m) => m.playerId === A.id)).toEqual([
      { id: expect.any(String), playerId: A.id, regionKey: target.regionKey, strength: expect.any(Number) },
    ]);

    // Exactly once: further sweeps resolve nothing new.
    expect((await resolveDueAttacks()).resolved).toBe(0);
    expect((await resolveDueAttacks()).resolved).toBe(0);
    expect(await ownedTiles(A.id)).toHaveLength(7);
  }, 120_000);

  it("rejects non-adjacent targets, unknown regions and disconnected routes", async () => {
    const a = await createKingdom(currentApp, "m2@example.com", "MarcherTwo");
    await age("MarcherTwo");
    await fund("MarcherTwo");
    await recruit(a, 5);
    const A = await playerOf("MarcherTwo");
    const ownedIds = await ownedIdsOf(A.id);
    const capitalKey = await capitalKeyOf(A.id);

    // Connected but not touching your land: conquest needs a shared boundary.
    const far = await distantNeutralRegion(ownedIds);
    const notAdjacent = await appInject(a, "POST", "/api/attacks", {
      fromRegion: capitalKey,
      toRegion: far.regionKey,
      units: { militia: 1 },
    });
    expect(notAdjacent.statusCode).toBe(400);
    expect(notAdjacent.json().error.code).toBe("NOT_ADJACENT");

    // Same region at both ends.
    const same = await appInject(a, "POST", "/api/attacks", {
      fromRegion: capitalKey,
      toRegion: capitalKey,
      units: { militia: 1 },
    });
    expect(same.statusCode).toBe(400);
    expect(same.json().error.code).toBe("VALIDATION");

    // Unknown / foreign region ids simply do not exist in this world.
    const unknown = await appInject(a, "POST", "/api/attacks", {
      fromRegion: capitalKey,
      toRegion: "region-99999",
      units: { militia: 1 },
    });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().error.code).toBe("NOT_FOUND");

    // Staging must be your own region.
    const notOwner = await appInject(a, "POST", "/api/attacks", {
      fromRegion: far.regionKey,
      toRegion: capitalKey,
      units: { militia: 1 },
    });
    expect(notOwner.statusCode).toBe(409);
    expect(notOwner.json().error.code).toBe("NOT_OWNER");

    // Islands exist in the frozen geometry: even land you hold cannot be
    // reached by road. The router says so, the MOVE march says so, and the
    // failed transaction leaves no attack row behind.
    const g = await graph();
    const island = await disconnectedRegion(ownedIds);
    expect(findRegionRoute(g, capitalKey, island.regionKey)).toBeNull();
    await prisma.tile.update({ where: { id: island.id }, data: { ownerPlayerId: A.id } });
    const noRoute = await appInject(a, "POST", "/api/attacks", {
      fromRegion: capitalKey,
      toRegion: island.regionKey,
      kind: "MOVE",
    });
    expect(noRoute.statusCode).toBe(400);
    expect(noRoute.json().error.code).toBe("NO_ROUTE");
    expect(await prisma.attack.count()).toBe(0);
    expect((await prisma.tile.findUniqueOrThrow({ where: { id: island.id } })).ownerPlayerId).toBe(A.id);
  }, 120_000);

  it("rejects attacks on owned regions even via direct API, and never treats an army as ownership", async () => {
    const a = await createKingdom(currentApp, "m-own@example.com", "MarcherOwn");
    await createKingdom(currentApp, "m-own-b@example.com", "KeeperOwn");
    await age("MarcherOwn");
    await fund("MarcherOwn");
    await recruit(a, 5);
    const A = await playerOf("MarcherOwn");
    const B = await playerOf("KeeperOwn");
    const capitalKey = await capitalKeyOf(A.id);
    const owned = await ownedTiles(A.id);
    const ownOther = owned.find((t) => !t.isCapital)!;

    const own = await appInject(a, "POST", "/api/attacks", {
      fromRegion: capitalKey,
      toRegion: ownOther.regionKey,
      units: { militia: 1 },
    });
    expect(own.statusCode).toBe(409);
    expect(own.json().error.code).toBe("OWN_TARGET");
    expect(own.json().error.message).toBe(
      "You already own that region; attacks can only target neutral or rival land.",
    );
    expect(await prisma.attack.count()).toBe(0);
    expect((await prisma.army.findUniqueOrThrow({ where: { playerId: A.id } })).locationX).not.toBeNull();

    // A rival army standing on NEUTRAL land is not ownership: the same attack
    // remains legal and is launched normally.
    const neutral = await neutralNeighbourOf(new Set(owned.map((t) => t.id)));
    const neutralTile = await prisma.tile.findUniqueOrThrow({ where: { id: neutral.id } });
    expect(neutralTile.ownerPlayerId).toBeNull();
    // Fixture only: the rival has a standing host on NEUTRAL land. No tile
    // ownership is granted here, so the attack below must still be legal.
    await prisma.army.create({
      data: {
        playerId: B.id,
        lastUpkeepAt: new Date(),
        locationX: neutralTile.x,
        locationY: neutralTile.y,
      },
    });
    const legal = await appInject(a, "POST", "/api/attacks", {
      fromRegion: capitalKey,
      toRegion: neutral.regionKey,
      units: { militia: 1 },
    });
    expect(legal.statusCode).toBe(201);
    expect(legal.json().data.toRegion).toBe(neutral.regionKey);
    expect(await prisma.attack.count()).toBe(1);
  }, 120_000);

  it("keeps capitals immune, honours new-player protection, and re-checks both at resolution", async () => {
    const a = await createKingdom(currentApp, "m3a@example.com", "MarcherThree");
    await createKingdom(currentApp, "m3b@example.com", "KeeperThree");
    await createKingdom(currentApp, "m3c@example.com", "FreshLord"); // protected
    await age("MarcherThree");
    await age("KeeperThree");
    await fund("MarcherThree");
    await recruit(a, 20);

    const A = await playerOf("MarcherThree");
    const B = await playerOf("KeeperThree");
    const C = await playerOf("FreshLord");
    const ownedIds = await ownedIdsOf(A.id);
    const capitalKey = await capitalKeyOf(A.id);

    // A capital region can never be marched on (and the guidance says why).
    const bCapital = await capitalKeyOf(B.id);
    const cap = await appInject(a, "POST", "/api/attacks", { fromRegion: capitalKey, toRegion: bCapital, units: { militia: 5 } });
    expect(cap.statusCode).toBe(409);
    expect(cap.json().error.code).toBe("CAPITAL_IMMUNE");
    // Phase 25 fog: the enemy capital is hidden until genuinely discovered.
    // This suite is about capital immunity, so reveal it directly and confirm
    // the guidance then reports the capital rule (a hidden region stays 404).
    await prisma.regionDiscovery.create({
      data: { playerId: A.id, worldId: (await worldB()).id, regionKey: bCapital },
    });
    const info = await appInject(a, "GET", `/api/world/regions/${bCapital}/conquest-info`);
    expect(info.json().data).toMatchObject({ conquerable: false, isCapital: true });
    expect((info.json().data as { reasons: { code: string }[] }).reasons.map((r) => r.code)).toContain("CAPITAL_IMMUNE");

    // D7: a radius-0 capital domain is structurally empty — there is no
    // footprint to sweep even if the transfer path were somehow reached.
    const g = await graph();
    const bCapitalTile = await prisma.tile.findFirstOrThrow({
      where: { worldId: (await worldB()).id, regionKey: bCapital },
    });
    expect(regionFootprintTileIds(g, bCapitalTile.id, 0)).toEqual([]);

    // A fresh kingdom (inside the 48h window) cannot be attacked...
    const target = await neutralNeighbourOf(ownedIds);
    await prisma.tile.update({ where: { id: target.id }, data: { ownerPlayerId: C.id } });
    const prot = await appInject(a, "POST", "/api/attacks", { fromRegion: capitalKey, toRegion: target.regionKey, units: { militia: 5 } });
    expect(prot.statusCode).toBe(409);
    expect(prot.json().error.code).toBe("PROTECTED");

    // ...until the window passes; the march then launches and cancels cleanly
    // (region marches refund escrow like every other march).
    await age("FreshLord");
    const launch = await appInject(a, "POST", "/api/attacks", { fromRegion: capitalKey, toRegion: target.regionKey, units: { militia: 5 } });
    expect(launch.statusCode).toBe(201);
    const cancel = await currentApp.inject({
      method: "POST",
      url: `/api/attacks/${launch.json().data.id}/cancel`,
      headers: { "x-csrf-token": a.csrf.token, ...mergeCookieHeaders(a.csrf.jar, a.sessionJar) },
    });
    expect(cancel.statusCode).toBe(200);
    // 20 recruited − 5 escrowed + 5 refunded by the cancel.
    expect((await prisma.armyUnit.findFirst({ where: { type: "militia" } }))!.count).toBe(20);

    // Resolution re-validates ownership AND capital status: making the target
    // a capital while the army is on the road blocks the conquest outright.
    // (15 militia: a level-1 ruler's base defense alone is 11, so a token
    // march loses the battle before the capital rule is ever reached.)
    const target2 = await neutralNeighbourOf(await ownedIdsOf(A.id));
    const launch2 = await appInject(a, "POST", "/api/attacks", { fromRegion: capitalKey, toRegion: target2.regionKey, units: { militia: 15 } });
    expect(launch2.statusCode).toBe(201);
    await prisma.tile.update({ where: { id: target2.id }, data: { isCapital: true } });
    await forceDue(launch2.json().data.id as string);
    await resolveDueAttacks();
    const done = await prisma.attack.findUniqueOrThrow({ where: { id: launch2.json().data.id as string } });
    const result = done.result as { attackerWins: boolean; conquered: boolean; conquestBlocked: string | null };
    expect(result.attackerWins).toBe(true);
    expect(result.conquered).toBe(false);
    expect(result.conquestBlocked).toBe("CAPITAL_IMMUNE");
    expect((await prisma.tile.findUniqueOrThrow({ where: { id: target2.id } })).ownerPlayerId).toBeNull();
  }, 120_000);

  it("sweeps a landmark domain exactly by BFS depth, sparing third parties and deeper regions", async () => {
    const a = await createKingdom(currentApp, "m4a@example.com", "MarcherFour");
    await createKingdom(currentApp, "m4c@example.com", "ThirdParty"); // owned by nobody relevant yet
    await age("MarcherFour");
    await age("ThirdParty");
    await fund("MarcherFour");
    await recruit(a, 20);

    const A = await playerOf("MarcherFour");
    const C = await playerOf("ThirdParty");
    const ownedIds = await ownedIdsOf(A.id);
    const g = await graph();

    // A neutral STRONGHOLD (radius 2) anchors on a region next to A's land.
    const anchor = await neutralNeighbourOf(ownedIds);
    // Phase 25 fog: the panel is only readable for a region the ruler knows.
    // Reveal the anchor directly; this suite is about the domain sweep, not
    // scouting. The map itself would have required a scout mission first.
    await prisma.regionDiscovery.createMany({
      data: [{ playerId: A.id, worldId: (await worldB()).id, regionKey: anchor.regionKey }],
      skipDuplicates: true,
    });
    const anchorTile = await prisma.tile.findUniqueOrThrow({ where: { id: anchor.id } });
    await prisma.landmark.create({
      data: { worldId: anchorTile.worldId, x: anchorTile.x, y: anchorTile.y, kind: "STRONGHOLD", name: "Border Hold", radius: 2 },
    });

    const depthIds = regionFootprintTileIds(g, anchor.id, 2);
    expect(depthIds.length).toBeGreaterThan(0);
    // Populate the domain: one third-party region inside it, and one neutral
    // region at depth 3 (beyond the radius) that must never move.
    const thirdParty = depthIds.find((id) => !ownedIds.has(id) && id !== anchor.id)!;
    await prisma.tile.update({ where: { id: thirdParty }, data: { ownerPlayerId: C.id } });
    // A neutral region at BFS depth 3 — beyond the radius, it must never move.
    let depth3: string | undefined;
    for (const id of regionFootprintTileIds(g, anchor.id, 3)) {
      if (depthIds.includes(id) || ownedIds.has(id) || id === anchor.id) continue;
      if ((await ownerOfTileId(id)) === null) {
        depth3 = id;
        break;
      }
    }
    if (!depth3) throw new Error("No neutral region at BFS depth 3 around the anchor.");

    // Expected domain, computed independently from the graph + live owners:
    // BFS depth <= 2, holdable (all plains), never a capital, never the
    // requester's, only neutral or the defeated holder's (here: neutral).
    const rows = await prisma.tile.findMany({ where: { id: { in: depthIds } } });
    const expectedDomain = rows.filter((t) => t.ownerPlayerId === null && !t.isCapital).map((t) => t.id);
    const expectedTransferred = new Set([anchor.id, ...expectedDomain]);

    // The read-only preview agrees with exactly that set (map = server truth).
    const panel = await appInject(a, "GET", `/api/world/regions/${anchor.regionKey}/stronghold`);
    expect(panel.statusCode).toBe(200);
    const panelData = panel.json().data as {
      fortification: number;
      landmark: { kind: string; name: string; fortification: number; footprint: string[] } | null;
      conquest: { conquerable: boolean };
    };
    expect(panelData.landmark).toMatchObject({ kind: "STRONGHOLD", name: "Border Hold", fortification: 4 });
    expect(panelData.fortification).toBe(4); // no local buildings on the anchor
    expect(panelData.conquest.conquerable).toBe(true);
    const expectedKeys = rows.filter((t) => expectedTransferred.has(t.id) && t.id !== anchor.id).map((t) => t.regionKey as string);
    expect(new Set(panelData.landmark!.footprint)).toEqual(new Set(expectedKeys));

    // Conquer the anchor: the domain comes with it, exactly to BFS depth.
    const launch = await appInject(a, "POST", "/api/attacks", {
      fromRegion: (await capitalKeyOf(A.id)),
      toRegion: anchor.regionKey,
      units: { militia: 15 },
    });
    expect(launch.statusCode).toBe(201);
    await forceDue(launch.json().data.id as string);
    expect((await resolveDueAttacks()).resolved).toBe(1);
    const done = await prisma.attack.findUniqueOrThrow({ where: { id: launch.json().data.id as string } });
    const result = done.result as { attackerWins: boolean; conquered: boolean; conqueredTiles: number };
    expect(result.attackerWins).toBe(true);
    expect(result.conquered).toBe(true);
    expect(result.conqueredTiles).toBe(expectedTransferred.size);

    const ownedNow = new Set((await ownedTiles(A.id)).map((t) => t.id));
    for (const id of expectedTransferred) expect(ownedNow.has(id)).toBe(true);
    // Third party untouched, depth-3 region untouched, nothing outside swept.
    expect((await ownerOfTileId(thirdParty))).toBe(C.id);
    expect((await ownerOfTileId(depth3))).toBeNull(); // one step beyond the radius
    expect(ownedNow.size).toBe(6 + expectedTransferred.size);
  }, 120_000);

  it("lets exactly one of two racing marches take the target — no lost update", async () => {
    const a = await createKingdom(currentApp, "m5a@example.com", "RacerA");
    const b = await createKingdom(currentApp, "m5b@example.com", "RacerB");
    await age("RacerA");
    await age("RacerB");
    await fund("RacerA");
    await fund("RacerB");
    await recruit(a, 20);
    await recruit(b, 20);

    const A = await playerOf("RacerA");
    const B = await playerOf("RacerB");
    // One neutral target bordered by A's land and by a region given to B, so
    // both kingdoms launch legal marches at the same tile.
    const target = await neutralNeighbourOf(await ownedIdsOf(A.id));
    const g = await graph();
    const ownedAIds = await ownedIdsOf(A.id);
    let bStaging: string | undefined;
    for (const id of g.adjacency.get(target.id) ?? []) {
      if (ownedAIds.has(id)) continue;
      if ((await ownerOfTileId(id)) === null) {
        bStaging = id;
        break;
      }
    }
    if (!bStaging) throw new Error("Target has no second neutral neighbour for the race.");
    await prisma.tile.update({ where: { id: bStaging }, data: { ownerPlayerId: B.id } });
    const ownedA = await ownedTiles(A.id); // 6
    const ownedB = await ownedTiles(B.id); // 7 (6 + staging)

    const launchA = await appInject(a, "POST", "/api/attacks", {
      fromRegion: (await capitalKeyOf(A.id)),
      toRegion: target.regionKey,
      units: { militia: 15 },
    });
    const launchB = await appInject(b, "POST", "/api/attacks", {
      fromRegion: g.byTileId.get(bStaging)!.regionKey,
      toRegion: target.regionKey,
      units: { militia: 15 },
    });
    expect(launchA.statusCode).toBe(201);
    expect(launchB.statusCode).toBe(201);

    // Two workers race the same due list.
    await forceDue(launchA.json().data.id as string);
    await forceDue(launchB.json().data.id as string);
    await Promise.all([resolveDueAttacks(), resolveDueAttacks()]);

    const rows = await prisma.attack.findMany();
    expect(rows.every((r) => r.status === "RESOLVED")).toBe(true);
    const results = rows.map((r) => (r.result as { conquered: boolean }).conquered);
    expect(results.some((c) => c)).toBe(true); // at least the first writer won

    // Ownership is never lost, duplicated or corrupted: the target belongs to
    // exactly one ruler, and the pair's total territory grew by exactly one.
    const owner = (await prisma.tile.findUniqueOrThrow({ where: { id: target.id } })).ownerPlayerId;
    expect([A.id, B.id]).toContain(owner);
    expect((await ownedTiles(A.id)).length + (await ownedTiles(B.id)).length).toBe(ownedA.length + ownedB.length + 1);
  }, 120_000);

  it("MOVE relocates the garrison without combat, escrow, or ownership change", async () => {
    const a = await createKingdom(currentApp, "m6@example.com", "MarcherSix");
    await age("MarcherSix");
    await fund("MarcherSix");
    await recruit(a, 5);
    const A = await playerOf("MarcherSix");

    const owned = await ownedTiles(A.id);
    const capital = owned.find((t) => t.isCapital)!;
    const dest = owned.find((t) => !t.isCapital)!; // the six starting regions are edge-connected
    const g = await graph();
    expect(findRegionRoute(g, capital.regionKey as string, dest.regionKey as string)).not.toBeNull();

    const launch = await appInject(a, "POST", "/api/attacks", {
      fromRegion: capital.regionKey,
      toRegion: dest.regionKey,
      kind: "MOVE",
    });
    expect(launch.statusCode).toBe(201);
    // Nothing escrowed: the whole garrison simply marches.
    expect((await prisma.armyUnit.findFirst({ where: { type: "militia" } }))!.count).toBe(5);

    await forceDue(launch.json().data.id as string);
    expect((await resolveDueAttacks()).resolved).toBe(1);
    const done = await prisma.attack.findUniqueOrThrow({ where: { id: launch.json().data.id as string } });
    expect((done.result as { kind: string; landed: boolean })).toEqual({ kind: "MOVE", landed: true });
    expect(await prisma.army.findUniqueOrThrow({ where: { playerId: A.id } })).toMatchObject({
      locationX: dest.x,
      locationY: dest.y,
    });
    // Territory is untouched by a reposition.
    expect(await ownedTiles(A.id)).toHaveLength(6);

    // A MOVE can only reposition onto land you hold.
    const neutral = await neutralNeighbourOf(await ownedIdsOf(A.id));
    const slip = await appInject(a, "POST", "/api/attacks", {
      fromRegion: capital.regionKey,
      toRegion: neutral.regionKey,
      kind: "MOVE",
    });
    expect(slip.statusCode).toBe(409);
    expect(slip.json().error.code).toBe("NOT_OWNER");
  }, 120_000);

  it("returns the standing host to the server-derived capital over time (real client payload)", async () => {
    const a = await createKingdom(currentApp, "m6b@example.com", "MarcherSixB");
    await age("MarcherSixB");
    await fund("MarcherSixB");
    await recruit(a, 5);
    const A = await playerOf("MarcherSixB");

    const owned = await ownedTiles(A.id);
    const capital = owned.find((t) => t.isCapital)!;
    const field = owned.find((t) => !t.isCapital)!;
    // The browser sends `units: {}` for MOVE (whole garrison). This exact body
    // used to fail schema validation with HTTP 400 before any march existed.
    const outward = await appInject(a, "POST", "/api/attacks", {
      fromRegion: capital.regionKey,
      toRegion: field.regionKey,
      kind: "MOVE",
      units: {},
    });
    expect(outward.statusCode).toBe(201);

    // While that MOVE is in the air the host is away: returning must be an
    // honest MARCH_BUSY, never AT_CAPITAL based on the stale standing tile.
    const busy = await appInject(a, "POST", "/api/attacks/return", {});
    expect(busy.statusCode).toBe(409);
    expect(busy.json().error.code).toBe("MARCH_BUSY");

    await forceDue(outward.json().data.id as string);
    expect((await resolveDueAttacks()).resolved).toBe(1);
    const army = await prisma.army.findUniqueOrThrow({ where: { playerId: A.id } });
    expect(army).toMatchObject({ locationX: field.x, locationY: field.y });
    const attacksBefore = await prisma.attack.count({ where: { attackerPlayerId: A.id } });

    const returned = await appInject(a, "POST", "/api/attacks/return", { armyId: army.id });
    expect(returned.statusCode).toBe(200);
    const ack = returned.json().data as {
      armyId: string;
      status: string;
      attackId: string;
      fromRegion: string;
      toRegion: string;
      path: string[];
      departsAt: string;
      arrivesAt: string;
    };
    expect(ack).toMatchObject({
      armyId: army.id,
      status: "LAUNCHED",
      fromRegion: field.regionKey,
      toRegion: capital.regionKey,
    });
    expect(ack.path[0]).toBe(field.regionKey);
    expect(ack.path[ack.path.length - 1]).toBe(capital.regionKey);
    expect(Date.parse(ack.arrivesAt) - Date.parse(ack.departsAt)).toBe(
      (ack.path.length - 1) * gameConfig.regionMarches.msPerEdge,
    );
    expect(await prisma.attack.count({ where: { attackerPlayerId: A.id } })).toBe(attacksBefore + 1);

    // No teleport, no troop/territory loss while the march is still running.
    expect(await prisma.army.findUniqueOrThrow({ where: { playerId: A.id } })).toMatchObject({
      locationX: field.x,
      locationY: field.y,
    });
    expect((await prisma.armyUnit.findFirstOrThrow({ where: { army: { playerId: A.id }, type: "militia" } })).count).toBe(5);
    expect(await ownedTiles(A.id)).toHaveLength(6);

    // Clicking again reports the same persisted march, not a duplicate.
    const duplicate = await appInject(a, "POST", "/api/attacks/return", { armyId: army.id });
    expect(duplicate.statusCode).toBe(200);
    expect(duplicate.json().data).toMatchObject({
      status: "RETURNING",
      attackId: ack.attackId,
      fromRegion: ack.fromRegion,
      toRegion: ack.toRegion,
      departsAt: ack.departsAt,
      arrivesAt: ack.arrivesAt,
    });
    expect(await prisma.attack.count({ where: { attackerPlayerId: A.id } })).toBe(attacksBefore + 1);

    // Arrival is a normal MOVE resolution: the garrison lands at the capital.
    await forceDue(ack.attackId);
    expect((await resolveDueAttacks()).resolved).toBe(1);
    expect(await prisma.army.findUniqueOrThrow({ where: { playerId: A.id } })).toMatchObject({
      locationX: capital.x,
      locationY: capital.y,
    });

    // Already home: idempotent AT_CAPITAL with no extra march.
    const home = await appInject(a, "POST", "/api/attacks/return", { armyId: army.id });
    expect(home.statusCode).toBe(200);
    expect(home.json().data).toMatchObject({ status: "AT_CAPITAL", attackId: null, toRegion: capital.regionKey });
    expect(await prisma.attack.count({ where: { attackerPlayerId: A.id } })).toBe(attacksBefore + 1);

    // A stale/foreign army id is refused instead of moving somebody else.
    const stale = await appInject(a, "POST", "/api/attacks/return", {
      armyId: "00000000-0000-0000-0000-000000000000",
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe("STALE_ARMY");
    expect(await ownedTiles(A.id)).toHaveLength(6);
  }, 120_000);

  it("serializes concurrent return clicks into exactly one march", async () => {
    const a = await createKingdom(currentApp, "m6c@example.com", "MarcherSixC");
    await age("MarcherSixC");
    await fund("MarcherSixC");
    await recruit(a, 5);
    const A = await playerOf("MarcherSixC");
    const owned = await ownedTiles(A.id);
    const capital = owned.find((t) => t.isCapital)!;
    const field = owned.find((t) => !t.isCapital)!;

    const outward = await appInject(a, "POST", "/api/attacks", {
      fromRegion: capital.regionKey,
      toRegion: field.regionKey,
      kind: "MOVE",
    });
    expect(outward.statusCode).toBe(201);
    await forceDue(outward.json().data.id as string);
    await resolveDueAttacks();
    const army = await prisma.army.findUniqueOrThrow({ where: { playerId: A.id } });
    const before = await prisma.attack.count({ where: { attackerPlayerId: A.id } });

    const [first, second] = await Promise.all([
      appInject(a, "POST", "/api/attacks/return", { armyId: army.id }),
      appInject(a, "POST", "/api/attacks/return", { armyId: army.id }),
    ]);
    expect([first.statusCode, second.statusCode]).toEqual([200, 200]);
    const statuses = [first.json().data.status, second.json().data.status].sort();
    expect(statuses).toEqual(["LAUNCHED", "RETURNING"]);
    expect(first.json().data.attackId).toBe(second.json().data.attackId);
    expect(await prisma.attack.count({ where: { attackerPlayerId: A.id } })).toBe(before + 1);
    expect(
      await prisma.attack.count({
        where: { attackerPlayerId: A.id, status: "MARCHING", kind: "MOVE" },
      }),
    ).toBe(1);
  }, 120_000);

  it("isolates worlds: mismatched addressing is refused and the legacy grid keeps working", async () => {
    const a = await createKingdom(currentApp, "m7a@example.com", "MarcherSeven");
    await age("MarcherSeven");
    const A = await playerOf("MarcherSeven");
    const capitalKey = await capitalKeyOf(A.id);
    const target = await neutralNeighbourOf(await ownedIdsOf(A.id));

    // Region ruler: raw coordinates are a grid-only language.
    const gridBody = await appInject(a, "POST", "/api/attacks", { fromX: 1, fromY: 1, toX: 2, toY: 2, units: { militia: 1 } });
    expect(gridBody.statusCode).toBe(409);
    expect(gridBody.json().error.code).toBe("NOT_AVAILABLE_IN_WORLD");
    const gridInfo = await appInject(a, "GET", "/api/world/tiles/1/1/conquest-info");
    expect(gridInfo.statusCode).toBe(409);
    expect(gridInfo.json().error.code).toBe("NOT_AVAILABLE_IN_WORLD");

    // Mixing both addressing styles in one body is rejected outright.
    const mixed = await appInject(a, "POST", "/api/attacks", {
      fromX: 1, fromY: 1, toX: 2, toY: 2,
      fromRegion: capitalKey, toRegion: target.regionKey,
      units: { militia: 1 },
    });
    expect(mixed.statusCode).toBe(400);
    expect(mixed.json().error.code).toBe("VALIDATION");

    // The grid world must exist before we un-assign the ruler: a NULL
    // worldId falls back to `main`, which 404s (NO_WORLD) when absent —
    // the mismatch mapping itself only runs once the world kind is known.
    const main = await prisma.world.create({ data: { name: "main", size: 50, seed: "legacy-smoke-13b" } });
    await prisma.tile.createMany({
      data: [
        { worldId: main.id, x: 5, y: 5, terrain: "plains", ownerPlayerId: A.id },
        { worldId: main.id, x: 6, y: 6, terrain: "plains" },
      ],
    });

    // A legacy-style ruler (worldId NULL, like every pre-13 account) is
    // refused on region surfaces and keeps the grid language everywhere.
    await prisma.player.update({ where: { id: A.id }, data: { worldId: null } });
    const legacyOnRegion = await appInject(a, "POST", "/api/attacks", { fromRegion: capitalKey, toRegion: target.regionKey, units: { militia: 1 } });
    expect(legacyOnRegion.statusCode).toBe(409);
    expect(legacyOnRegion.json().error.code).toBe("NO_REGION_WORLD");
    const legacyInfo = await appInject(a, "GET", `/api/world/regions/${target.regionKey}/conquest-info`);
    expect(legacyInfo.statusCode).toBe(409);
    expect(legacyInfo.json().error.code).toBe("NO_REGION_WORLD");

    // The grid world is fully functional in the same database: a normal
    // coordinate march resolves against `main` as it always did.
    await fund("MarcherSeven");
    await recruit(a, 5);
    const gridLaunch = await appInject(a, "POST", "/api/attacks", { fromX: 5, fromY: 5, toX: 6, toY: 6, units: { militia: 1 } });
    expect(gridLaunch.statusCode).toBe(201);
    expect(gridLaunch.json().data.path.length).toBeGreaterThanOrEqual(2);
    expect(gridLaunch.json().data.fromRegion).toBeUndefined(); // grid payload unchanged

    // And region coordinates can never be addressed from the grid: the
    // synthetic x = 100000 + N fails loudly against the 50x50 bounds.
    const crossGrid = await appInject(a, "POST", "/api/attacks", { fromX: 100000, fromY: 0, toX: 100001, toY: 0, units: { militia: 1 } });
    expect(crossGrid.statusCode).toBe(400);
    expect(crossGrid.json().error.code).toBe("OUT_OF_BOUNDS");
  }, 120_000);

  it("reclaims a crashed worker's claim and resolves the march after a restart", async () => {
    const a = await createKingdom(currentApp, "m8@example.com", "MarcherEight");
    await age("MarcherEight");
    await fund("MarcherEight");
    await recruit(a, 20);
    const A = await playerOf("MarcherEight");
    const capitalKey = await capitalKeyOf(A.id);
    const target = await neutralNeighbourOf(await ownedIdsOf(A.id));

    const launch = await appInject(a, "POST", "/api/attacks", {
      fromRegion: capitalKey,
      toRegion: target.regionKey,
      units: { militia: 15 },
    });
    expect(launch.statusCode).toBe(201);
    const attackId = launch.json().data.id as string;

    // Simulate a worker that died mid-resolution: the claim is stale past
    // staleClaimMs, so a fresh worker (fresh app "restart") reclaims it.
    await prisma.attack.update({
      where: { id: attackId },
      data: { status: "RESOLVING", arrivesAt: new Date(Date.now() - 6 * 60_000) },
    });
    await currentApp.close();
    currentApp = await buildApp();
    expect((await resolveDueAttacks()).resolved).toBe(1);
    const done = await prisma.attack.findUniqueOrThrow({ where: { id: attackId } });
    expect(done.status).toBe("RESOLVED");
    expect((done.result as { conquered: boolean }).conquered).toBe(true);
    expect((await prisma.tile.findUniqueOrThrow({ where: { id: target.id } })).ownerPlayerId).toBe(A.id);
  }, 120_000);
});
