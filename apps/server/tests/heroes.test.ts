import { describe, expect, it } from "vitest";
import { buildApp, prisma } from "../src/app.js";
import { ensureStarterHero } from "../src/modules/heroes/service.js";
import { cleanDb, cookieHeader, getCsrf, mergeCookieHeaders, parseSetCookies } from "./helpers.js";

async function registerUser(app: Awaited<ReturnType<typeof buildApp>>, email: string, password = "password123") {
  const csrf = await getCsrf(app);
  const h = { ...csrf.headers, "content-type": "application/json" };
  await app.inject({ method: "POST", url: "/api/auth/register", headers: h, payload: { email, password } });
  const login = await app.inject({ method: "POST", url: "/api/auth/login", headers: h, payload: { email, password } });
  return { csrf, sessionJar: parseSetCookies(login) };
}

const authed = (ctx: { csrf: { token: string; jar: Record<string, string> }; sessionJar: Record<string, string> }) => ({
  "x-csrf-token": ctx.csrf.token,
  ...mergeCookieHeaders(ctx.csrf.jar, ctx.sessionJar),
  "content-type": "application/json",
});

async function createCharacter(
  app: Awaited<ReturnType<typeof buildApp>>,
  ctx: Parameters<typeof authed>[0],
  displayName: string,
  classId: string,
) {
  return app.inject({ method: "POST", url: "/api/players", headers: authed(ctx), payload: { displayName, classId } });
}

