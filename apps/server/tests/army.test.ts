import { beforeEach, describe, expect, it } from "vitest";
import { buildApp, prisma } from "../src/app.js";
import { cleanDb, cookieHeader, getCsrf, mergeCookieHeaders, parseSetCookies } from "./helpers.js";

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

const view = async (app: Awaited<ReturnType<typeof buildApp>>, ctx: Ctx) =>
  (await app.inject({ method: "GET", url: "/api/army", headers: { cookie: cookieHeader(ctx.sessionJar) } })).json().data;

const recruit = (app: Awaited<ReturnType<typeof buildApp>>, ctx: Ctx, type: string, count: number) =>
  app.inject({ method: "POST", url: "/api/army/recruit", headers: authHeaders(ctx), payload: { type, count } });

async function fund(playerDisplayName: string, amount = 100000) {
  const p = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: playerDisplayName.toLowerCase() } });
  await prisma.playerResource.updateMany({ where: { playerId: p.id }, data: { amount } });
}

describe("army", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("shows an empty roster with capacity, then recruits and deducts cost", async () => {
    const app = await buildApp();
    const ctx = await setupPlayer(app, "a1@example.com", "WarlordOne");
    const player = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "warlordone" } });

    const empty = await view(app, ctx);
    expect(empty).toMatchObject({ capacity: 30, used: 0, status: "OK" });
    expect(empty.archetype.name).toBe("Warden");
    // The roster is fully described by the server: nothing is hard-coded client-side.
    expect(empty.roster.map((r: { type: string }) => r.type)).toEqual([
      "militia", "scout", "swordsman", "spearman", "archer", "crossbowman", "knight", "siege",
    ]);
    // Units with equipment are advertised as not-yet-recruitable.
    expect(empty.roster.find((r: { type: string }) => r.type === "swordsman").canRecruit).toBe(false);
    expect(empty.roster.find((r: { type: string }) => r.type === "militia").canRecruit).toBe(true);

    const goldBefore = Number((await prisma.playerResource.findFirstOrThrow({ where: { playerId: player.id, type: "gold" } })).amount);
    const r = await recruit(app, ctx, "militia", 10);
    expect(r.statusCode).toBe(201);
    const goldAfter = Number((await prisma.playerResource.findFirstOrThrow({ where: { playerId: player.id, type: "gold" } })).amount);
    expect(goldBefore - goldAfter).toBe(100); // 10 x 10 gold

    const v = await view(app, ctx);
    // Warden upkeep discount: 10 militia x 0.5 food/h x 0.85 = 4.25.
    expect(v).toMatchObject({ used: 10, attack: 20, upkeepFoodPerHour: 4.25, upkeepGoldPerHour: 0 });

    // Over capacity: militia x25 -> 35 > 30.
    const over = await recruit(app, ctx, "militia", 25);
    expect(over.statusCode).toBe(409);
    expect(over.json().error.code).toBe("CAPACITY");

    const bad = await recruit(app, ctx, "dragon", 1);
    expect(bad.statusCode).toBe(400);
    await app.close();
  });

  it("gates recruitment behind crafted equipment, and consumes it", async () => {
    const app = await buildApp();
    const ctx = await setupPlayer(app, "a4@example.com", "ForgeLord");
    const player = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "forgelord" } });
    await fund("ForgeLord");

    // No swords: the gate holds.
    const blocked = await recruit(app, ctx, "swordsman", 3);
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error.code).toBe("INSUFFICIENT_EQUIPMENT");
    expect(await prisma.armyUnit.count({ where: { type: "swordsman" } })).toBe(0);
    expect(await prisma.inventoryItem.count({ where: { playerId: player.id } })).toBe(0);

    // Craft one sword; 1 sword covers 3 swordsmen.
    const crafted = await app.inject({
      method: "POST", url: "/api/items/craft", headers: authHeaders(ctx), payload: { itemId: "iron_sword" },
    });
    expect(crafted.statusCode).toBe(201);
    expect((await view(app, ctx)).roster.find((r: { type: string }) => r.type === "swordsman").canRecruit).toBe(true);

    const ok = await recruit(app, ctx, "swordsman", 3);
    expect(ok.statusCode).toBe(201);
    // The sword is a real resource sink: it is gone afterwards.
    expect(await prisma.inventoryItem.count({ where: { playerId: player.id, itemId: "iron_sword" } })).toBe(0);
    // ...and the unit exists.
    const after = await view(app, ctx);
    expect(after.units.find((u: { type: string }) => u.type === "swordsman").count).toBe(3);
    // Recruitment is back to blocked until another sword is crafted.
    expect(after.roster.find((r: { type: string }) => r.type === "swordsman").canRecruit).toBe(false);

    // Equipped gear never counts: craft, equip, then recruit must still fail.
    const second = await app.inject({
      method: "POST", url: "/api/items/craft", headers: authHeaders(ctx), payload: { itemId: "iron_sword" },
    });
    const swordId = second.json().data.id as string;
    const equipped = await app.inject({
      method: "POST", url: `/api/items/${swordId}/equip`, headers: { "x-csrf-token": ctx.csrf.token, ...mergeCookieHeaders(ctx.csrf.jar, ctx.sessionJar) },
    });
    expect(equipped.statusCode).toBe(200);
    const stillBlocked = await recruit(app, ctx, "swordsman", 3);
    expect(stillBlocked.json().error.code).toBe("INSUFFICIENT_EQUIPMENT");
    await app.close();
  });

  it("settles food upkeep from timestamps and starves without food", async () => {
    const app = await buildApp();
    const ctx = await setupPlayer(app, "a2@example.com", "HungryLord");
    await recruit(app, ctx, "militia", 10);

    const player = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "hungrylord" } });
    const army = await prisma.army.findUniqueOrThrow({ where: { playerId: player.id } });
    const food = await prisma.playerResource.findFirstOrThrow({ where: { playerId: player.id, type: "food" } });
    await prisma.playerResource.update({ where: { id: food.id }, data: { amount: 1000 } });
    // 10 militia * 0.5/hr * 10h = 50 base, x0.85 warden upkeep = 42.5.
    await prisma.army.update({ where: { id: army.id }, data: { lastUpkeepAt: new Date(Date.now() - 10 * 3_600_000) } });

    const v = await view(app, ctx);
    expect(v.status).toBe("OK");
    // Precision 3, not 4: the upkeep clock reads wall time, so the HTTP round
    // trip between seeding lastUpkeepAt and reading it back legitimately costs
    // a few dozen milliseconds under parallel load. 5e-4 still pins the math
    // (42.5 ± 0.0005) without coupling the test to machine speed.
    expect(Number((await prisma.playerResource.findUniqueOrThrow({ where: { id: food.id } })).amount)).toBeCloseTo(957.5, 3);

    // No food: starvation begins, power multiplier drops.
    await prisma.playerResource.update({ where: { id: food.id }, data: { amount: 0 } });
    await prisma.army.update({ where: { id: army.id }, data: { lastUpkeepAt: new Date(Date.now() - 3_600_000) } });
    const starving = await view(app, ctx);
    expect(starving.status).toBe("WARNING");
    expect(starving.powerMult).toBe(0.75);
    await app.close();
  });

  it("deserts weakest units after the grace period and recovers on feeding", async () => {
    const app = await buildApp();
    const ctx = await setupPlayer(app, "a3@example.com", "DesertLord");
    // militia (atk 2 / def 3) and scout (atk 2 / def 1) need no equipment, so
    // both can be mustered straight away. The scout is the weaker of the two.
    await recruit(app, ctx, "militia", 5);
    expect((await recruit(app, ctx, "scout", 2)).statusCode).toBe(201);

    const player = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "desertlord" } });
    const army = await prisma.army.findUniqueOrThrow({ where: { playerId: player.id } });
    const food = await prisma.playerResource.findFirstOrThrow({ where: { playerId: player.id, type: "food" } });
    await prisma.playerResource.update({ where: { id: food.id }, data: { amount: 0 } });
    const longAgo = Date.now() - 30 * 3_600_000; // 30h starving: 6h past the 24h grace
    await prisma.army.update({
      where: { id: army.id },
      data: { lastUpkeepAt: new Date(longAgo), starvingSince: new Date(longAgo), lastDesertionAt: null },
    });

    const v = await view(app, ctx);
    expect(v.status).toBe("STARVING");
    expect(v.powerMult).toBe(0.5);
    // 6h beyond grace / 6h per deserter = exactly 1 weakest unit gone.
    const units = Object.fromEntries(v.units.map((u: { type: string; count: number }) => [u.type, u.count]));
    expect(units.scout).toBe(1);
    expect(units.militia).toBe(5);
    expect(await prisma.gameEventLog.count({ where: { eventType: "army.deserted" } })).toBe(1);

    // Feeding clears starvation.
    await prisma.playerResource.update({ where: { id: food.id }, data: { amount: 500 } });
    expect((await view(app, ctx)).status).toBe("OK");
    await app.close();
  });
});
