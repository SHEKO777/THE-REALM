import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
try {
  const player = await prisma.player.findFirst({
    where: { user: { email: "testruler01@example.com" } },
    include: { army: { include: { units: true } }, user: true },
  });
  console.log(
    JSON.stringify(
      {
        id: player?.id,
        level: player?.level,
        worldId: player?.worldId,
        spawnId: player?.spawnId,
        army:
          player?.army && {
            id: player.army.id,
            loc: [player.army.locationX, player.army.locationY],
            units: player.army.units.map((u) => ({ t: u.type, c: u.count, m: u.isMercenary })),
          },
      },
      null,
      2,
    ),
  );
  if (!player) process.exit(0);
  const world = await prisma.world.findUnique({ where: { id: player.worldId } });
  console.log("world", world && { id: world.id, name: world.name, kind: world.kind });

  const tiles = await prisma.tile.findMany({
    where: { worldId: player.worldId, ownerPlayerId: player.id },
    select: { id: true, x: true, y: true, regionKey: true, isCapital: true },
  });
  console.log("owned", tiles.length, JSON.stringify(tiles.map((t) => ({ k: t.regionKey, c: t.isCapital, x: t.x, y: t.y })), null, 2));

  const loc = player.army && [player.army.locationX, player.army.locationY];
  if (loc && loc[0] != null) {
    const armyTile = await prisma.tile.findFirst({
      where: { worldId: player.worldId, x: loc[0], y: loc[1] },
      select: { regionKey: true, ownerPlayerId: true, x: true, y: true },
    });
    console.log("armyTile", JSON.stringify(armyTile));
  }

  const scout = await prisma.regionScout.findUnique({ where: { playerId: player.id } });
  console.log("scout", JSON.stringify(scout));
  const missions = await prisma.regionScoutMission.findMany({
    where: { playerId: player.id },
    orderBy: { createdAt: "desc" },
    take: 5,
  });
  console.log(
    "missions",
    JSON.stringify(
      missions.map((m) => ({
        id: m.id,
        status: m.status,
        origin: m.originRegionKey,
        target: m.targetRegionKey,
        route: m.route,
        departsAt: m.departsAt,
        arrivesAt: m.arrivesAt,
        discoveryEndsAt: m.discoveryEndsAt,
      })),
    ),
  );
  const attacks = await prisma.attack.findMany({
    where: { OR: [{ attackerPlayerId: player.id }, { defenderPlayerId: player.id }] },
    orderBy: { createdAt: "desc" },
    take: 5,
  });
  console.log(
    "attacks",
    JSON.stringify(
      attacks.map((a) => ({
        id: a.id,
        kind: a.kind,
        status: a.status,
        from: [a.fromX, a.fromY],
        to: [a.toX, a.toY],
        departsAt: a.departsAt,
        arrivesAt: a.arrivesAt,
        result: a.result,
      })),
    ),
  );
  const buildings = await prisma.territoryBuilding.findMany({
    where: { tile: { ownerPlayerId: player.id } },
    select: { type: true, level: true, tile: { select: { regionKey: true, x: true, y: true } } },
  });
  console.log("buildings", JSON.stringify(buildings));
  const disc = await prisma.regionDiscovery.count({ where: { playerId: player.id } });
  const total = await prisma.tile.count({ where: { worldId: player.worldId } });
  console.log("discovered", disc, "of", total);
} finally {
  await prisma.$disconnect();
}
