import { beforeEach, describe, expect, it } from "vitest";
import { hash } from "@node-rs/argon2";
import { buildApp, prisma } from "../src/app.js";
import { cleanDb, cookieHeader, getCsrf, parseSetCookies } from "./helpers.js";

async function loginAs(app: Awaited<ReturnType<typeof buildApp>>, email: string, password: string) {
  const csrf = await getCsrf(app);
  const h = { ...csrf.headers, "content-type": "application/json" };
  const login = await app.inject({ method: "POST", url: "/api/auth/login", headers: h, payload: { email, password } });
  return { cookie: cookieHeader(parseSetCookies(login)) };
}

// Fast fixtures bypassing HTTP (argon once, reused hash).
let tileCounter = 0;
async function makePlayer(displayName: string, classId: string, level: number, power: number, tiles: number) {
  const passwordHash = await hash("password123");
  const email = `${displayName.toLowerCase()}@rank.test`;
  const user = await prisma.user.create({ data: { email, passwordHash } });
  const player = await prisma.player.create({
    data: { userId: user.id, displayName, displayNameLower: displayName.toLowerCase(), classId, level, xp: 0 },
  });
  await prisma.playerStats.create({ data: { playerId: player.id, attack: 10, defense: 10, vitality: 10, power } });
  await prisma.playerResource.createMany({
    data: (["gold", "wood", "stone", "food", "gems"] as const).map((type) => ({
      playerId: player.id, type, amount: 100, lastCollectedAt: new Date(),
    })),
  });
  const world = await prisma.world.upsert({
    where: { name: "main" },
    update: {},
    create: { name: "main", size: 8, seed: "rank-seed" },
  });
  for (let i = 0; i < tiles; i++) {
    const n = tileCounter++;
    await prisma.tile.create({ data: { worldId: world.id, x: n % 8, y: Math.floor(n / 8) % 8, terrain: "plains", ownerPlayerId: player.id } });
  }
  return { email, player };
}

describe("rankings", () => {
  beforeEach(async () => {
    await cleanDb();
    tileCounter = 0;
  });

  it("orders by power with level then age tie-breaks, paginates, hides emails", async () => {
    await makePlayer("RankAlpha", "knight", 3, 60, 2);
    await makePlayer("RankBeta", "knight", 3, 60, 5);
    await makePlayer("RankGamma", "mage", 1, 20, 1);
    const app = await buildApp();
    const auth = await loginAs(app, "rankalpha@rank.test", "password123");

    const res = await app.inject({ method: "GET", url: "/api/rankings?by=power&page=1", headers: auth });
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    // Alpha and Beta tie on power+level: earlier created (Alpha) first.
    expect(data.entries.map((e: { displayName: string }) => e.displayName)).toEqual(["RankAlpha", "RankBeta", "RankGamma"]);
    expect(data.entries[0]).toMatchObject({ rank: 1, level: 3, power: 60, territories: 2 });
    expect(JSON.stringify(data)).not.toContain("rankalpha@rank.test");
    expect(JSON.stringify(data)).not.toContain("email");

    const byTiles = await app.inject({ method: "GET", url: "/api/rankings?by=territories", headers: auth });
    expect(byTiles.json().data.entries.map((e: { displayName: string }) => e.displayName)[0]).toBe("RankBeta");

    const byLevel = await app.inject({ method: "GET", url: "/api/rankings?by=level", headers: auth });
    expect(byLevel.json().data.entries.map((e: { displayName: string }) => e.displayName)[2]).toBe("RankGamma");

    expect((await app.inject({ method: "GET", url: "/api/rankings?by=elo", headers: auth })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: "/api/rankings" })).statusCode).toBe(401);
    await app.close();
  });
});
