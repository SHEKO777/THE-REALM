import { prisma } from "../../app.js";
import { armyStats } from "../../game/army/config.js";
import { totalPower } from "../../game/progression/power.js";
import { archetypeLabel } from "../../game/rulers/archetypes.js";
import { equipmentBonuses } from "../items/service.js";

function coded(message: string, code: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

export type RankMetric = "power" | "territories" | "level";

const PAGE_SIZE = 50;

// Server-derived leaderboards. Sorting + tie-breaks are documented and stable:
// power: totalPower desc, level desc, createdAt asc, id asc.
// territories: count desc, totalPower desc, createdAt asc, id asc.
// level: level desc, totalPower desc, createdAt asc, id asc.
// Only public fields exposed (never email, userId, resources).
export async function getRankings(by: RankMetric, page: number) {
  if (!["power", "territories", "level"].includes(by)) throw coded("Invalid metric.", "VALIDATION");
  if (!Number.isInteger(page) || page < 1 || page > 1000) throw coded("Invalid page.", "VALIDATION");
  const players = await prisma.player.findMany({
    include: {
      stats: true,
      army: { include: { units: true } },
    },
  });
  const tileCounts = await prisma.tile.groupBy({
    by: ["ownerPlayerId"],
    where: { ownerPlayerId: { not: null } },
    _count: { _all: true },
  });
  const tilesByPlayer = new Map((tileCounts as { ownerPlayerId: string | null; _count: { _all: number } }[]).map((r) => [r.ownerPlayerId!, r._count._all]));
  const equipment = await equipmentBonuses(players.map((p) => p.id));
  const rows = players
    .filter((p) => p.stats)
    .map((p) => {
      const comp = Object.fromEntries((p.army?.units ?? []).map((u) => [u.type, u.count]));
      const armyAttack = armyStats(comp).attack;
      // Phase 16: expose a display name alongside the raw id so the UI never
      // keeps its own id -> label table (tolerant of unmigrated/legacy rows).
      const archetype = { id: p.classId, name: archetypeLabel(p.classId) };
      return {
        displayName: p.displayName,
        classId: p.classId,
        archetype,
        level: p.level,
        power: totalPower(p.stats!.power, armyAttack, equipment.get(p.id) ?? 0),
        territories: tilesByPlayer.get(p.id) ?? 0,
        createdAt: p.createdAt.getTime(),
        id: p.id,
      };
    });
  const cmp =
    by === "power"
      ? (a: (typeof rows)[number], b: (typeof rows)[number]) =>
          b.power - a.power || b.level - a.level || a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1)
      : by === "territories"
        ? (a: (typeof rows)[number], b: (typeof rows)[number]) =>
            b.territories - a.territories || b.power - a.power || a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1)
        : (a: (typeof rows)[number], b: (typeof rows)[number]) =>
            b.level - a.level || b.power - a.power || a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1);
  rows.sort(cmp);
  const total = rows.length;
  const start = (page - 1) * PAGE_SIZE;
  return {
    by,
    page,
    pageSize: PAGE_SIZE,
    total,
    entries: rows.slice(start, start + PAGE_SIZE).map(({ displayName, classId, archetype, level, power, territories }, i) => ({
      rank: start + i + 1,
      displayName,
      classId,
      archetype,
      level,
      power,
      territories,
    })),
  };
}
