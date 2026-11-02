import { Prisma } from "@prisma/client";
import { prisma } from "../../app.js";
import { STARTING_BALANCES } from "../../game/economy/config.js";
import { normalizeName, validateDisplayName } from "../../game/progression/names.js";
import { applyXpGain, xpForNextLevel } from "../../game/progression/xp.js";
import { powerFor, statsForLevel } from "../../game/progression/power.js";
import { getArchetype, getNation, isCreatableFaction, listNations as listNationsFromConfig, normalizeNation } from "../../game/rulers/archetypes.js";
import { pickRegionForSlot, regionCounts, startingRegions } from "../../game/world/regions.js";
import { ensureStarterHero } from "../heroes/service.js";
import { landmarkSpec } from "../../game/world/landmarks.js";
import { gameConfig } from "../../game/config.js";
import { initializeRegionDiscovery } from "../world/discovery.js";
function coded(message, code) {
    const err = new Error(message);
    err.code = code;
    return err;
}
// "blackrock" -> "Blackrock": landmark names read like places, not handles.
function titleCase(s) {
    return s.charAt(0).toUpperCase() + s.slice(1);
}
export function archetypeView(id) {
    // getArchetype is total over every vocabulary the game has stored: legacy
    // rows keep their original branding, nations show theirs.
    const def = getArchetype(id);
    // Heraldry always comes from the successor nation, so old and new rows share
    // one visual language on the map and in panels.
    const nation = getNation(normalizeNation(id));
    return {
        id: def.id,
        name: def.name,
        title: def.title,
        description: def.description,
        advantages: def.advantages,
        disadvantages: def.disadvantages,
        colors: nation.colors,
        emblem: nation.emblem,
        nationId: nation.id,
        nationName: nation.name,
    };
}
// Pick the homeland for a new ruler and stamp its capital in the same
// transaction. Deterministic: region counts are recomputed from the DB, ties
// break to the lowest index, so two simultaneous joins never collide (the
// unique (worldId,x,y) constraint is the backstop).
//
// `world` and `regions` are resolved by the caller BEFORE the transaction
// opens — the world row (name/seed/size) is immutable after seeding and the
// region layout is a pure function of it — so the transaction's time budget is
// spent only on queries the database must answer consistently.
async function assignHomeland(tx, playerId, displayName, world, regions) {
    const assigned = await tx.player.findMany({
        where: { startRegionIndex: { not: null } },
        select: { startRegionIndex: true },
    });
    const counts = regionCounts(assigned.map((p) => p.startRegionIndex ?? 0), regions.length);
    const index = pickRegionForSlot(counts);
    const region = regions[index];
    // Find a free land tile at/near the homeland centre.
    const candidates = [{ x: region.center.x, y: region.center.y }];
    for (let r = 1; r <= 6 && candidates.length < 12; r++) {
        for (let dy = -r; dy <= r; dy++) {
            for (let dx = -r; dx <= r; dx++) {
                if (Math.max(Math.abs(dx), Math.abs(dy)) !== r)
                    continue;
                candidates.push({ x: region.center.x + dx, y: region.center.y + dy });
            }
        }
    }
    const inBounds = candidates.filter((c) => c.x >= 1 && c.y >= 1 && c.x <= world.size - 2 && c.y <= world.size - 2);
    // One batched read for every candidate instead of one round-trip each: the
    // whole homeland search stays inside this transaction, so fewer queries means
    // a shorter, safer interactive transaction (it previously timed out near the
    // end with ~25 sequential queries on the books).
    const tiles = await tx.tile.findMany({
        where: { worldId: world.id, OR: inBounds.map((c) => ({ x: c.x, y: c.y })) },
    });
    const byCoord = new Map(tiles.map((t) => [`${t.x}:${t.y}`, t]));
    for (const c of inBounds) {
        const tile = byCoord.get(`${c.x}:${c.y}`);
        if (!tile || tile.terrain === "water" || tile.ownerPlayerId)
            continue;
        const updated = await tx.tile.updateMany({
            where: { id: tile.id, ownerPlayerId: null },
            data: { ownerPlayerId: playerId, isCapital: true },
        });
        if (updated.count === 0)
            continue; // lost the race; try the next tile
        await tx.player.update({ where: { id: playerId }, data: { startRegionIndex: index } });
        // Phase 17: the ruler's seat is a strategic location. Registered in the same
        // transaction as the capital itself, so the two can never disagree.
        const spec = landmarkSpec("CAPITAL");
        await tx.landmark.upsert({
            where: { worldId_x_y: { worldId: world.id, x: c.x, y: c.y } },
            create: {
                worldId: world.id,
                x: c.x,
                y: c.y,
                kind: "CAPITAL",
                name: `${titleCase(displayName)} Keep`,
                radius: spec.radius,
            },
            update: { kind: "CAPITAL", radius: spec.radius },
        });
        return { index, name: region.name, x: c.x, y: c.y };
    }
    return null;
}
// Map Phase 13: bind a NEW kingdom to its approved starting area. All eight
// steps run inside the caller's registration transaction, so a player either
// gets a reservation + exactly six regions + castle + landmark + world/spawn
// links, or nothing at all (the whole transaction rolls back).
//
// Concurrency: the pick is a conditional CAS (`reservedByPlayerId IS NULL`)
// with a bounded re-pick; the unique (worldId, spawnIndex) and the globally
// unique KingdomSpawnTile.tileId are the database-level backstops. Two
// simultaneous registrations can never share a spawn or a region.
async function assignRegionSpawn(tx, playerId, displayName, worldId) {
    // 1. Random pick among free spawns, reserved atomically.
    let spawnId = null;
    for (let attempt = 0; attempt < 3 && !spawnId; attempt++) {
        const free = await tx.kingdomSpawn.findMany({
            where: { worldId, reservedByPlayerId: null },
            select: { id: true },
            orderBy: { spawnIndex: "asc" },
        });
        if (free.length === 0)
            throw coded("All 10 starting areas are occupied.", "SPAWNS_FULL");
        const pick = free[Math.floor(Math.random() * free.length)];
        const claimed = await tx.kingdomSpawn.updateMany({
            where: { id: pick.id, reservedByPlayerId: null },
            data: { reservedByPlayerId: playerId, reservedAt: new Date() },
        });
        if (claimed.count === 1)
            spawnId = pick.id; // lost the race otherwise → re-pick
    }
    if (!spawnId)
        throw coded("All 10 starting areas are occupied.", "SPAWNS_FULL");
    // 2. Claim exactly the six approved regions — never a seventh tile. The
    //    count check makes a partial claim impossible to commit.
    const rows = await tx.kingdomSpawnTile.findMany({
        where: { spawnId },
        select: { tileId: true },
        orderBy: { ord: "asc" },
    });
    if (rows.length !== 6)
        throw coded("Starting area is incomplete.", "SPAWN_DATA");
    const claimedTiles = await tx.tile.updateMany({
        where: { id: { in: rows.map((r) => r.tileId) }, ownerPlayerId: null },
        data: { ownerPlayerId: playerId },
    });
    if (claimedTiles.count !== 6)
        throw coded("Starting area is already claimed.", "SPAWN_CONFLICT");
    // 3. Castle seat: the spawn's own castle region becomes the capital.
    const spawn = await tx.kingdomSpawn.findUniqueOrThrow({ where: { id: spawnId }, select: { castleTileId: true } });
    const flagged = await tx.tile.updateMany({
        where: { id: spawn.castleTileId, ownerPlayerId: playerId },
        data: { isCapital: true },
    });
    if (flagged.count !== 1)
        throw coded("Starting area is incomplete.", "SPAWN_DATA");
    const castle = await tx.tile.findUniqueOrThrow({ where: { id: spawn.castleTileId }, select: { x: true, y: true } });
    // 4. Capital landmark. D7 (approved): radius 0 — in a region world the
    //    capital domain is exactly the six CAS-claimed regions, and radius has
    //    no other reader (conquest footprint / preview only). Fortification,
    //    immunity, naming and protection are untouched (see spawns.test.ts).
    await tx.landmark.upsert({
        where: { worldId_x_y: { worldId, x: castle.x, y: castle.y } },
        create: {
            worldId,
            x: castle.x,
            y: castle.y,
            kind: "CAPITAL",
            name: `${titleCase(displayName)} Keep`,
            radius: 0,
        },
        update: { kind: "CAPITAL", radius: 0 },
    });
    // 5. Link ruler → world + spawn (idempotent for retried registrations).
    await tx.player.update({ where: { id: playerId }, data: { worldId, spawnId } });
    // 5b. Phase 25: private fog starts with exactly the six approved regions and
    //     at most four REAL adjacent regions (TileEdge), inside this transaction.
    await initializeRegionDiscovery(tx, playerId, worldId, spawnId);
    // 6. Spawn-time assertion: the kingdom owns EXACTLY the six approved
    //    regions in this world — no footprint grant anywhere.
    const owned = await tx.tile.count({ where: { worldId, ownerPlayerId: playerId } });
    if (owned !== 6)
        throw coded("Spawn ownership assertion failed.", "SPAWN_DATA");
}
export async function createPlayer(userId, displayName, archetypeId) {
    const nameCheck = validateDisplayName(displayName);
    if (!nameCheck.ok)
        throw coded(nameCheck.reason ?? "Invalid name.", "VALIDATION");
    if (!isCreatableFaction(archetypeId))
        throw coded("Unknown nation.", "VALIDATION");
    const clean = normalizeName(displayName);
    const stats = statsForLevel(archetypeId, 1);
    const power = powerFor(archetypeId, 1);
    // One character per account is the stronger rule: a retried create must
    // report PLAYER_EXISTS even when it reuses the same display name. Relying on
    // the P2002 target alone is ambiguous there (PostgreSQL reports whichever
    // unique index it checks first), so make the account check explicit.
    const existing = await prisma.player.findUnique({
        where: { userId },
        select: { id: true },
    });
    if (existing)
        throw coded("One character per account.", "PLAYER_EXISTS");
    // The world row (name/seed/size) is immutable once seeded and the homeland
    // layout is a pure function of it, so both are resolved OUTSIDE the
    // interactive transaction. That keeps the transaction's 5s budget for the
    // writes that actually need atomicity (it previously timed out on the final
    // hero.create after ~25 sequential queries inside the transaction).
    const world = await prisma.world.findUnique({
        where: { name: "main" },
        select: { id: true, seed: true, size: true },
    });
    const regions = world
        ? startingRegions(world.seed, world.size, gameConfig.world.startingRegionCount)
        : null;
    // Map Phase 13: once the region world is seeded, every NEW kingdom is born
    // there with its six approved regions. Existing accounts (worldId NULL) are
    // untouched, and test/dev databases without `main-b` keep the legacy path.
    const regionWorld = await prisma.world.findUnique({
        where: { name: "main-b" },
        select: { id: true, kind: true },
    });
    try {
        await prisma.$transaction(async (tx) => {
            const created = await tx.player.create({
                data: {
                    userId,
                    displayName: clean,
                    displayNameLower: clean.toLowerCase(),
                    classId: archetypeId,
                    level: 1,
                    xp: 0,
                },
            });
            await tx.playerStats.create({
                data: {
                    playerId: created.id,
                    attack: stats.attack,
                    defense: stats.defense,
                    vitality: stats.vitality,
                    power,
                },
            });
            // Amendment 2: economy rows are born with the player (GET stays read-only).
            const now = new Date();
            await tx.playerResource.createMany({
                data: Object.entries(STARTING_BALANCES).map(([type, amount]) => ({
                    playerId: created.id,
                    type,
                    amount,
                    lastCollectedAt: now,
                })),
            });
            // Map Phase 13: six approved regions in the region world, atomically.
            if (regionWorld && regionWorld.kind === "region") {
                await assignRegionSpawn(tx, created.id, clean, regionWorld.id);
            }
            else if (world && regions) {
                // Phase 16: homeland + capital, when a grid world already exists.
                await assignHomeland(tx, created.id, clean, world, regions);
            }
            // Phase 18: the permanent starting hero, in the SAME transaction as the
            // character itself — a character can never exist without its hero, and
            // the unique key makes retried signups return the existing hero.
            await ensureStarterHero(tx, created.id, archetypeId);
        });
        return getMine(userId);
    }
    catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
            const target = String(e.meta?.target?.join(",") ?? "");
            if (target.includes("userId"))
                throw coded("One character per account.", "PLAYER_EXISTS");
            // Concurrent retry: both unique indexes can be violated at once and the
            // driver may report only the name index. The account still wins.
            const owner = await prisma.player.findUnique({
                where: { userId },
                select: { id: true },
            });
            if (owner)
                throw coded("One character per account.", "PLAYER_EXISTS");
            throw coded("That name is taken.", "NAME_TAKEN");
        }
        throw e;
    }
}
export async function getMine(userId) {
    const player = await prisma.player.findUnique({
        where: { userId },
        include: { stats: true },
    });
    if (!player)
        throw coded("No character yet.", "NO_PLAYER");
    return {
        player,
        stats: player.stats,
        xpNext: xpForNextLevel(player.level),
        archetype: archetypeView(player.classId),
    };
}
export async function getPublic(id) {
    const player = await prisma.player.findUnique({
        where: { id },
        include: { stats: true },
    });
    if (!player)
        throw coded("Not found.", "NOT_FOUND");
    return {
        displayName: player.displayName,
        classId: player.classId,
        archetype: archetypeView(player.classId),
        level: player.level,
        power: player.stats?.power ?? 0,
    };
}
// Internal helper for XP sources (tutorial quests, P9). No public route.
export async function grantXp(userId, gain) {
    return prisma.$transaction(async (tx) => {
        const player = await tx.player.findUnique({ where: { userId } });
        if (!player)
            throw coded("No character yet.", "NO_PLAYER");
        const fromLevel = player.level;
        const next = applyXpGain(player.level, player.xp, gain);
        const stats = statsForLevel(player.classId, next.level);
        const power = powerFor(player.classId, next.level);
        await tx.player.update({
            where: { id: player.id },
            data: { level: next.level, xp: next.xp },
        });
        await tx.playerStats.update({
            where: { playerId: player.id },
            data: { attack: stats.attack, defense: stats.defense, vitality: stats.vitality, power },
        });
        return { ...next, levelsGained: next.level - fromLevel };
    });
}
// The nation catalogue IS the selection screen now; the old name stays as an
// alias so existing clients keep working.
export function listArchetypes() {
    return listNationsFromConfig();
}
// Canonical name for the same catalogue.
export { listNationsFromConfig as listNations };
//# sourceMappingURL=service.js.map