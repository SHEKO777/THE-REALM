// Fresh-install world seeder (Phase 16).
// Creates the world at the configured size with a full deterministic grid and
// assigns homelands/capitals to any ruler that does not have one.
// Additive + idempotent: it never deletes or overwrites player data.
import { PrismaClient } from "@prisma/client";
import { gameConfig } from "../game/config.js";
import { generateGrid } from "../game/world/layout.js";
import { pickRegionForSlot, regionCounts, startingRegions } from "../game/world/regions.js";
const prisma = new PrismaClient();
const BATCH = 1000;
async function snapshot() {
    const [users, players, resourceRows, ownedTiles, capitals] = await Promise.all([
        prisma.user.count(),
        prisma.player.count(),
        prisma.playerResource.count(),
        prisma.tile.count({ where: { ownerPlayerId: { not: null } } }),
        prisma.tile.count({ where: { isCapital: true } }),
    ]);
    const sum = await prisma.playerResource.aggregate({ _sum: { amount: true } });
    return {
        users,
        players,
        resourceRows,
        resourceSum: String(sum._sum.amount ?? 0),
        ownedTiles,
        capitals,
    };
}
const before = await snapshot();
console.log(`before: ${JSON.stringify(before)}`);
const size = gameConfig.world.defaultSize;
const seed = gameConfig.world.seed;
let world = await prisma.world.findUnique({ where: { name: "main" } });
if (!world) {
    world = await prisma.world.create({ data: { name: "main", size, seed } });
    const grid = generateGrid(seed, size);
    for (let i = 0; i < grid.length; i += BATCH) {
        await prisma.tile.createMany({
            data: grid.slice(i, i + BATCH).map((t) => ({ worldId: world.id, x: t.x, y: t.y, terrain: t.terrain })),
            skipDuplicates: true,
        });
    }
    console.log(`generated world main: ${size}x${size} = ${grid.length} tiles`);
}
else {
    console.log(`world main already exists (${world.size}x${world.size}), skipping generation`);
}
// Homeland + capital backfill: deterministic order (createdAt, id).
// Naturally idempotent — a ruler only gains the region index or capital it
// does not already have. Rulers created before Phase 16 may already hold a
// capital yet have no homeland, so both are handled together.
const regions = startingRegions(seed, world.size, gameConfig.world.startingRegionCount);
const allPlayers = await prisma.player.findMany({
    select: { id: true, startRegionIndex: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
});
const counts = regionCounts(allPlayers.filter((p) => p.startRegionIndex !== null).map((p) => p.startRegionIndex ?? 0), regions.length);
const capitalRows = await prisma.tile.groupBy({
    by: ["ownerPlayerId"],
    where: { isCapital: true, ownerPlayerId: { not: null } },
    _count: { _all: true },
});
const hasCapital = new Set(capitalRows.map((c) => c.ownerPlayerId));
let homelandsAssigned = 0;
let capitalsAssigned = 0;
for (const p of allPlayers) {
    let index = p.startRegionIndex;
    if (index === null) {
        index = pickRegionForSlot(counts);
        counts[index] = (counts[index] ?? 0) + 1;
        await prisma.player.update({ where: { id: p.id }, data: { startRegionIndex: index } });
        homelandsAssigned++;
    }
    if (hasCapital.has(p.id))
        continue;
    const region = regions[index];
    let spot = null;
    outer: for (let r = 0; r <= region.radius; r++) {
        for (let dy = -r; dy <= r; dy++) {
            for (let dx = -r; dx <= r; dx++) {
                if (Math.max(Math.abs(dx), Math.abs(dy)) !== r)
                    continue;
                const x = region.center.x + dx;
                const y = region.center.y + dy;
                if (x < 1 || y < 1 || x > world.size - 2 || y > world.size - 2)
                    continue;
                const t = await prisma.tile.findUnique({ where: { worldId_x_y: { worldId: world.id, x, y } } });
                if (!t || t.terrain === "water" || t.terrain === "mountain" || t.ownerPlayerId)
                    continue;
                spot = t;
                break outer;
            }
        }
    }
    if (!spot)
        continue;
    const claimed = await prisma.tile.updateMany({
        where: { id: spot.id, ownerPlayerId: null },
        data: { ownerPlayerId: p.id, isCapital: true },
    });
    if (claimed.count === 0)
        continue;
    capitalsAssigned++;
}
console.log(`assigned ${homelandsAssigned} homelands and ${capitalsAssigned} capitals in starting regions`);
const after = await snapshot();
console.log(`after: ${JSON.stringify(after)}`);
// Amendment 4: only intended additions allowed.
const ok = after.users === before.users &&
    after.players === before.players &&
    after.resourceRows === before.resourceRows &&
    after.resourceSum === before.resourceSum &&
    after.capitals - before.capitals === capitalsAssigned &&
    after.ownedTiles - before.ownedTiles === capitalsAssigned;
if (!ok) {
    console.error("SEED VERIFICATION FAILED");
    process.exit(1);
}
console.log("SEED_OK");
process.exit(0);
//# sourceMappingURL=seed-world.js.map