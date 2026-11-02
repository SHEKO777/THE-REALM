import { describe, expect, it } from "vitest";
import { buildApp, prisma } from "../src/app.js";
import { LAIR_SPECS, generateLairs } from "../src/game/world/lairs.js";
import { getRecipeDef, isRecipeId } from "../src/game/crafting/recipes.js";
import { cleanDb, cookieHeader, getCsrf, mergeCookieHeaders, parseSetCookies } from "./helpers.js";

const SIZE = 48;
const TEST_SEED = "boss-test-world";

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

async function seedLair(worldId: string, overrides: Record<string, unknown> = {}) {
  const event = await prisma.worldEvent.create({
    data: { kind: "boss-lair", name: "Test Smith", startsAt: new Date(), endsAt: new Date(Date.now() + 99999999), payload: {} },
  });
  return prisma.worldBoss.create({
    data: {
      eventId: event.id,
      name: "Test Smith",
      hp: 60,
      maxHp: 60,
      status: "ACTIVE",
      kind: "BLACKSMITH",
      worldId,
      x: 10,
      y: 10,
      powerMult: 1,
      recipeId: "runeblade",
      ...overrides,
    } as never,
  });
}

describe("lair placement", () => {
  it("scatters six deterministic lairs on holdable ground", () => {
    expect(LAIR_SPECS).toHaveLength(6);
    expect(LAIR_SPECS.filter((l) => l.kind === "BLACKSMITH")).toHaveLength(3);
    const a = generateLairs(TEST_SEED, SIZE);
    const b = generateLairs(TEST_SEED, SIZE);
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThan(0);
    for (const l of a) {
      expect(l.x).toBeGreaterThanOrEqual(0);
      expect(l.x).toBeLessThan(SIZE);
      expect(l.maxHp).toBe(Math.round(l.baseHp * l.powerMult));
    }
    // Blacksmiths carry recipes, world bosses do not.
    for (const l of a.filter((x) => x.kind === "BLACKSMITH")) expect(l.recipeId).not.toBeNull();
    for (const l of a.filter((x) => x.kind === "WORLD")) expect(l.recipeId).toBeNull();
  });

  it("recipes resolve to real craftable gear", () => {
    for (const id of ["runeblade", "dragonscale_armor", "wyrmeye_amulet"] as const) {
      expect(isRecipeId(id)).toBe(true);
      expect(getRecipeDef(id).unlockedBy.length).toBeGreaterThan(0);
    }
    expect(isRecipeId("iron_sword")).toBe(false);
    expect(() => getRecipeDef("iron_sword")).toThrow();
  });
});

