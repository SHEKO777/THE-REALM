// QA environment setup: wipes the TEST database (the_realm_test ONLY) and
// builds a fresh 128x128 world with landmarks, trade castles and boss lairs
// using the same deterministic generators as production seeding.
// NEVER run against any other database (name asserted twice).
import { PrismaClient } from "@prisma/client";
import { generateGrid } from "../apps/server/dist/game/world/layout.js";
import { generateLandmarks } from "../apps/server/dist/game/world/landmarks.js";
import { generateTradeCastles } from "../apps/server/dist/game/world/castles.js";
import { generateLairs } from "../apps/server/dist/game/world/lairs.js";

const TEST_DB = "the_realm_test";
const SIZE = 128;
const SEED = "the-realm-qa-world";

function dbName(url) {
  const m = url.match(/\/([^/?]+)(\?|$)/);
  return m ? m[1] : null;
}

const p = new PrismaClient();
async function main() {
  if (dbName(process.env.DATABASE_URL ?? "") !== TEST_DB) {
    throw new Error("REFUSED: not the QA database");
  }
  // Wipe gameplay (children before parents; FK cascades cover stragglers).
  for (const t of [
    "bossContribution", "playerAchievement", "questProgress", "trade", "marketListing",
    "inventoryItem", "caravan", "craftingJob", "recipeUnlock", "hero", "scoutMission",
    "exploredTile", "mercenaryContract", "armyUnit", "army", "territoryBuilding",
    "attack", "tradeCastle", "landmark", "worldBoss", "worldEvent", "tile",
    "world", "gameEventLog", "levelUpReward", "playerResource", "playerStats",
    "passwordResetToken", "session", "player", "user", "dataMigration", "allianceInvite",
    "allianceMember", "alliance", "chatMessage", "adminAuditLog",
  ]) {
    try {
      await p[t].deleteMany();
    } catch (e) {
      console.log("skip " + t + ": " + String(e).slice(0, 120));
    }
  }
  const world = await p.world.create({ data: { name: "main", size: SIZE, seed: SEED } });
  const grid = generateGrid(SEED, SIZE);
  for (let i = 0; i < grid.length; i += 1000) {
    await p.tile.createMany({ data: grid.slice(i, i + 1000).map((t) => ({ worldId: world.id, x: t.x, y: t.y, terrain: t.terrain })), skipDuplicates: true });
  }
  const lms = generateLandmarks(SEED, SIZE);
  await p.landmark.createMany({ data: lms.map((l) => ({ worldId: world.id, x: l.x, y: l.y, kind: l.kind, name: l.name, radius: l.radius })), skipDuplicates: true });
  const castles = generateTradeCastles(SEED, SIZE);
  await p.tradeCastle.createMany({ data: castles.map((c) => ({ worldId: world.id, x: c.x, y: c.y, name: c.name })), skipDuplicates: true });
  const lairs = generateLairs(SEED, SIZE);
  for (const l of lairs) {
    const event = await p.worldEvent.create({ data: { kind: l.kind === "BLACKSMITH" ? "blacksmith" : "boss-lair", name: l.name, startsAt: new Date(), endsAt: new Date(Date.now() + 365 * 24 * 3600000), payload: { lairKey: l.key } } });
    await p.worldBoss.create({ data: { eventId: event.id, name: l.name, hp: l.maxHp, maxHp: l.maxHp, status: "ACTIVE", kind: l.kind, worldId: world.id, x: l.x, y: l.y, powerMult: l.powerMult, recipeId: l.recipeId } });
  }
  const census = {};
  for (const r of await p.tile.groupBy({ by: ["terrain"], where: { worldId: world.id }, _count: { _all: true } })) {
    census[r.terrain] = r._count._all;
  }
  console.log(JSON.stringify({
    world: SIZE + "x" + SIZE, tiles: await p.tile.count({ where: { worldId: world.id } }),
    landmarks: lms.length, castles: castles.length, lairs: lairs.length, census,
  }));
  await p.$disconnect();
}
main().catch(async (e) => { console.error("QA SETUP FAILED", e); await p.$disconnect(); process.exit(1); });
