// Read-only benchmark for the optimization audit: how long does one cron tick
// cost, and how long does the heaviest authenticated read take? No writes are
// performed beyond what the sweeps themselves already do every second.
import { prisma } from "../apps/server/src/app.js";
import { resolveDueAttacks } from "../apps/server/src/modules/combat/service.js";
import { advanceRegionScoutMissions } from "../apps/server/src/modules/world/scouts.js";
import { getRegionMap } from "../apps/server/src/modules/world/service.js";

function pct(xs: number[], p: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}

async function bench(label: string, n: number, fn: () => Promise<unknown>): Promise<void> {
  const samples: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = performance.now();
    await fn();
    samples.push(Number((performance.now() - t).toFixed(2)));
  }
  console.log(`${label} n=${n} p50=${pct(samples, 50)}ms p95=${pct(samples, 95)}ms max=${Math.max(...samples)}ms`);
}

const player = await prisma.player.findFirstOrThrow({ where: { displayNameLower: "realm9c01" } });
const active = await prisma.regionScoutMission.count({ where: { status: { in: ["MOVING", "DISCOVERING", "RETURNING"] } } });
const missions = await prisma.regionScoutMission.count();
const edges = await prisma.tileEdge.count();
console.log(`player=${player.id} activeMissions=${active} missions=${missions} edges=${edges}`);

await bench("advanceRegionScoutMissions (1s sweep)", 20, () => advanceRegionScoutMissions());
await bench("resolveDueAttacks (10s sweep)", 10, () => resolveDueAttacks());
await bench("getRegionMap (GET /api/world/regionmap)", 10, () => getRegionMap(player.userId));

await prisma.$disconnect();
