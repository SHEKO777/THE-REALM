import { prisma } from "../../app.js";
import { armyStats } from "../../game/army/config.js";
import { emitTo } from "../../realtime/socket.js";
import { commandBonusFor } from "../heroes/service.js";
import { exploredSet } from "../scout/service.js";
import { gridWorldOf } from "../world/resolve.js";
function coded(message, code) {
    const err = new Error(message);
    err.code = code;
    return err;
}
const dec = (v) => Number(v);
export const BOSS_HIT_COOLDOWN_MS = 60_000;
export const BOSS_GOLD_POT = 2000;
export const BOSS_GEM_REWARD = 5;
// A slain lair stirs again this long after the killing blow (see updatedAt,
// which nothing touches once the boss is SLAIN).
export const LAIR_RESPAWN_MS = 7 * 24 * 3_600_000;
async function playerOf(userId) {
    const player = await prisma.player.findUnique({ where: { userId } });
    if (!player)
        throw coded("No character yet.", "NO_PLAYER");
    return player;
}
export async function getEvents() {
    const now = new Date();
    const events = await prisma.worldEvent.findMany({
        where: { startsAt: { lte: now }, endsAt: { gte: now } },
        orderBy: { startsAt: "asc" },
        include: { bosses: true },
    });
    return events.map((e) => ({
        id: e.id,
        kind: e.kind,
        name: e.name,
        startsAt: e.startsAt.toISOString(),
        endsAt: e.endsAt.toISOString(),
        bosses: e.bosses.map((b) => ({ id: b.id, name: b.name, hp: b.hp, maxHp: b.maxHp, status: b.status })),
    }));
}
export async function getBoss(bossId, userId) {
    const player = await playerOf(userId);
    const boss = await prisma.worldBoss.findUnique({
        where: { id: bossId },
        include: { contributions: { orderBy: { damage: "desc" }, take: 10, include: { player: { select: { displayName: true } } } } },
    });
    if (!boss)
        throw coded("Boss not found.", "NOT_FOUND");
    // Lairs stay hidden until scouted: a guessed id reveals nothing.
    if (boss.worldId !== null && boss.x !== null && boss.y !== null) {
        const seen = await exploredSet(player.id, boss.worldId, boss.x, boss.x, boss.y, boss.y);
        if (!seen.has(`${boss.x},${boss.y}`))
            throw coded("Boss not found.", "NOT_FOUND");
    }
    const mine = await prisma.bossContribution.findUnique({ where: { bossId_playerId: { bossId, playerId: player.id } } });
    const unlocked = boss.recipeId
        ? (await prisma.recipeUnlock.findUnique({ where: { playerId_recipeId: { playerId: player.id, recipeId: boss.recipeId } } })) !== null
        : null;
    return {
        id: boss.id,
        name: boss.name,
        hp: boss.hp,
        maxHp: boss.maxHp,
        status: boss.status,
        kind: boss.kind,
        location: boss.x !== null && boss.y !== null ? { x: boss.x, y: boss.y } : null,
        powerMult: boss.powerMult,
        recipe: boss.recipeId ? { id: boss.recipeId, unlocked } : null,
        myDamage: mine?.damage ?? 0,
        top: boss.contributions.map((c) => ({ displayName: c.player.displayName, damage: c.damage })),
    };
}
/**
 * Lair markers for the map. Only lairs this ruler has actually scouted (or
 * holds the ground of) are listed — unexplored lairs do not leak through the
 * marker feed. The legacy global event boss has no location and stays public.
 */
