// Phase 28.1 browser QA (isolated test database only).
// Read-only probe: confirms the test DB has the region world and lists the
// existing fixture players so the setup script can choose a safe account.
import { PrismaClient } from "@prisma/client";

const TEST_DB = "the_realm_test";
const dbName = (process.env.DATABASE_URL ?? "").match(/\/([^/?]+)(\?|$)/)?.[1] ?? null;
if (dbName !== TEST_DB) throw new Error(`REFUSED: ${dbName} is not ${TEST_DB}`);

const p = new PrismaClient();
try {
  const world = await p.world.findUnique({ where: { name: "main-b" }, select: { id: true, kind: true, seed: true } });
  console.log(JSON.stringify({
    db: dbName,
    world,
    players: await p.player.count({ where: world ? { worldId: world.id } : {} }),
    users: await p.user.count(),
    tiles: world ? await p.tile.count({ where: { worldId: world.id } }) : 0,
    edges: world ? await p.tileEdge.count({ where: { worldId: world.id } }) : 0,
  }, null, 2));
} finally {
  await p.$disconnect();
}
