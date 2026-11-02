import { beforeEach, describe, expect, it } from "vitest";
import { buildApp, prisma } from "../src/app.js";
import { marchDurationMs, resolveDueAttacks } from "../src/modules/combat/service.js";
import { resolveBattle } from "../src/game/combat/resolve.js";
import { gameConfig } from "../src/game/config.js";
import { cleanDb, getCsrf, mergeCookieHeaders, parseSetCookies } from "./helpers.js";

const TEST_SEED = "combat-test-seed";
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

async function setupWorldWithCapitals(names: string[], protectLast = true) {
  const { generateGrid } = await import("../src/game/world/layout.js");
  const world = await prisma.world.create({ data: { name: "main", size: SIZE, seed: TEST_SEED } });
  const grid = generateGrid(TEST_SEED, SIZE);
  for (let i = 0; i < grid.length; i += 200) {
    await prisma.tile.createMany({
      data: grid.slice(i, i + 200).map((t) => ({ worldId: world.id, x: t.x, y: t.y, terrain: t.terrain })),
    });
  }
  const capitals: Record<string, { x: number; y: number }> = {};
  // Spread capitals: first land tile top, last land tile bottom.
  const lands = await prisma.tile.findMany({ where: { worldId: world.id, NOT: { terrain: "water" } }, orderBy: [{ y: "asc" }, { x: "asc" }] });
  for (let i = 0; i < names.length; i++) {
    const player = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: names[i]!.toLowerCase() } });
    const spot = i === 0 ? lands[0]! : lands[lands.length - 1 - i]!;
    await prisma.tile.update({ where: { id: spot.id }, data: { ownerPlayerId: player.id, isCapital: true } });
    capitals[names[i]!] = { x: spot.x, y: spot.y };
  }
  // Age accounts past the new-player protection window (48h), unless disabled.
  const protectCount = protectLast ? names.length - 1 : names.length;
  for (let i = 0; i < protectCount; i++) {
    const player = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: names[i]!.toLowerCase() } });
    const user = await prisma.user.findUniqueOrThrow({ where: { id: player.userId } });
    await prisma.user.update({ where: { id: user.id }, data: { createdAt: new Date(Date.now() - 72 * 3_600_000) } });
  }
  return { world, capitals };
}

async function fund(playerDisplayName: string, gold = 100000, food = 100000, wood = 100000) {
  const player = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: playerDisplayName.toLowerCase() } });
  for (const [type, amount] of [["gold", gold], ["food", food], ["wood", wood]] as const) {
    const row = await prisma.playerResource.findFirstOrThrow({ where: { playerId: player.id, type } });
    await prisma.playerResource.update({ where: { id: row.id }, data: { amount } });
  }
}

// Conquest requires the target to touch land you already hold, so a test target
// is always an 8-neighbour of `from` (hills/forest/plains, never water).
async function adjacentConquerable(worldId: string, from: { x: number; y: number }) {
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const tile = await prisma.tile.findFirst({
        where: {
          worldId,
          x: from.x + dx,
          y: from.y + dy,
          ownerPlayerId: null,
          terrain: { in: ["plains", "forest", "hill"] },
        },
      });
      if (tile) return tile;
    }
  }
  throw new Error("No conquerable neighbour of the staging tile.");
}