describe("blacksmith kills and recipe unlocks", () => {
  it("locked recipes fail, the kill unlocks contributors, then crafting works", async () => {
    const app = await buildApp();
    await cleanDb();
    const world = await makeWorld();
    const ctx = await registerUser(app, "smith1@example.com");
    const created = await app.inject({
      method: "POST",
      url: "/api/players",
      headers: authed(ctx),
      payload: { displayName: "SmithSlayer", classId: "pyre" },
    });
    expect(created.statusCode).toBe(201);
    const me = await prisma.user.findUniqueOrThrow({ where: { email: "smith1@example.com" } });
    const player = await prisma.player.findUniqueOrThrow({ where: { userId: me.id } });

    // Locked before the kill.
    const locked = await app.inject({
      method: "POST",
      url: "/api/items/craft",
      headers: authed(ctx),
      payload: { itemId: "runeblade" },
    });
    expect(locked.statusCode).toBe(409);
    expect(locked.json().error.code).toBe("RECIPE_LOCKED");

    // Explore the lair (fog gate), raise a host, and kill it.
    await prisma.exploredTile.create({ data: { playerId: player.id, worldId: world.id, x: 10, y: 10 } });
    const boss = await seedLair(world.id);
    const rec = await app.inject({
      method: "POST",
      url: "/api/army/recruit",
      headers: authed(ctx),
      payload: { type: "militia", count: 20 },
    });
    expect(rec.statusCode).toBe(201);
    let slain = false;
    for (let i = 0; i < 12 && !slain; i++) {
      const hit = await app.inject({ method: "POST", url: `/api/boss/${boss.id}/hit`, headers: authed(ctx), payload: {} });
      expect([200, 429].includes(hit.statusCode)).toBe(true);
      if (hit.statusCode === 200 && (hit.json().data as { slain?: boolean }).slain) slain = true;
      // Cooldown is per-minute: rewind it for the test.
      await prisma.bossContribution.updateMany({ where: { bossId: boss.id }, data: { updatedAt: new Date(Date.now() - 61_000) } });
    }
    expect(slain).toBe(true);

    // The contributor holds the unlock; crafting now works and spends materials.
    const unlock = await prisma.recipeUnlock.findUnique({
      where: { playerId_recipeId: { playerId: player.id, recipeId: "runeblade" } },
    });
    expect(unlock).not.toBeNull();
    await prisma.playerResource.updateMany({ where: { playerId: player.id, type: "gold" }, data: { amount: 5000 } });
    await prisma.playerResource.updateMany({ where: { playerId: player.id, type: "stone" }, data: { amount: 2000 } });
    const goldBefore = Number((await prisma.playerResource.findFirstOrThrow({ where: { playerId: player.id, type: "gold" } })).amount);
    const crafted = await app.inject({
      method: "POST",
      url: "/api/items/craft",
      headers: authed(ctx),
      payload: { itemId: "runeblade" },
    });
    expect(crafted.statusCode).toBe(201);
    const goldAfter = Number((await prisma.playerResource.findFirstOrThrow({ where: { playerId: player.id, type: "gold" } })).amount);
    expect(goldAfter).toBeLessThan(goldBefore);

    // A second kill claim is impossible: rewards went out exactly once.
    const again = await app.inject({ method: "POST", url: `/api/boss/${boss.id}/hit`, headers: authed(ctx), payload: {} });
    expect(again.statusCode).toBe(409);
    await app.close();
  });

  it("unexplored lairs stay hidden from detail, hit, and marker feeds", async () => {
    const app = await buildApp();
    await cleanDb();
    const world = await makeWorld();
    const ctx = await registerUser(app, "fog1@example.com");
    expect(
      (await app.inject({ method: "POST", url: "/api/players", headers: authed(ctx), payload: { displayName: "FogLord", classId: "gilt" } })).statusCode,
    ).toBe(201);
    const boss = await seedLair(world.id);
    // Guessing the id reveals nothing anywhere.
    expect((await app.inject({ method: "GET", url: `/api/boss/${boss.id}`, headers: { cookie: cookieHeader(ctx.sessionJar) } })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: `/api/boss/${boss.id}/hit`, headers: authed(ctx), payload: {} })).statusCode).toBe(409);
    const markers = await app.inject({ method: "GET", url: "/api/world/bosses", headers: { cookie: cookieHeader(ctx.sessionJar) } });
    expect((markers.json().data as unknown[]).some((m) => (m as { id: string }).id === boss.id)).toBe(false);
    await app.close();
  });

  it("a commanding hero hits harder for the same army", async () => {
    const app = await buildApp();
    await cleanDb();
    const world = await makeWorld();
    const mk = async (email: string, name: string) => {
      const ctx = await registerUser(app, email);
      await app.inject({ method: "POST", url: "/api/players", headers: authed(ctx), payload: { displayName: name, classId: "pyre" } });
      const me = await prisma.user.findUniqueOrThrow({ where: { email } });
      const player = await prisma.player.findUniqueOrThrow({ where: { userId: me.id } });
      await prisma.exploredTile.create({ data: { playerId: player.id, worldId: world.id, x: 10, y: 10 } });
      await app.inject({ method: "POST", url: "/api/army/recruit", headers: authed(ctx), payload: { type: "militia", count: 10 } });
      return { ctx, player };
    };
    const a = await mk("heroa@example.com", "HeroA");
    const b = await mk("herob@example.com", "HeroB");
    // B's starter takes command; A's army marches leaderless.
    const heroB = await prisma.hero.findFirstOrThrow({ where: { playerId: b.player.id, isStarter: true } });
    await app.inject({ method: "POST", url: `/api/heroes/${heroB.id}/command`, headers: authed(b.ctx), payload: {} });
    const bossA = await seedLair(world.id, { name: "Boss A" });
    const bossB = await seedLair(world.id, { name: "Boss B", x: 20, y: 20 });
    await prisma.exploredTile.create({ data: { playerId: a.player.id, worldId: world.id, x: 20, y: 20 } });
    await prisma.exploredTile.create({ data: { playerId: b.player.id, worldId: world.id, x: 20, y: 20 } });
    const hitA = await app.inject({ method: "POST", url: `/api/boss/${bossA.id}/hit`, headers: authed(a.ctx), payload: {} });
    const hitB = await app.inject({ method: "POST", url: `/api/boss/${bossB.id}/hit`, headers: authed(b.ctx), payload: {} });
    const dmgA = (hitA.json().data as { damage: number }).damage;
    const dmgB = (hitB.json().data as { damage: number }).damage;
    expect(dmgB).toBeGreaterThan(dmgA);
    await app.close();
  });
});
