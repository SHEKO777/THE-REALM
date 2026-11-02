import { describe, expect, it } from "vitest";
import { buildApp, prisma } from "../src/app.js";
import { collectCraftingJob, resolveDueCrafting } from "../src/modules/crafting/service.js";
import { resolveDueCaravans } from "../src/modules/caravan/service.js";
import { cleanDb, getCsrf, mergeCookieHeaders, parseSetCookies } from "./helpers.js";

const SIZE = 48;
const TEST_SEED = "craft-test-world";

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

async function seedSmith(worldId: string, recipeId = "runeblade") {
  const event = await prisma.worldEvent.create({
    data: { kind: "blacksmith", name: "Test Smith", startsAt: new Date(), endsAt: new Date(Date.now() + 99999999), payload: {} },
  });
  return prisma.worldBoss.create({
    data: { eventId: event.id, name: "Test Smith", hp: 100, maxHp: 100, status: "ACTIVE", kind: "BLACKSMITH", worldId, x: 20, y: 20, powerMult: 1, recipeId },
  });
}

async function fund(playerId: string, gold = 5000, stone = 2000, wood = 1000) {
  await prisma.playerResource.updateMany({ where: { playerId, type: "gold" }, data: { amount: gold } });
  await prisma.playerResource.updateMany({ where: { playerId, type: "stone" }, data: { amount: stone } });
  await prisma.playerResource.updateMany({ where: { playerId, type: "wood" }, data: { amount: wood } });
}

describe("crafting jobs (Phase 22)", () => {
  it("starts only with unlock, smith, and purse — then delivers, works, and pays once", async () => {
    const app = await buildApp();
    await cleanDb();
    const world = await makeWorld();
    const ctx = await registerUser(app, "craft1@example.com");
    expect(
      (await app.inject({ method: "POST", url: "/api/players", headers: authed(ctx), payload: { displayName: "CraftLord", classId: "gilt" } })).statusCode,
    ).toBe(201);
    const me = await prisma.user.findUniqueOrThrow({ where: { email: "craft1@example.com" } });
    const player = await prisma.player.findUniqueOrThrow({ where: { userId: me.id } });
    const smith = await seedSmith(world.id);
    await fund(player.id);

    // No unlock, no job.
    const locked = await app.inject({
      method: "POST",
      url: "/api/craft/jobs",
      headers: authed(ctx),
      payload: { recipeId: "runeblade", blacksmithId: smith.id },
    });
    expect(locked.statusCode).toBe(409);
    await prisma.recipeUnlock.create({ data: { playerId: player.id, recipeId: "runeblade", source: smith.id } });

    // Wrong smith and unknown recipe rejected.
    const wrong = await app.inject({
      method: "POST",
      url: "/api/craft/jobs",
      headers: authed(ctx),
      payload: { recipeId: "dragonscale_armor", blacksmithId: smith.id },
    });
    expect(wrong.statusCode).toBe(400);
    const unknown = await app.inject({
      method: "POST",
      url: "/api/craft/jobs",
      headers: authed(ctx),
      payload: { recipeId: "nope", blacksmithId: smith.id },
    });
    expect(unknown.statusCode).toBe(400);

    const goldBefore = Number((await prisma.playerResource.findFirstOrThrow({ where: { playerId: player.id, type: "gold" } })).amount);
    const started = await app.inject({
      method: "POST",
      url: "/api/craft/jobs",
      headers: authed(ctx),
      payload: { recipeId: "runeblade", blacksmithId: smith.id },
    });
    expect(started.statusCode).toBe(201);
    const { jobId, caravanId } = started.json().data as { jobId: string; caravanId: string };
    // Materials left home with the wagons.
    const goldAfterDispatch = Number((await prisma.playerResource.findFirstOrThrow({ where: { playerId: player.id, type: "gold" } })).amount);
    expect(goldAfterDispatch).toBe(goldBefore - 900);
    expect((await prisma.craftingJob.findUniqueOrThrow({ where: { id: jobId } })).status).toBe("AWAITING_DELIVERY");

    // Collecting early is refused.
    const early = await app.inject({ method: "POST", url: `/api/craft/jobs/${jobId}/collect`, headers: authed(ctx), payload: {} });
    expect(early.statusCode).toBe(409);

    // Wagons land, the smith starts; the piece finishes on duration.
    await prisma.caravan.updateMany({ where: { id: caravanId }, data: { arrivesAt: new Date(Date.now() - 1000) } });
    expect((await resolveDueCaravans(Date.now())).arrived).toBe(1);
    expect((await resolveDueCrafting(Date.now())).started).toBe(1);
    expect((await prisma.craftingJob.findUniqueOrThrow({ where: { id: jobId } })).status).toBe("IN_PROGRESS");
    await prisma.craftingJob.updateMany({ where: { id: jobId }, data: { completesAt: new Date(Date.now() - 1000) } });

    const collected = await app.inject({ method: "POST", url: `/api/craft/jobs/${jobId}/collect`, headers: authed(ctx), payload: {} });
    expect(collected.statusCode).toBe(200);
    expect((collected.json().data as { itemId: string }).itemId).toBe("runeblade");
    expect(await prisma.inventoryItem.count({ where: { playerId: player.id, itemId: "runeblade" } })).toBe(1);
    // Retried collection pays nothing twice.
    expect((await app.inject({ method: "POST", url: `/api/craft/jobs/${jobId}/collect`, headers: authed(ctx), payload: {} })).statusCode).toBe(409);
    expect(await prisma.inventoryItem.count({ where: { playerId: player.id, itemId: "runeblade" } })).toBe(1);
    await app.close();
  });

  it("a lost delivery fails the job instead of conjuring the item", async () => {
    const app = await buildApp();
    await cleanDb();
    const world = await makeWorld();
    const ctx = await registerUser(app, "craft2@example.com");
    await app.inject({ method: "POST", url: "/api/players", headers: authed(ctx), payload: { displayName: "UnluckyLord", classId: "gilt" } });
    const me = await prisma.user.findUniqueOrThrow({ where: { email: "craft2@example.com" } });
    const player = await prisma.player.findUniqueOrThrow({ where: { userId: me.id } });
    const smith = await seedSmith(world.id);
    await fund(player.id);
    await prisma.recipeUnlock.create({ data: { playerId: player.id, recipeId: "runeblade", source: smith.id } });

    const started = await app.inject({
      method: "POST",
      url: "/api/craft/jobs",
      headers: authed(ctx),
      payload: { recipeId: "runeblade", blacksmithId: smith.id },
    });
    const { jobId, caravanId } = started.json().data as { jobId: string; caravanId: string };
    // Brigands burn the wagons on the road.
    await prisma.caravan.updateMany({ where: { id: caravanId }, data: { status: "FAILED", resolvedAt: new Date() } });
    expect((await resolveDueCrafting(Date.now())).failed).toBe(1);
    expect((await prisma.craftingJob.findUniqueOrThrow({ where: { id: jobId } })).status).toBe("FAILED");
    // Nothing to collect, ever.
    await expect(collectCraftingJob(me.id, jobId)).rejects.toThrow();
    await app.close();
  });
});