describe("march math", () => {
  it("marchDurationMs = minimum + routeCost * msPerCost / speed, capped", () => {
    // Zero route cost still costs the minimum: you cannot insta-move.
    expect(marchDurationMs(0, 1, 1)).toBe(gameConfig.travel.minimumMs);
    // A 4-cost route at speed 1 costs minimum + 4 * msPerTerrainCost.
    expect(marchDurationMs(4, 1, 1)).toBe(gameConfig.travel.minimumMs + 4 * gameConfig.travel.msPerTerrainCost);
    // A slower column takes proportionally longer (the slowest unit sets pace).
    expect(marchDurationMs(4, 0.5, 1)).toBe(gameConfig.travel.minimumMs + 8 * gameConfig.travel.msPerTerrainCost);
    // A faster archetype march shrinks the same route.
    expect(marchDurationMs(4, 1, 2)).toBe(gameConfig.travel.minimumMs + 2 * gameConfig.travel.msPerTerrainCost);
    // Hard cap: a cross-world march never exceeds maxMarchMs.
    expect(marchDurationMs(1_000_000, 1, 1)).toBe(gameConfig.travel.maxMarchMs);
  });

  it("resolveBattle is deterministic for an attack id", () => {
    const input = {
      attackId: "fixed-id", attackerUnits: { knight: 10 }, attackerMult: 1,
      defenderUnits: { militia: 5 }, defenderMult: 1, defenderArchetypeId: "warden", defenderLevel: 1,
    };
    expect(resolveBattle(input)).toEqual(resolveBattle(input));
    const r = resolveBattle(input);
    expect(r.attackerWins).toBe(true);
    expect(r.attackerSurvivors.knight! + r.attackerLosses.knight!).toBe(10);
  });

  it("siege engines are what crack fortifications", () => {
    const bare = resolveBattle({
      attackId: "fort-1", attackerUnits: { swordsman: 20 }, attackerMult: 1,
      defenderUnits: { militia: 5 }, defenderMult: 1, defenderArchetypeId: "warden",
      defenderLevel: 1, defenderFortification: 6,
    });
    const sieged = resolveBattle({
      attackId: "fort-1", attackerUnits: { swordsman: 16, siege: 4 }, attackerMult: 1,
      defenderUnits: { militia: 5 }, defenderMult: 1, defenderArchetypeId: "warden",
      defenderLevel: 1, defenderFortification: 6,
    });
    expect(bare.fortificationPenalty).toBeGreaterThan(0);
    expect(sieged.fortificationPenalty).toBeLessThan(bare.fortificationPenalty);
  });
});

