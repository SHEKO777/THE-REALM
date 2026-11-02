import { beforeEach, describe, expect, it } from "vitest";
import { buildApp, prisma } from "../src/app.js";
import { resolveDueAttacks } from "../src/modules/combat/service.js";
import { checkConquerable, isConquerableTerrain } from "../src/game/territory/conquest.js";
import { cleanDb, cookieHeader, getCsrf, mergeCookieHeaders, parseSetCookies } from "./helpers.js";

const TEST_SEED = "conquest-test-seed";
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

async function owner(playerDisplayName: string) {
  return prisma.player.findUniqueOrThrow({ where: { displayNameLower: playerDisplayName.toLowerCase() } });
}

// Give `player` a capital on `spot`, then age the account past protection.
async function giveCapital(worldId: string, playerDisplayName: string, orderBy: "first" | "last") {
  const p = await owner(playerDisplayName);
  const spot = await prisma.tile.findFirstOrThrow({
    where: { worldId, ownerPlayerId: null, NOT: { terrain: "water" } },
    orderBy: orderBy === "first" ? [{ y: "asc" }, { x: "asc" }] : [{ y: "desc" }, { x: "desc" }],
  });
  await prisma.tile.update({ where: { id: spot.id }, data: { ownerPlayerId: p.id, isCapital: true } });
  await prisma.user.update({ where: { id: p.userId }, data: { createdAt: new Date(Date.now() - 72 * 3_600_000) } });
  return { x: spot.x, y: spot.y, playerId: p.id };
}

// A holdable, unowned, 8-neighbour of `from`.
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

async function fund(playerDisplayName: string, amount = 100000) {
  const p = await owner(playerDisplayName);
  await prisma.playerResource.updateMany({ where: { playerId: p.id }, data: { amount } });
}

describe("pure conquest rules", () => {
  it("only holdable terrain can be conquered", () => {
    expect(isConquerableTerrain("plains")).toBe(true);
    expect(isConquerableTerrain("forest")).toBe(true);
    expect(isConquerableTerrain("hill")).toBe(true);
    expect(isConquerableTerrain("mountain")).toBe(false);
    expect(isConquerableTerrain("water")).toBe(false);
  });

  it("requires adjacent owned land and rejects own/capital targets", () => {
    const owned = [{ x: 2, y: 2 }];
    const base = {
      terrain: "plains",
      ownerPlayerId: null,
      requesterPlayerId: "me",
      isCapital: false,
      ownedTiles: owned,
    };
    expect(checkConquerable({ ...base, target: { x: 3, y: 3 } })).toEqual({ ok: true });
    expect(checkConquerable({ ...base, target: { x: 6, y: 6 } })).toMatchObject({ ok: false, code: "NOT_ADJACENT" });
    expect(checkConquerable({ ...base, target: { x: 3, y: 3 }, ownerPlayerId: "me" })).toMatchObject({ code: "OWN_TARGET" });
    expect(checkConquerable({ ...base, target: { x: 3, y: 3 }, isCapital: true })).toMatchObject({ code: "CAPITAL_IMMUNE" });
    expect(checkConquerable({ ...base, target: { x: 3, y: 3 }, terrain: "water" })).toMatchObject({ code: "BLOCKED_TERRAIN" });
    expect(checkConquerable({ ...base, target: { x: 3, y: 3 }, ownedTiles: [] })).toMatchObject({ code: "NO_TERRITORY" });
  });
});

