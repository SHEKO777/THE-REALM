// QA player seeding through the REAL service functions (same code the routes
// call; HTTP signup flow itself is covered by register tests + prior live runs
// and is currently rate-limited for bulk creation).
import { PrismaClient } from "@prisma/client";
import { register } from "../apps/server/dist/modules/auth/service.js";
import { createPlayer } from "../apps/server/dist/modules/players/service.js";

const NATIONS = ["pyre", "mistral", "bulwark", "gilt", "keystone"];
const NAMES = ["QaPyre", "QaMistral", "QaBulwark", "QaGilt", "QaKeystone"];

const p = new PrismaClient();
async function main() {
  const out = [];
  for (let i = 0; i < 5; i++) {
    const email = `qa${i}@example.com`;
    const { user, sessionToken } = await register(email, "password123", { ip: "127.0.0.1", userAgent: "qa-sim" });
    const created = await createPlayer(user.id, NAMES[i], NATIONS[i]);
    const player = await p.player.findUniqueOrThrow({ where: { userId: user.id } });
    const capital = await p.tile.findFirst({ where: { ownerPlayerId: player.id, isCapital: true } });
    const hero = await p.hero.findFirstOrThrow({ where: { playerId: player.id, isStarter: true } });
    // War chest for the simulation (recorded setup, not measured economy).
    await p.playerResource.updateMany({ where: { playerId: player.id }, data: { amount: 50000 } });
    out.push({ email, name: NAMES[i], nation: NATIONS[i], sessionToken, capital: capital && { x: capital.x, y: capital.y }, hero: hero.name });
    console.log(`seeded ${NAMES[i]} (${NATIONS[i]}) capital=(${capital.x},${capital.y}) hero=${hero.name}`);
  }
  const fs = await import("fs");
  fs.writeFileSync(new URL("./sessions.json", import.meta.url), JSON.stringify(out, null, 1));
  console.log("QA_SEED5_OK");
  await p.$disconnect();
}
main().catch(async (e) => { console.error("QA_SEED5_FAILED", e); await p.$disconnect(); process.exit(1); });