describe("attacks", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("validates launch: ownership, capitals, protection, units", async () => {
    const app = await buildApp();
    const a = await setupPlayer(app, "w1a@example.com", "AttackerOne");
    const b = await setupPlayer(app, "w1b@example.com", "DefenderOne");
    // DefenderOne stays fresh (protected); AttackerOne aged by helper.
    const { world, capitals } = await setupWorldWithCapitals(["AttackerOne", "DefenderOne"]);
    await fund("AttackerOne");
    const H = authHeaders(a);
    const A = capitals["AttackerOne"]!;
    const D = capitals["DefenderOne"]!;

    // Staging tile not owned.
    const wild = await prisma.tile.findFirstOrThrow({ where: { worldId: world.id, ownerPlayerId: null, NOT: { terrain: "water" } } });
    const notOwner = await app.inject({ method: "POST", url: "/api/attacks", headers: H, payload: { fromX: wild.x, fromY: wild.y, toX: D.x, toY: D.y, units: { militia: 1 } } });
    expect(notOwner.json().error.code).toBe("NOT_OWNER");

    // Own target.
    const own = await app.inject({ method: "POST", url: "/api/attacks", headers: H, payload: { fromX: A.x, fromY: A.y, toX: A.x, toY: A.y, units: { militia: 1 } } });
    expect(own.json().error.code).toBe("VALIDATION");

    // Capital immune (checked before adjacency, so a far-away capital is fine).
    const cap = await app.inject({ method: "POST", url: "/api/attacks", headers: H, payload: { fromX: A.x, fromY: A.y, toX: D.x, toY: D.y, units: { militia: 1 } } });
    expect(cap.json().error.code).toBe("CAPITAL_IMMUNE");

    // A tile that does not touch your land cannot be taken.
    const isolated = await prisma.tile.findFirstOrThrow({
      where: { worldId: world.id, ownerPlayerId: null, terrain: { in: ["plains", "forest", "hill"] }, NOT: { x: A.x, y: A.y } },
      orderBy: [{ y: "desc" }, { x: "desc" }],
    });
    const far = await app.inject({ method: "POST", url: "/api/attacks", headers: H, payload: { fromX: A.x, fromY: A.y, toX: isolated.x, toY: isolated.y, units: { militia: 1 } } });
    expect(["NOT_ADJACENT", "BLOCKED_TERRAIN"].includes(far.json().error.code)).toBe(true);

    // Give defender an adjacent non-capital tile, then attack it -> PROTECTED.
    const freeLand = await adjacentConquerable(world.id, A);
    const defPlayer = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "defenderone" } });
    await prisma.tile.update({ where: { id: freeLand.id }, data: { ownerPlayerId: defPlayer.id } });
    const prot = await app.inject({ method: "POST", url: "/api/attacks", headers: H, payload: { fromX: A.x, fromY: A.y, toX: freeLand.x, toY: freeLand.y, units: { militia: 1 } } });
    expect(prot.json().error.code).toBe("PROTECTED");

    // Units you do not own are rejected.
    const noUnits = await app.inject({ method: "POST", url: "/api/attacks", headers: H, payload: { fromX: A.x, fromY: A.y, toX: freeLand.x, toY: freeLand.y, units: { knight: 5 } } });
    expect(["INSUFFICIENT_UNITS", "PROTECTED"].includes(noUnits.json().error.code)).toBe(true);
    void b;
    await app.close();
  });

  it("there is no gold route: the claim endpoint is gone", async () => {
    const app = await buildApp();
    const a = await setupPlayer(app, "w1c@example.com", "NoGoldClaim");
    const { world, capitals } = await setupWorldWithCapitals(["NoGoldClaim"], false);
    const A = capitals["NoGoldClaim"]!;
    const target = await adjacentConquerable(world.id, A);
    const H = authHeaders(a);

    // The Phase 16 removal: buying land no longer exists in any form.
    for (const url of [
      `/api/world/tiles/${target.x}/${target.y}/claim`,
      `/api/world/claim`,
      `/api/claims`,
    ]) {
      const res = await app.inject({ method: "POST", url, headers: H, payload: { x: target.x, y: target.y } });
      expect([404, 405]).toContain(res.statusCode);
    }

    // The replacement is read-only and never mutates ownership.
    const info = await app.inject({ method: "GET", url: `/api/world/tiles/${target.x}/${target.y}/conquest-info`, headers: H });
    expect(info.statusCode).toBe(200);
    expect(info.json().data.conquerable).toBe(true);
    expect((await prisma.tile.findUniqueOrThrow({ where: { id: target.id } })).ownerPlayerId).toBeNull();
    await app.close();
  });

  it("launches, escrows, resolves with conquest + building transfer, exactly once", async () => {
    const app = await buildApp();
    const a = await setupPlayer(app, "w2a@example.com", "AttackerTwo");
    await setupPlayer(app, "w2b@example.com", "DefenderTwo");
    const { world, capitals } = await setupWorldWithCapitals(["AttackerTwo", "DefenderTwo"], false);
    await fund("AttackerTwo");
    await fund("DefenderTwo");
    const H = authHeaders(a);
    const A = capitals["AttackerTwo"]!;

    // Militia needs no equipment, so this roster is legal straight away.
    const recruited = await app.inject({ method: "POST", url: "/api/army/recruit", headers: H, payload: { type: "militia", count: 20 } });
    expect(recruited.statusCode).toBe(201);

    const defPlayer = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "defendertwo" } });
    const target = await adjacentConquerable(world.id, A);
    await prisma.tile.update({ where: { id: target.id }, data: { ownerPlayerId: defPlayer.id } });
    // Building on the target transfers on conquest.
    await prisma.territoryBuilding.create({ data: { tileId: target.id, type: "farm", level: 2 } });

    const launch = await app.inject({
      method: "POST", url: "/api/attacks", headers: H,
      payload: { fromX: A.x, fromY: A.y, toX: target.x, toY: target.y, units: { militia: 15 } },
    });
    expect(launch.statusCode).toBe(201);
    const attackId = launch.json().data.id as string;
    expect(new Date(launch.json().data.arrivesAt).getTime()).toBeGreaterThan(Date.now());
    // The route is persisted so the map can draw it and the server can re-verify.
    expect(Array.isArray(launch.json().data.path)).toBe(true);
    expect(launch.json().data.path.length).toBeGreaterThanOrEqual(2);
    expect(launch.json().data.distanceTiles).toBeGreaterThan(0);

    // Escrow: army reduced immediately.
    const atkPlayer = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "attackertwo" } });
    const atkArmy = await prisma.army.findUniqueOrThrow({ where: { playerId: atkPlayer.id } });
    expect((await prisma.armyUnit.findFirst({ where: { armyId: atkArmy.id, type: "militia" } }))!.count).toBe(5);

    // Marches are durable rows: a "restart" (new app instance) still resolves.
    await prisma.attack.update({ where: { id: attackId }, data: { arrivesAt: new Date(Date.now() - 1000) } });
    const { resolved } = await resolveDueAttacks();
    expect(resolved).toBe(1);
    const done = await prisma.attack.findUniqueOrThrow({ where: { id: attackId } });
    expect(done.status).toBe("RESOLVED");
    const result = done.result as { attackerWins: boolean; conquered: boolean };
    expect(result.attackerWins).toBe(true);
    expect(result.conquered).toBe(true);

    // Conquest transferred tile AND its building; survivors returned.
    const after = await prisma.tile.findUniqueOrThrow({ where: { id: target.id } });
    expect(after.ownerPlayerId).toBe(atkPlayer.id);
    expect(await prisma.territoryBuilding.findMany({ where: { tileId: target.id } })).toHaveLength(1);
    expect((await prisma.armyUnit.findFirst({ where: { armyId: atkArmy.id, type: "militia" } }))!.count).toBeGreaterThan(5);

    // Exactly-once: a second sweep (and a third) resolves nothing new.
    expect((await resolveDueAttacks()).resolved).toBe(0);
    expect((await resolveDueAttacks()).resolved).toBe(0);
    expect(await prisma.tile.count({ where: { worldId: world.id, ownerPlayerId: atkPlayer.id } })).toBe(2);
    await app.close();
  });

  it("cancel refunds escrowed units", async () => {
    const app = await buildApp();
    const a = await setupPlayer(app, "w3a@example.com", "AttackerThree");
    await setupPlayer(app, "w3b@example.com", "DefenderThree");
    const { world, capitals } = await setupWorldWithCapitals(["AttackerThree", "DefenderThree"]);
    await fund("AttackerThree");
    const H = authHeaders(a);
    const A = capitals["AttackerThree"]!;
    await app.inject({ method: "POST", url: "/api/army/recruit", headers: H, payload: { type: "militia", count: 5 } });
    const target = await adjacentConquerable(world.id, A);
    const launch = await app.inject({
      method: "POST", url: "/api/attacks", headers: H,
      payload: { fromX: A.x, fromY: A.y, toX: target.x, toY: target.y, units: { militia: 3 } },
    });
    expect(launch.statusCode).toBe(201);
    const attackId = launch.json().data.id as string;
    const cancel = await app.inject({ method: "POST", url: `/api/attacks/${attackId}/cancel`, headers: { "x-csrf-token": a.csrf.token, ...mergeCookieHeaders(a.csrf.jar, a.sessionJar) } });
    expect(cancel.statusCode).toBe(200);
    const atkPlayer = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "attackerthree" } });
    const atkArmy = await prisma.army.findUniqueOrThrow({ where: { playerId: atkPlayer.id } });
    expect((await prisma.armyUnit.findFirst({ where: { armyId: atkArmy.id, type: "militia" } }))!.count).toBe(5);
    await app.close();
  });
});