describe("gold claiming is gone; conquest is military only", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("every claim/purchase route returns 404", async () => {
    const app = await buildApp();
    const ctx = await setupPlayer(app, "cq1@example.com", "LandlessLord");
    const world = await makeWorld();
    const cap = await giveCapital(world.id, "LandlessLord", "first");
    const target = await adjacentConquerable(world.id, cap);
    const H = authHeaders(ctx);

    for (const url of [
      `/api/world/tiles/${target.x}/${target.y}/claim`,
      `/api/world/tiles/${target.x}/${target.y}/claim-info`,
      "/api/world/claim",
      "/api/claims",
      "/api/territory/claim",
    ]) {
      const res = await app.inject({ method: "POST", url, headers: H, payload: { x: target.x, y: target.y } });
      expect([404, 405]).toContain(res.statusCode);
      const get = await app.inject({ method: "GET", url, headers: H });
      expect([404, 405]).toContain(get.statusCode);
    }

    // And no gold was spent anywhere: the purse is untouched.
    const gold = await prisma.playerResource.findFirstOrThrow({ where: { playerId: cap.playerId, type: "gold" } });
    expect(Number(gold.amount)).toBe(400);
    await app.close();
  });

  it("conquest-info is read-only guidance and never mutates ownership", async () => {
    const app = await buildApp();
    const ctx = await setupPlayer(app, "cq2@example.com", "ScoutLord");
    const world = await makeWorld();
    const cap = await giveCapital(world.id, "ScoutLord", "first");
    const target = await adjacentConquerable(world.id, cap);

    const info = await app.inject({
      method: "GET",
      url: `/api/world/tiles/${target.x}/${target.y}/conquest-info`,
      headers: { cookie: cookieHeader(ctx.sessionJar) },
    });
    expect(info.statusCode).toBe(200);
    const data = info.json().data;
    expect(data.conquerable).toBe(true);
    expect(data.adjacent).toBe(true);
    expect(data.march).not.toBeNull();
    expect(data.march!.estimatedMs).toBeGreaterThanOrEqual(0);
    expect(data.isCapital).toBe(false);

    // Ownership untouched by four reads.
    for (let i = 0; i < 4; i++) {
      await app.inject({ method: "GET", url: `/api/world/tiles/${target.x}/${target.y}/conquest-info`, headers: { cookie: cookieHeader(ctx.sessionJar) } });
    }
    expect((await prisma.tile.findUniqueOrThrow({ where: { id: target.id } })).ownerPlayerId).toBeNull();
    expect(await prisma.attack.count()).toBe(0);
    await app.close();
  });

  it("conquest-info explains why a tile cannot be taken", async () => {
    const app = await buildApp();
    const ctx = await setupPlayer(app, "cq3@example.com", "BlockedLord");
    const world = await makeWorld();
    const cap = await giveCapital(world.id, "BlockedLord", "first");
    await setupPlayer(app, "cq3b@example.com", "NeighbourLord");
    const rivalCap = await giveCapital(world.id, "NeighbourLord", "last");

    // Your own capital is simply not a target you can order a march against.
    const own = await app.inject({
      method: "GET",
      url: `/api/world/tiles/${cap.x}/${cap.y}/conquest-info`,
      headers: { cookie: cookieHeader(ctx.sessionJar) },
    });
    expect(own.json().data.conquerable).toBe(false);
    expect(own.json().data.reasons.map((r: { code: string }) => r.code)).toContain("OWN_TARGET");

    // A rival capital is immune even if it sat on your border.
    const rival = await app.inject({
      method: "GET",
      url: `/api/world/tiles/${rivalCap.x}/${rivalCap.y}/conquest-info`,
      headers: { cookie: cookieHeader(ctx.sessionJar) },
    });
    expect(rival.json().data.conquerable).toBe(false);
    expect(rival.json().data.isCapital).toBe(true);
    expect(rival.json().data.reasons.map((r: { code: string }) => r.code)).toContain("CAPITAL_IMMUNE");

    // Far wilderness: not adjacent yet.
    const far = await prisma.tile.findFirstOrThrow({
      where: { worldId: world.id, ownerPlayerId: null, terrain: { in: ["plains", "forest", "hill"] } },
      orderBy: [{ y: "desc" }, { x: "desc" }],
    });
    const farInfo = await app.inject({
      method: "GET",
      url: `/api/world/tiles/${far.x}/${far.y}/conquest-info`,
      headers: { cookie: cookieHeader(ctx.sessionJar) },
    });
    expect(farInfo.json().data.conquerable).toBe(false);
    expect(farInfo.json().data.adjacent).toBe(false);
    expect(farInfo.json().data.reasons.map((r: { code: string }) => r.code)).toContain("NOT_ADJACENT");
    await app.close();
  });

  it("auth is required for conquest guidance", async () => {
    const app = await buildApp();
    const ctx = await setupPlayer(app, "cq4@example.com", "AnonLord");
    const world = await makeWorld();
    const cap = await giveCapital(world.id, "AnonLord", "first");
    const target = await adjacentConquerable(world.id, cap);
    const url = `/api/world/tiles/${target.x}/${target.y}/conquest-info`;
    expect((await app.inject({ method: "GET", url })).statusCode).toBe(401);
    expect(
      (await app.inject({ method: "GET", url, headers: { cookie: cookieHeader(ctx.sessionJar) } })).statusCode,
    ).toBe(200);
    await app.close();
  });
});