export async function listLairBosses(userId) {
    const player = await prisma.player.findUnique({ where: { userId }, select: { id: true, worldId: true } });
    if (!player)
        throw coded("No character yet.", "NO_PLAYER");
    // Map Phase 13: lair markers are a grid-world feature. A region ruler gets
    // the clear refusal; a still-missing world reads as "no markers" as before.
    if (player.worldId)
        await gridWorldOf(prisma, player);
    const world = await prisma.world.findUnique({ where: { name: "main" } });
    if (!world)
        return [];
    const lairs = await prisma.worldBoss.findMany({
        where: { worldId: world.id, x: { not: null }, y: { not: null } },
        select: { id: true, name: true, kind: true, x: true, y: true, hp: true, maxHp: true, status: true, recipeId: true },
    });
    const seen = await exploredSet(player.id, world.id, 0, world.size - 1, 0, world.size - 1);
    return lairs
        .filter((b) => b.x !== null && b.y !== null && seen.has(`${b.x},${b.y}`))
        .map((b) => ({
        id: b.id,
        name: b.name,
        kind: b.kind,
        x: b.x,
        y: b.y,
        hp: b.hp,
        maxHp: b.maxHp,
        status: b.status,
        recipeId: b.recipeId,
    }));
}
// Damage derives from the attacker's army (never client-supplied). A commanding
// hero's attack bonus multiplies it; a lair boss's thick hide divides it.
export async function hitBoss(userId, bossId, now = Date.now()) {
    const player = await playerOf(userId);
    const boss = await prisma.worldBoss.findUnique({ where: { id: bossId } });
    if (!boss || boss.status !== "ACTIVE")
        throw coded("Boss not active.", "BOSS_GONE");
    // Lair bosses must be scouted first: marching blind at a guessed id fails.
    if (boss.worldId !== null && boss.x !== null && boss.y !== null) {
        const seen = await exploredSet(player.id, boss.worldId, boss.x, boss.x, boss.y, boss.y);
        if (!seen.has(`${boss.x},${boss.y}`))
            throw coded("Boss not active.", "BOSS_GONE");
    }
    const army = await prisma.army.findUnique({ where: { playerId: player.id }, include: { units: true } });
    const comp = Object.fromEntries((army?.units ?? []).map((u) => [u.type, u.count]));
    const base = 5 + Math.floor(armyStats(comp).attack / 2);
    if (base <= 0)
        throw coded("Recruit troops first.", "NO_ARMY");
    const cmd = await commandBonusFor(prisma, player.id);
    const power = Math.max(1, boss.powerMult);
    const damage = Math.max(1, Math.floor((base * (cmd?.bonus.attackMult ?? 1)) / power));
    const result = await prisma.$transaction(async (tx) => {
        const live = await tx.worldBoss.findUnique({ where: { id: bossId } });
        if (!live || live.status !== "ACTIVE")
            throw coded("Boss not active.", "BOSS_GONE");
        const mine = await tx.bossContribution.findUnique({ where: { bossId_playerId: { bossId, playerId: player.id } } });
        if (mine && now - mine.updatedAt.getTime() < BOSS_HIT_COOLDOWN_MS) {
            throw coded("Attack recharging.", "COOLDOWN");
        }
        const take = Math.min(damage, live.hp);
        if (mine) {
            await tx.bossContribution.update({ where: { id: mine.id }, data: { damage: mine.damage + take } });
        }
        else {
            await tx.bossContribution.create({ data: { bossId, playerId: player.id, damage: take } });
        }
        const newHp = live.hp - take;
        if (newHp <= 0) {
            // Single winner claims the kill AND zeroes HP atomically.
            const claimed = await tx.worldBoss.updateMany({
                where: { id: bossId, status: "ACTIVE" },
                data: { status: "SLAIN", hp: 0 },
            });
            if (claimed.count === 0)
                throw coded("Boss already slain.", "BOSS_GONE");
            // Distribute once, inside the killing tx: gold share + gems per contributor.
            const contributors = await tx.bossContribution.findMany({ where: { bossId } });
            const total = contributors.reduce((s, c) => s + c.damage, 0) || 1;
            for (const c of contributors) {
                const share = Math.floor((BOSS_GOLD_POT * c.damage) / total);
                const gold = await tx.playerResource.findUnique({ where: { playerId_type: { playerId: c.playerId, type: "gold" } } });
                if (gold) {
                    await tx.playerResource.update({ where: { id: gold.id }, data: { amount: Math.round((dec(gold.amount) + share) * 1_000_000) / 1_000_000 } });
                }
                const gems = await tx.playerResource.findUnique({ where: { playerId_type: { playerId: c.playerId, type: "gems" } } });
                if (gems) {
                    await tx.playerResource.update({ where: { id: gems.id }, data: { amount: Math.round((dec(gems.amount) + BOSS_GEM_REWARD) * 1_000_000) / 1_000_000 } });
                }
            }
            await tx.gameEventLog.create({
                data: {
                    playerId: player.id, actorType: "SYSTEM", eventType: "boss.slain",
                    payload: { bossId, killerId: player.id, contributors: contributors.length },
                },
            });
            // A Blacksmith Boss teaches every contributor its secret, exactly once
            // each (unique key swallows re-runs and concurrent kills).
            let recipeUnlocked = null;
            const slainBoss = await tx.worldBoss.findUnique({ where: { id: bossId }, select: { kind: true, recipeId: true } });
            if (slainBoss?.kind === "BLACKSMITH" && slainBoss.recipeId) {
                for (const c of contributors) {
                    await tx.recipeUnlock.upsert({
                        where: { playerId_recipeId: { playerId: c.playerId, recipeId: slainBoss.recipeId } },
                        create: { playerId: c.playerId, recipeId: slainBoss.recipeId, source: bossId },
                        update: {},
                    });
                }
                recipeUnlocked = slainBoss.recipeId;
            }
            const slain = {
                slain: true,
                rewards: { contributors: contributors.length },
                recipeUnlocked,
            };
            return { damage: take, hp: 0, ...slain };
        }
        // Conditional write: a concurrent kill invalidates this hit (rolls back).
        const applied = await tx.worldBoss.updateMany({
            where: { id: bossId, status: "ACTIVE" },
            data: { hp: newHp },
        });
        if (applied.count === 0)
            throw coded("Boss already slain.", "BOSS_GONE");
        return { damage: take, hp: newHp, slain: false };
    });
    emitTo("global", "boss:update", { id: bossId, hp: result.hp, status: result.slain ? "SLAIN" : "ACTIVE" });
    return result;
}
// Lair respawn (sweep): a slain lair stirs again LAIR_RESPAWN_MS after the
// killing blow. updatedAt is untouched once SLAIN (hits are rejected), so it
// doubles as the slain timestamp. The boss returns with a fresh event.
export async function respawnSlainLairs(now = Date.now()) {
    const due = await prisma.worldBoss.findMany({
        where: { status: "SLAIN", kind: { in: ["WORLD", "BLACKSMITH"] }, updatedAt: { lte: new Date(now - LAIR_RESPAWN_MS) } },
        select: { id: true, name: true, maxHp: true },
    });
    let respawned = 0;
    for (const b of due) {
        const claimed = await prisma.worldBoss.updateMany({
            where: { id: b.id, status: "SLAIN" },
            data: { status: "RESPAWNING" },
        });
        if (claimed.count === 0)
            continue;
        await prisma.$transaction(async (tx) => {
            const event = await tx.worldEvent.create({
                data: {
                    kind: "boss-lair",
                    name: b.name,
                    startsAt: new Date(now),
                    endsAt: new Date(now + 365 * 24 * 3_600_000),
                    payload: {},
                },
            });
            await tx.worldBoss.update({
                where: { id: b.id },
                data: { status: "ACTIVE", hp: b.maxHp, eventId: event.id },
            });
        });
        respawned++;
    }
    return { respawned };
}
// Weekly boss spawn (cron). Spawns at most one ACTIVE boss; never duplicates.
export async function ensureBoss(now = Date.now()) {
    const active = await prisma.worldBoss.findFirst({ where: { status: "ACTIVE" } });
    if (active)
        return { spawned: false };
    const last = await prisma.worldBoss.findFirst({ orderBy: { createdAt: "desc" } });
    if (last && now - last.createdAt.getTime() < 7 * 24 * 3_600_000)
        return { spawned: false };
    await spawnBossEvent("World Boss Invasion", 7 * 24 * 3_600_000, now);
    return { spawned: true };
}
export async function spawnBossEvent(name, durationMs, now = Date.now()) {
    const players = await prisma.player.count();
    const maxHp = 3000 + players * 500;
    const event = await prisma.worldEvent.create({
        data: {
            kind: "boss",
            name,
            startsAt: new Date(now),
            endsAt: new Date(now + durationMs),
            payload: {},
        },
    });
    const boss = await prisma.worldBoss.create({ data: { eventId: event.id, name: "Ancient Wyrm", hp: maxHp, maxHp, status: "ACTIVE" } });
    emitTo("global", "boss:spawned", { name: "Ancient Wyrm", maxHp });
    return { event, boss };
}
//# sourceMappingURL=service.js.map