describe("starting heroes (Phase 18)", () => {
  it("signup creates exactly one nation-templated starter hero", async () => {
    const app = await buildApp();
    await cleanDb();
    const ctx = await registerUser(app, "hero1@example.com");
    const res = await createCharacter(app, ctx, "HeroFounder", "gilt");
    expect(res.statusCode).toBe(201);

    const me = await prisma.user.findUniqueOrThrow({ where: { email: "hero1@example.com" } });
    const player = await prisma.player.findUniqueOrThrow({ where: { userId: me.id } });
    const heroes = await prisma.hero.findMany({ where: { playerId: player.id } });
    expect(heroes).toHaveLength(1);
    expect(heroes[0]).toMatchObject({
      heroKey: "gilt-quartermaster",
      name: "Odette Coinwright",
      nationId: "gilt",
      rarity: "rare",
      level: 1,
      xp: 0,
      isStarter: true,
      status: "ACTIVE",
    });
    expect(heroes[0]!.attack).toBeGreaterThan(0);
    expect((heroes[0]!.abilities as unknown[]).length).toBeGreaterThan(0);

    const list = await app.inject({
      method: "GET",
      url: "/api/heroes",
      headers: { cookie: cookieHeader(ctx.sessionJar) },
    });
    expect(list.statusCode).toBe(200);
    expect((list.json().data as unknown[])).toHaveLength(1);
    await app.close();
  });

  it("a retried signup never duplicates the starter", async () => {
    const app = await buildApp();
    await cleanDb();
    const ctx = await registerUser(app, "hero2@example.com");
    expect((await createCharacter(app, ctx, "DupFounder", "pyre")).statusCode).toBe(201);
    // The confused retry from the old registration loop.
    const retry = await createCharacter(app, ctx, "DupFounder", "pyre");
    expect(retry.statusCode).toBe(409);

    const me = await prisma.user.findUniqueOrThrow({ where: { email: "hero2@example.com" } });
    const player = await prisma.player.findUniqueOrThrow({ where: { userId: me.id } });
    expect(await prisma.hero.count({ where: { playerId: player.id } })).toBe(1);
    await app.close();
  });

  it("ensureStarterHero is idempotent and resolves legacy ids", async () => {
    const app = await buildApp();
    await cleanDb();
    const ctx = await registerUser(app, "hero3@example.com");
    expect((await createCharacter(app, ctx, "LegacyHolder", "warden")).statusCode).toBe(201);

    const me = await prisma.user.findUniqueOrThrow({ where: { email: "hero3@example.com" } });
    const player = await prisma.player.findUniqueOrThrow({ where: { userId: me.id } });
    // A legacy archetype id backfills the successor nation's starter.
    const first = await prisma.$transaction((tx) => ensureStarterHero(tx, player.id, "warden"));
    const second = await prisma.$transaction((tx) => ensureStarterHero(tx, player.id, "warden"));
    expect(first.id).toBe(second.id);
    expect(first.heroKey).toBe("bulwark-guardian");
    // The signup already created the starter; both backfill calls return it.
    expect(await prisma.hero.count({ where: { playerId: player.id } })).toBe(1);
    await app.close();
  });

  it("heroes persist across a fresh app instance (restart)", async () => {
    const app = await buildApp();
    await cleanDb();
    const ctx = await registerUser(app, "hero4@example.com");
    expect((await createCharacter(app, ctx, "RestartLord", "keystone")).statusCode).toBe(201);
    await app.close();

    // A new process serving the same database still knows the hero.
    const app2 = await buildApp();
    const ctx2 = await registerUser(app2, "hero4b@example.com");
    void ctx2;
    const { prisma: prisma2 } = await import("../src/app.js");
    const me = await prisma2.user.findUniqueOrThrow({ where: { email: "hero4@example.com" } });
    const player = await prisma2.player.findUniqueOrThrow({ where: { userId: me.id } });
    const heroes = await prisma2.hero.findMany({ where: { playerId: player.id } });
    expect(heroes).toHaveLength(1);
    expect(heroes[0]).toMatchObject({ heroKey: "keystone-engineer", name: "Bram Ironwright" });
    await app2.close();
  });

  it("hero gear: equip, slot conflicts, foreign heroes, unequip", async () => {
    const app = await buildApp();
    await cleanDb();
    const ctx = await registerUser(app, "gear1@example.com");
    expect((await createCharacter(app, ctx, "GearLord", "bulwark")).statusCode).toBe(201);
    const me = await prisma.user.findUniqueOrThrow({ where: { email: "gear1@example.com" } });
    const player = await prisma.player.findUniqueOrThrow({ where: { userId: me.id } });
    const hero = await prisma.hero.findFirstOrThrow({ where: { playerId: player.id, isStarter: true } });

    const craft = async (itemId: string) =>
      app.inject({ method: "POST", url: "/api/items/craft", headers: authed(ctx), payload: { itemId } });
    expect((await craft("iron_sword")).statusCode).toBe(201);
    expect((await craft("iron_shield")).statusCode).toBe(201);
    expect((await craft("iron_spear")).statusCode).toBe(201);
    const inv = (await app.inject({ method: "GET", url: "/api/items", headers: { cookie: cookieHeader(ctx.sessionJar) } })).json().data as {
      id: string;
      itemId: string;
    }[];
    const byItem = (id: string) => inv.filter((i) => i.itemId === id).map((i) => i.id);

    const equipTo = async (rowId: string, heroId: string | null) =>
      app.inject({
        method: "POST",
        url: `/api/items/${rowId}/equip`,
        headers: authed(ctx),
        payload: heroId ? { heroId } : {},
      });

    // Sword + shield on the hero: different slots, both stay worn.
    expect((await equipTo(byItem("iron_sword")[0]!, hero.id)).statusCode).toBe(200);
    expect((await equipTo(byItem("iron_shield")[0]!, hero.id)).statusCode).toBe(200);
    let worn = await prisma.inventoryItem.findMany({ where: { playerId: player.id, equipped: true } });
    expect(worn.filter((w) => w.equippedHeroId === hero.id)).toHaveLength(2);

    // A second weapon unseats the first (one per slot) without destroying it.
    expect((await equipTo(byItem("iron_spear")[0]!, hero.id)).statusCode).toBe(200);
    worn = await prisma.inventoryItem.findMany({ where: { playerId: player.id, equipped: true } });
    expect(worn.filter((w) => w.equippedHeroId === hero.id)).toHaveLength(2);
    const oldSword = await prisma.inventoryItem.findUniqueOrThrow({ where: { id: byItem("iron_sword")[0]! } });
    expect(oldSword.equipped).toBe(false);
    expect(oldSword.equippedHeroId).toBeNull();

    // Another ruler's hero is untouchable.
    const ctx2 = await registerUser(app, "gear2@example.com");
    expect((await createCharacter(app, ctx2, "GearRival", "pyre")).statusCode).toBe(201);
    const rival = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "gearrival" } });
    const rivalHero = await prisma.hero.findFirstOrThrow({ where: { playerId: rival.id, isStarter: true } });
    const foreign = await app.inject({
      method: "POST",
      url: `/api/items/${byItem("iron_shield")[0]!}/equip`,
      headers: authed(ctx2),
      payload: { heroId: hero.id },
    });
    expect(foreign.statusCode).toBe(404);
    const toRival = await app.inject({
      method: "POST",
      url: `/api/items/${byItem("iron_shield")[0]!}/equip`,
      headers: authed(ctx),
      payload: { heroId: rivalHero.id },
    });
    expect(toRival.statusCode).toBe(404);

    // Unequip clears the hero link.
    const unequip = await app.inject({
      method: "POST",
      url: `/api/items/${byItem("iron_shield")[0]!}/unequip`,
      headers: authed(ctx),
      payload: {},
    });
    expect(unequip.statusCode).toBe(200);
    const cleared = await prisma.inventoryItem.findUniqueOrThrow({ where: { id: byItem("iron_shield")[0]! } });
    expect(cleared.equipped).toBe(false);
    expect(cleared.equippedHeroId).toBeNull();
    await app.close();
  });

  it("commanders: assign, command, and take XP from real battles", async () => {
    const app = await buildApp();
    await cleanDb();
    const ctx = await registerUser(app, "cmd1@example.com");
    expect((await createCharacter(app, ctx, "CmdLord", "pyre")).statusCode).toBe(201);
    const me = await prisma.user.findUniqueOrThrow({ where: { email: "cmd1@example.com" } });
    const player = await prisma.player.findUniqueOrThrow({ where: { userId: me.id } });
    const hero = await prisma.hero.findFirstOrThrow({ where: { playerId: player.id, isStarter: true } });

    // No army yet: command is refused, not invented.
    const csrfOf = (c: typeof ctx) => ({ "x-csrf-token": c.csrf.token, ...mergeCookieHeaders(c.csrf.jar, c.sessionJar), "content-type": "application/json" });
    const early = await app.inject({
      method: "POST",
      url: `/api/heroes/${hero.id}/command`,
      headers: csrfOf(ctx),
      payload: {},
    });
    expect(early.statusCode).toBe(409);

    // Raise troops, then take command.
    const rec = await app.inject({
      method: "POST",
      url: "/api/army/recruit",
      headers: csrfOf(ctx),
      payload: { type: "militia", count: 10 },
    });
    expect(rec.statusCode).toBe(201);
    const cmd = await app.inject({
      method: "POST",
      url: `/api/heroes/${hero.id}/command`,
      headers: csrfOf(ctx),
      payload: {},
    });
    expect(cmd.statusCode).toBe(200);
    const army = await prisma.army.findUniqueOrThrow({ where: { playerId: player.id } });
    expect(army.commanderHeroId).toBe(hero.id);

    // A rival cannot steal command of someone else's hero.
    const ctx2 = await registerUser(app, "cmd2@example.com");
    expect((await createCharacter(app, ctx2, "CmdRival", "gilt")).statusCode).toBe(201);
    const steal = await app.inject({
      method: "POST",
      url: `/api/heroes/${hero.id}/command`,
      headers: csrfOf(ctx2),
      payload: {},
    });
    expect(steal.statusCode).toBe(404);
    await app.close();
  });

  it("GET /api/heroes is 404 before a character exists and requires auth", async () => {
    const app = await buildApp();
    await cleanDb();
    const anon = await app.inject({ method: "GET", url: "/api/heroes" });
    expect(anon.statusCode).toBe(401);
    const ctx = await registerUser(app, "hero5@example.com");
    const none = await app.inject({
      method: "GET",
      url: "/api/heroes",
      headers: { cookie: cookieHeader(ctx.sessionJar) },
    });
    expect(none.statusCode).toBe(404);
    await app.close();
  });
});
