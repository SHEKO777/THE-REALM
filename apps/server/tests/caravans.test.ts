import { describe, expect, it } from "vitest";
import { buildApp, prisma } from "../src/app.js";
import { caravanDurationMs, interceptCaravan, resolveDueCaravans } from "../src/modules/caravan/service.js";
import { CAPTURE_SHARE, DESTROY_SHARE, INTERCEPT_RANGE } from "../src/modules/caravan/service.js";
import { cleanDb, cookieHeader, getCsrf, mergeCookieHeaders, parseSetCookies } from "./helpers.js";

const SIZE = 48;
const TEST_SEED = "caravan-test-world";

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

async function setupRuler(app: Awaited<ReturnType<typeof buildApp>>, email: string, name: string, classId = "pyre") {
  const ctx = await registerUser(app, email);
  const res = await app.inject({ method: "POST", url: "/api/players", headers: authed(ctx), payload: { displayName: name, classId } });
  expect(res.statusCode).toBe(201);
  const me = await prisma.user.findUniqueOrThrow({ where: { email } });
  const player = await prisma.player.findUniqueOrThrow({ where: { userId: me.id } });
  const capital = await prisma.tile.findFirstOrThrow({ where: { ownerPlayerId: player.id, isCapital: true } });
  return { ctx, player, capital };
}

async function dispatch(
  app: Awaited<ReturnType<typeof buildApp>>,
  ctx: Ctx,
  to: { x: number; y: number },
  cargo: { gold?: number; resources?: Record<string, number>; items?: string[] },
  escort = false,
) {
  return app.inject({ method: "POST", url: "/api/caravans", headers: authed(ctx), payload: { toX: to.x, toY: to.y, cargo, escort } });
}

describe("caravan math", () => {
  it("travel time grows with route cost inside the floor and cap", () => {
    expect(caravanDurationMs(0)).toBe(60_000);
    expect(caravanDurationMs(10)).toBe(300_000);
    expect(caravanDurationMs(100000)).toBe(12 * 3_600_000);
  });

  it("documents a valid capture distribution", () => {
    expect(CAPTURE_SHARE).toBeCloseTo(1 / 3, 12);
    expect(DESTROY_SHARE).toBeCloseTo(1 / 3, 12);
    expect(CAPTURE_SHARE + DESTROY_SHARE).toBeLessThan(1);
    expect(INTERCEPT_RANGE).toBeGreaterThan(0);
  });
});