describe("two rulers, one tile", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("the first march to arrive takes it; the second cannot steal it back", async () => {
    const app = await buildApp();
    const a = await setupPlayer(app, "r1a@example.com", "RivalAlpha");
    const b = await setupPlayer(app, "r1b@example.com", "RivalBeta");
    const world = await makeWorld();
    const capA = await giveCapital(world.id, "RivalAlpha", "first");
    const capB = await giveCapital(world.id, "RivalBeta", "last");
    await fund("RivalAlpha");
    await fund("RivalBeta");

    const target = await adjacentConquerable(world.id, capA);
    // Give Beta a staging tile next to the same target so both marches are legal.
    let betaStage: { x: number; y: number } | null = null;
    for (let dy = -1; dy <= 1 && !betaStage; dy++) {
      for (let dx = -1; dx <= 1 && !betaStage; dx++) {
        if (dx === 0 && dy === 0) continue;
        const x = target.x + dx;
        const y = target.y + dy;
        if (x === capA.x && y === capA.y) continue;
        const t = await prisma.tile.findFirst({ where: { worldId: world.id, x, y, ownerPlayerId: null, NOT: { terrain: "water" } } });
        if (t) betaStage = { x: t.x, y: t.y };
      }
    }
    expect(betaStage).not.toBeNull();
    await prisma.tile.update({
      where: { worldId_x_y: { worldId: world.id, x: betaStage!.x, y: betaStage!.y } },
      data: { ownerPlayerId: capB.playerId },
    });

    // Both rulers muster a militia column.
    for (const [ctx, who] of [
      [a, "RivalAlpha"],
      [b, "RivalBeta"],
    ] as const) {
      const res = await app.inject({
        method: "POST",
        url: "/api/army/recruit",
        headers: authHeaders(ctx),
        payload: { type: "militia", count: 10 },
      });
      expect(res.statusCode).toBe(201);
      void who;
    }

    const launch = async (ctx: Ctx, from: { x: number; y: number }) => {
      const res = await app.inject({
        method: "POST",
        url: "/api/attacks",
        headers: authHeaders(ctx),
        payload: { fromX: from.x, fromY: from.y, toX: target.x, toY: target.y, units: { militia: 10 } },
      });
      expect(res.statusCode).toBe(201);
      return res.json().data.id as string;
    };
    const alphaAttack = await launch(a, capA);
    const betaAttack = await launch(b, betaStage!);

    // Alpha arrives first, Beta a minute later.
    await prisma.attack.update({ where: { id: alphaAttack }, data: { arrivesAt: new Date(Date.now() - 2000) } });
    await prisma.attack.update({ where: { id: betaAttack }, data: { arrivesAt: new Date(Date.now() - 1000) } });

    const { resolved } = await resolveDueAttacks();
    expect(resolved).toBe(2);

    const alphaRow = await prisma.attack.findUniqueOrThrow({ where: { id: alphaAttack } });
    const betaRow = await prisma.attack.findUniqueOrThrow({ where: { id: betaAttack } });
    expect(alphaRow.status).toBe("RESOLVED");
    expect(betaRow.status).toBe("RESOLVED");

    const alphaResult = alphaRow.result as { conquered: boolean; attackerWins: boolean };
    const betaResult = betaRow.result as { conquered: boolean; attackerWins: boolean };
    expect(alphaResult.attackerWins).toBe(true);
    expect(alphaResult.conquered).toBe(true);
    // Beta arrives to find Alpha already holding it — a defended tile, not a
    // coin-flip. The conditional `ownerPlayerId` update is what stops a lost
    // update here.
    expect(betaResult.conquered).toBe(false);

    const after = await prisma.tile.findUniqueOrThrow({ where: { id: target.id } });
    expect(after.ownerPlayerId).toBe(capA.playerId);

    // A second sweep is a no-op: nothing re-resolves.
    expect((await resolveDueAttacks()).resolved).toBe(0);
    expect(await prisma.tile.count({ where: { worldId: world.id, ownerPlayerId: capA.playerId } })).toBe(2);
    await app.close();
  });

  it("concurrent workers resolve a due march exactly once", async () => {
    const app = await buildApp();
    const a = await setupPlayer(app, "r2@example.com", "SoloRuler");
    const world = await makeWorld();
    const cap = await giveCapital(world.id, "SoloRuler", "first");
    await fund("SoloRuler");
    const target = await adjacentConquerable(world.id, cap);

    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/army/recruit",
          headers: authHeaders(a),
          payload: { type: "militia", count: 15 },
        })
      ).statusCode,
    ).toBe(201);
    const launch = await app.inject({
      method: "POST",
      url: "/api/attacks",
      headers: authHeaders(a),
      payload: { fromX: cap.x, fromY: cap.y, toX: target.x, toY: target.y, units: { militia: 15 } },
    });
    expect(launch.statusCode).toBe(201);
    const id = launch.json().data.id as string;
    await prisma.attack.update({ where: { id }, data: { arrivesAt: new Date(Date.now() - 1000) } });

    // Two workers sweep at the same instant: exactly one may resolve it.
    const [r1, r2] = await Promise.all([resolveDueAttacks(), resolveDueAttacks()]);
    expect(r1.resolved + r2.resolved).toBe(1);
    expect(await prisma.attack.count({ where: { id, status: "RESOLVED" } })).toBe(1);
    expect(await prisma.gameEventLog.count({ where: { eventType: "battle.resolved" } })).toBe(1);
    // Ownership happened exactly once too.
    expect((await prisma.tile.findUniqueOrThrow({ where: { id: target.id } })).ownerPlayerId).not.toBeNull();
    // ...and the conquest fed the quest chain exactly once ("Take Ground",
    // the historical first_claim id).
    const p = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "soloruler" } });
    expect(
      await prisma.questProgress.findUnique({
        where: { playerId_questId_dateKey: { playerId: p.id, questId: "first_claim", dateKey: "" } },
      }),
    ).toMatchObject({ progress: 1 });
    await app.close();
  });
});
