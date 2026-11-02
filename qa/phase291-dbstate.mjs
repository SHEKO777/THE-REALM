// QA-only authoritative state dump for the isolated the_realm_test database.
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const playerId = process.env.QA_PLAYER_ID ?? "90c35ec0-552b-4a90-a2ad-52e7a3425624";
try {
  const player = await prisma.player.findUnique({
    where: { id: playerId },
    include: { user: { select: { email: true } }, army: { include: { units: true } } },
  });
  const world = player ? await prisma.world.findUnique({ where: { id: player.worldId } }) : null;
  const scout = await prisma.regionScout.findUnique({ where: { playerId } }).catch(() => null);
  const missions = await prisma.regionScoutMission.findMany({
    where: { playerId },
    orderBy: { createdAt: "desc" },
    take: 10,
  }).catch(() => []);
  const attacks = await prisma.attack.findMany({
    where: { playerId },
    orderBy: { createdAt: "desc" },
    take: 10,
  }).catch(() => []);
  const tiles = await prisma.tile.findMany({
    where: { worldId: player?.worldId, ownerPlayerId: playerId },
    select: { regionKey: true, isCapital: true, x: true, y: true },
  });
  const discovered = await prisma.regionDiscovery.findMany({
    where: { playerId },
    select: { regionKey: true },
  }).catch(() => []);
  console.log(JSON.stringify({
    player: player && { id: player.id, level: player.level, worldId: player.worldId, email: player.user.email, army: player.army && { id: player.army.id, loc: [player.army.locationX, player.army.locationY], units: player.army.units.map(u => ({ type: u.type, count: u.count, merc: u.isMercenary })) } },
    world: world && { id: world.id, name: world.name, kind: world.kind },
    owned: tiles,
    scout,
    missions,
    attacks,
    discoveredCount: discovered.length,
    discoveredKeys: discovered.map(d => d.regionKey),
  }, null, 2));
} finally {
  await prisma.$disconnect();
}