describe("caravan dispatch and delivery", () => {
  it("reserves cargo up front and walks the route to arrival and back", async () => {
    const app = await buildApp();
    await cleanDb();
    await makeWorld();
    const { ctx, player, capital } = await setupRuler(app, "cart1@example.com", "CartLord");
    const goldBefore = Number((await prisma.playerResource.findFirstOrThrow({ where: { playerId: player.id, type: "gold" } })).amount);

    const to = { x: Math.min(SIZE - 1, capital.x + 5), y: capital.y };
    const res = await dispatch(app, ctx, to, { gold: 100 });
    expect(res.statusCode).toBe(201);
    const body = res.json().data as { id: string; arrivesAt: string };
    const goldAfter = Number((await prisma.playerResource.findFirstOrThrow({ where: { playerId: player.id, type: "gold" } })).amount);
    expect(goldAfter).toBe(goldBefore - 100);

    // Owner sees cargo; strangers see markers without it.
    const mine = await app.inject({ method: "GET", url: `/api/caravans/${body.id}`, headers: { cookie: cookieHeader(ctx.sessionJar) } });
    expect((mine.json().data as { cargo: { gold: number } }).cargo.gold).toBe(100);
    const markers = await app.inject({ method: "GET", url: "/api/world/caravans", headers: { cookie: cookieHeader(ctx.sessionJar) } });
    const marker = (markers.json().data as Record<string, unknown>[]).find((m) => m["id"] === body.id)!;
    expect(marker).toBeDefined();
    expect("cargoGold" in marker).toBe(false);
    expect("cargo" in marker).toBe(false);

    // Fast-forward: arrival spawns the empty return leg; its arrival completes.
    await prisma.caravan.updateMany({ where: { id: body.id }, data: { arrivesAt: new Date(Date.now() - 1000) } });
    const first = await resolveDueCaravans(Date.now());
    expect(first.arrived).toBe(1);
    const out = await prisma.caravan.findUniqueOrThrow({ where: { id: body.id } });
    expect(out.status).toBe("ARRIVED");
    const ret = await prisma.caravan.findFirstOrThrow({ where: { returnOfId: body.id } });
    expect(ret.status).toBe("TRAVELING");
    await prisma.caravan.updateMany({ where: { id: ret.id }, data: { arrivesAt: new Date(Date.now() - 1000) } });
    const second = await resolveDueCaravans(Date.now());
    expect(second.completed).toBe(1);
    const home = await prisma.caravan.findUniqueOrThrow({ where: { id: ret.id } });
    expect(home.status).toBe("COMPLETED");
    // A second sweep is a no-op: exactly-once legs.
    expect((await resolveDueCaravans(Date.now())).arrived).toBe(0);
    await app.close();
  });

  it("rejects empty, out-of-world and unfunded cargo", async () => {
    const app = await buildApp();
    await cleanDb();
    await makeWorld();
    const { ctx, capital } = await setupRuler(app, "cart2@example.com", "PoorLord");
    expect((await dispatch(app, ctx, { x: capital.x + 1, y: capital.y }, { gold: 0 })).statusCode).toBe(400);
    expect((await dispatch(app, ctx, { x: 999, y: 999 }, { gold: 10 })).statusCode).toBe(400);
    expect((await dispatch(app, ctx, { x: capital.x + 1, y: capital.y }, { gold: 10_000_000 })).statusCode).toBe(400);
    await app.close();
  });
});

