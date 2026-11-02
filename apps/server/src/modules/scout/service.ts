import { Prisma } from "@prisma/client";
import { prisma } from "../../app.js";
import { gameConfig } from "../../game/config.js";
import { difficultyAt } from "../../game/difficulty.js";
import { chebyshev } from "../../game/world/coords.js";
import { nationModifiers } from "../../game/rulers/archetypes.js";
import { gridWorldOf } from "../world/resolve.js";

function coded(message: string, code: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

export type ScoutTarget = { x: number; y: number };

export type ScoutDiscovery = {
  target: {
    x: number;
    y: number;
    terrain: string;
    isCapital: boolean;
    heldBy: string | null;
    landmark: { kind: string; name: string } | null;
    difficulty: ReturnType<typeof difficultyAt>;
  };
  nearbyLandmarks: { x: number; y: number; kind: string; name: string; distance: number }[];
  armiesSighted: { displayName: string; mine: boolean; band: string; distance: number }[];
  nearbyBosses: { name: string; kind: string; x: number; y: number; distance: number }[];
  exploredTiles: number;
};

/** March of the scouts: base + per-tile, quickened by the ruler's bonus. */
export function scoutDurationMs(distanceTiles: number, scoutMult: number): number {
  const s = gameConfig.scouting;
  const raw = (s.baseMs + Math.max(0, distanceTiles) * s.perTileMs) / Math.max(0.1, scoutMult);
  return Math.max(s.baseMs, Math.min(s.maxMs, Math.round(raw)));
}

export function strengthBand(strength: number): string {
  if (strength <= 0) return "EMPTY";
  if (strength < 40) return "LIGHT";
  if (strength < 150) return "AVERAGE";
  if (strength < 400) return "STRONG";
  return "OVERWHELMING";
}

async function playerOf(userId: string) {
  const player = await prisma.player.findUnique({ where: { userId } });
  if (!player) throw coded("No character yet.", "NO_PLAYER");
  return player;
}

/** Where this ruler's scouts ride from: the garrison when placed, else the seat. */
export async function scoutOrigin(playerId: string): Promise<{ x: number; y: number }> {
  const army = await prisma.army.findUnique({ where: { playerId }, select: { locationX: true, locationY: true } });
  if (army && army.locationX !== null && army.locationY !== null) return { x: army.locationX, y: army.locationY };
  const capital = await prisma.tile.findFirst({ where: { ownerPlayerId: playerId, isCapital: true }, select: { x: true, y: true } });
  if (!capital) throw coded("No ground to scout from yet.", "NO_TERRITORY");
  return { x: capital.x, y: capital.y };
}

export async function launchScout(userId: string, toX: number, toY: number, now = Date.now()) {
  const player = await playerOf(userId);
  // Map Phase 13: scouting raw coordinates is grid-only; region rulers get a
  // clear refusal until region-aware scouting lands.
  const world = await gridWorldOf(prisma, player);
  if (!Number.isInteger(toX) || !Number.isInteger(toY) || toX < 0 || toY < 0 || toX >= world.size || toY >= world.size) {
    throw coded("Target is outside the world.", "BAD_TARGET");
  }
  const from = await scoutOrigin(player.id);
  const distance = chebyshev(from, { x: toX, y: toY });
  if (distance === 0) throw coded("Scouts are already standing there.", "BAD_TARGET");
  const duration = scoutDurationMs(distance, nationModifiers(player.classId).scoutMult);
  const mission = await prisma.scoutMission.create({
    data: {
      playerId: player.id,
      worldId: world.id,
      fromX: from.x,
      fromY: from.y,
      toX,
      toY,
      status: "SCOUTING",
      departsAt: new Date(now),
      arrivesAt: new Date(now + duration),
    },
  });
  return {
    id: mission.id,
    from,
    to: { x: toX, y: toY },
    distanceTiles: distance,
    departsAt: mission.departsAt,
    arrivesAt: mission.arrivesAt,
    durationMs: duration,
  };
}

export async function listScouts(userId: string) {
  const player = await playerOf(userId);
  // Map Phase 13: scout missions are a grid-world feature.
  if (player.worldId) await gridWorldOf(prisma, player);
  const rows = await prisma.scoutMission.findMany({
    where: { playerId: player.id },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return rows.map((m) => ({
    id: m.id,
    from: { x: m.fromX, y: m.fromY },
    to: { x: m.toX, y: m.toY },
    status: m.status,
    departsAt: m.departsAt,
    arrivesAt: m.arrivesAt,
    resolvedAt: m.resolvedAt,
    result: m.status === "COMPLETE" ? (m.result as unknown as ScoutDiscovery | null) : null,
  }));
}

/**
 * Resolve due missions. Claims each row conditionally (SCOUTING -> RESOLVING)
 * so N workers still complete every mission exactly once, then records the
 * discoveries and the explored ground in the same transaction.
 */
export async function resolveDueScouts(now = Date.now()): Promise<{ resolved: number }> {
  const due = await prisma.scoutMission.findMany({
    where: { status: "SCOUTING", arrivesAt: { lte: new Date(now) } },
    select: { id: true },
  });
  let resolved = 0;
  for (const row of due) {
    const claimed = await prisma.scoutMission.updateMany({
      where: { id: row.id, status: "SCOUTING" },
      data: { status: "RESOLVING" },
    });
    if (claimed.count === 0) continue;
    await prisma.$transaction(async (tx) => {
      const m = await tx.scoutMission.findUniqueOrThrow({ where: { id: row.id } });
      const world = await tx.world.findUniqueOrThrow({ where: { id: m.worldId } });
      const r = gameConfig.scouting.exploreRadius;

      const target = await tx.tile.findUnique({
        where: { worldId_x_y: { worldId: world.id, x: m.toX, y: m.toY } },
        include: { owner: { select: { displayName: true } } },
      });
      const targetLandmark = await tx.landmark.findUnique({
        where: { worldId_x_y: { worldId: world.id, x: m.toX, y: m.toY } },
        select: { kind: true, name: true },
      });
      const nearbyLandmarks = await tx.landmark.findMany({
        where: {
          worldId: world.id,
          x: { gte: m.toX - 4, lte: m.toX + 4 },
          y: { gte: m.toY - 4, lte: m.toY + 4 },
          NOT: { x: m.toX, y: m.toY },
        },
        select: { x: true, y: true, kind: true, name: true },
      });
      const armies = await tx.army.findMany({
        where: { locationX: { gte: m.toX - 4, lte: m.toX + 4 }, locationY: { gte: m.toY - 4, lte: m.toY + 4 } },
        select: { locationX: true, locationY: true, playerId: true, player: { select: { displayName: true } } },
      });
      // Boss lairs in sight: scouting is how lairs enter a ruler's world. Only
      // ACTIVE lairs are reported; the reveal radius marks them explored, so
      // the marker feed and detail panels open up honestly afterwards.
      const lairs = await tx.worldBoss.findMany({
        where: {
          worldId: world.id,
          status: "ACTIVE",
          x: { gte: m.toX - 4, lte: m.toX + 4 },
          y: { gte: m.toY - 4, lte: m.toY + 4 },
        },
        select: { name: true, kind: true, x: true, y: true },
      });
      const strengthOf = async (playerId: string): Promise<number> => {
        const units = await tx.armyUnit.aggregate({ where: { army: { playerId } }, _sum: { count: true } });
        return units._sum.count ?? 0;
      };
      const sighted: ScoutDiscovery["armiesSighted"] = [];
      for (const a of armies) {
        if (a.locationX === null || a.locationY === null) continue;
        sighted.push({
          displayName: a.player.displayName,
          mine: a.playerId === m.playerId,
          band: strengthBand(await strengthOf(a.playerId)),
          distance: chebyshev({ x: m.toX, y: m.toY }, { x: a.locationX, y: a.locationY }),
        });
      }

      // The ground itself: every in-bounds tile in the reveal radius.
      const explored: { playerId: string; worldId: string; x: number; y: number }[] = [];
      for (let y = m.toY - r; y <= m.toY + r; y++) {
        for (let x = m.toX - r; x <= m.toX + r; x++) {
          if (x < 0 || y < 0 || x >= world.size || y >= world.size) continue;
          explored.push({ playerId: m.playerId, worldId: world.id, x, y });
        }
      }
      await tx.exploredTile.createMany({ data: explored, skipDuplicates: true });

      const discovery: ScoutDiscovery = {
        target: {
          x: m.toX,
          y: m.toY,
          terrain: target?.terrain ?? "unknown",
          isCapital: target?.isCapital ?? false,
          heldBy: target?.owner?.displayName ?? null,
          landmark: targetLandmark ? { kind: targetLandmark.kind, name: targetLandmark.name } : null,
          difficulty: difficultyAt(world.size, m.toX, m.toY),
        },
        nearbyLandmarks: nearbyLandmarks.map((l) => ({
          x: l.x,
          y: l.y,
          kind: l.kind,
          name: l.name,
          distance: chebyshev({ x: m.toX, y: m.toY }, l),
        })),
        armiesSighted: sighted,
        nearbyBosses: lairs
          .filter((l) => l.x !== null && l.y !== null)
          .map((l) => ({
            name: l.name,
            kind: l.kind,
            x: l.x as number,
            y: l.y as number,
            distance: chebyshev({ x: m.toX, y: m.toY }, { x: l.x as number, y: l.y as number }),
          })),
        exploredTiles: explored.length,
      };
      await tx.scoutMission.update({
        where: { id: m.id },
        data: { status: "COMPLETE", resolvedAt: new Date(now), result: discovery as unknown as Prisma.InputJsonValue },
      });
    });
    resolved++;
  }
  return { resolved };
}

/** Tiles this ruler has explored: owned ground, home ground around it, and scouted tiles. */
export async function exploredSet(playerId: string, worldId: string, minX: number, maxX: number, minY: number, maxY: number): Promise<Set<string>> {
  const out = new Set<string>();
  const key = (x: number, y: number) => `${x},${y}`;
  const home = gameConfig.scouting.homeRadius;
  const owned = await prisma.tile.findMany({
    where: { worldId, ownerPlayerId: playerId },
    select: { x: true, y: true },
  });
  for (const t of owned) {
    for (let y = Math.max(minY, t.y - home); y <= Math.min(maxY, t.y + home); y++) {
      for (let x = Math.max(minX, t.x - home); x <= Math.min(maxX, t.x + home); x++) {
        out.add(key(x, y));
      }
    }
  }
  const scouted = await prisma.exploredTile.findMany({
    where: { playerId, worldId, x: { gte: minX, lte: maxX }, y: { gte: minY, lte: maxY } },
    select: { x: true, y: true },
  });
  for (const t of scouted) out.add(key(t.x, t.y));
  return out;
}