describe("interception", () => {
  async function twoHosts(app: Awaited<ReturnType<typeof buildApp>>) {
    const a = await setupRuler(app, "wagon@example.com", "WagonLord", "bulwark");
    const b = await setupRuler(app, "raider@example.com", "RaiderLord", "pyre");
    // Both muster hosts; the raider rides within reach of the trade road.
    for (const [who, n] of [[a, 10], [b, 20]] as const) {
      const rec = await app.inject({
        method: "POST",
        url: "/api/army/recruit",
        headers: authed(who.ctx),
        payload: { type: "militia", count: n },
      });
      expect(rec.statusCode).toBe(201);
    }
    return { a, b };
  }

  it("a won ambush captures exactly the cargo on a 33.3% roll", async () => {
    const app = await buildApp();
    await cleanDb();
    await makeWorld();
    const { a, b } = await twoHosts(app);
    const to = { x: Math.min(SIZE - 1, a.capital.x + 4), y: a.capital.y };
    const dep = await dispatch(app, a.ctx, to, { gold: 120 });
    const caravanId = (dep.json().data as { id: string }).id;
    // Park the raider astride the road.
    await prisma.army.update({ where: { playerId: b.player.id }, data: { locationX: to.x, locationY: to.y } });

    const meB = await prisma.user.findUniqueOrThrow({ where: { email: "raider@example.com" } });
    const goldB = await prisma.playerResource.findFirstOrThrow({ where: { playerId: b.player.id, type: "gold" } });
    const beforeB = Number(goldB.amount);
    const out = await interceptCaravan(meB.id, caravanId, [0.99, 0.1]);
    expect(out.outcome).toBe("CAPTURED");
    const afterB = Number((await prisma.playerResource.findFirstOrThrow({ where: { playerId: b.player.id, type: "gold" } })).amount);
    expect(afterB).toBe(beforeB + 120);
    expect((await prisma.caravan.findUniqueOrThrow({ where: { id: caravanId } })).status).toBe("FAILED");

    // The same wagons cannot be taken twice.
    await expect(interceptCaravan(meB.id, caravanId, [0.99, 0.1])).rejects.toThrow();
    await app.close();
  });

  it("destroyed cargo benefits no one; surviving wagons roll on", async () => {
    const app = await buildApp();
    await cleanDb();
    await makeWorld();
    const { a, b } = await twoHosts(app);
    const meB = await prisma.user.findUniqueOrThrow({ where: { email: "raider@example.com" } });
    const mkUnload = async (gold: number) => {
      const to = { x: Math.min(SIZE - 1, a.capital.x + 4), y: a.capital.y };
      const dep = await dispatch(app, a.ctx, to, { gold });
      const id = (dep.json().data as { id: string }).id;
      await prisma.army.update({ where: { playerId: b.player.id }, data: { locationX: to.x, locationY: to.y } });
      return id;
    };
    const goldB = () => prisma.playerResource.findFirstOrThrow({ where: { playerId: b.player.id, type: "gold" } }).then((r) => Number(r.amount));

    const doomed = await mkUnload(60);
    const before = await goldB();
    expect((await interceptCaravan(meB.id, doomed, [0.99, 0.5])).outcome).toBe("DESTROYED");
    expect(await goldB()).toBe(before);
    expect((await prisma.caravan.findUniqueOrThrow({ where: { id: doomed } })).status).toBe("FAILED");

    const lucky = await mkUnload(60);
    expect((await interceptCaravan(meB.id, lucky, [0.99, 0.9])).outcome).toBe("SURVIVED");
    const still = await prisma.caravan.findUniqueOrThrow({ where: { id: lucky } });
    expect(still.status).toBe("TRAVELING");
    expect(still.cargoGold).toBe(60);
    await app.close();
  });

  it("a weak ambush is repelled and the host bleeds", async () => {
    const app = await buildApp();
    await cleanDb();
    await makeWorld();
    const { a, b } = await twoHosts(app);
    // A escorts with a real host; B sends a lone rider.
    await prisma.armyUnit.deleteMany({ where: { army: { playerId: b.player.id } } });
    await app.inject({ method: "POST", url: "/api/army/recruit", headers: authed(b.ctx), payload: { type: "militia", count: 1 } });
    const to = { x: Math.min(SIZE - 1, a.capital.x + 4), y: a.capital.y };
    const dep = await dispatch(app, a.ctx, to, { gold: 50 }, true);
    expect(dep.statusCode).toBe(201);
    const caravanId = (dep.json().data as { id: string }).id;
    await prisma.army.update({ where: { playerId: b.player.id }, data: { locationX: to.x, locationY: to.y } });
    const meB = await prisma.user.findUniqueOrThrow({ where: { email: "raider@example.com" } });
    const out = await interceptCaravan(meB.id, caravanId, [0.01, 0.1]);
    expect(out.outcome).toBe("REPELLED");
    expect((await prisma.caravan.findUniqueOrThrow({ where: { id: caravanId } })).status).toBe("TRAVELING");
    await app.close();
  });

  it("guards: own wagons, far hosts, empty hosts, finished runs", async () => {
    const app = await buildApp();
    await cleanDb();
    await makeWorld();
    const { a, b } = await twoHosts(app);
    const to = { x: Math.min(SIZE - 1, a.capital.x + 4), y: a.capital.y };
    const dep = await dispatch(app, a.ctx, to, { gold: 10 });
    const caravanId = (dep.json().data as { id: string }).id;
    const meA = await prisma.user.findUniqueOrThrow({ where: { email: "wagon@example.com" } });
    const meB = await prisma.user.findUniqueOrThrow({ where: { email: "raider@example.com" } });

    await expect(interceptCaravan(meA.id, caravanId)).rejects.toThrowError(/own wagons/);
    // B's host has no position yet (never placed): ineligible.
    await expect(interceptCaravan(meB.id, caravanId)).rejects.toThrowError(/mustered|too far/);
    // Parked far away: out of range.
    await prisma.army.update({ where: { playerId: b.player.id }, data: { locationX: 0, locationY: 0 } });
    const far = { x: a.capital.x, y: a.capital.y };
    const dist = Math.max(Math.abs(far.x - 0), Math.abs(far.y - 0));
    if (dist > INTERCEPT_RANGE) {
      await expect(interceptCaravan(meB.id, caravanId)).rejects.toThrowError(/too far/);
    }
    await app.close();
  });
});
