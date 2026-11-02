import { prisma } from "../../app.js";
import { ACHIEVEMENT_DEFS, QUEST_DEFS, utcDateKey } from "../../game/quests/config.js";
import { applyXpGain } from "../../game/progression/xp.js";
import { powerFor, statsForLevel } from "../../game/progression/power.js";
import { applyLevelUpRewards } from "../economy/service.js";
function coded(message, code) {
    const err = new Error(message);
    err.code = code;
    return err;
}
// Record a gameplay event toward quests/achievements. Called from claim,
// collect, build, recruit, and battle resolution. Never throws for missing
// player (progression is auxiliary, must not break gameplay).
export async function recordProgress(playerId, event, amount = 1, now = Date.now()) {
    const player = await prisma.player.findUnique({ where: { id: playerId } });
    if (!player)
        return;
    const dateKey = utcDateKey(now);
    await prisma.$transaction(async (tx) => {
        for (const def of QUEST_DEFS.filter((q) => q.event === event)) {
            const key = def.kind === "daily" ? dateKey : "";
            const row = await tx.questProgress.findUnique({
                where: { playerId_questId_dateKey: { playerId, questId: def.id, dateKey: key } },
            });
            if (!row) {
                // skipDuplicates: two events racing on the same quest must not throw —
                // the loser simply loses the increment, progress stays bounded at goal.
                await tx.questProgress.createMany({
                    data: { playerId, questId: def.id, dateKey: key, progress: Math.min(amount, def.goal) },
                    skipDuplicates: true,
                });
            }
            else if (!row.claimedAt && row.progress < def.goal) {
                await tx.questProgress.update({ where: { id: row.id }, data: { progress: Math.min(def.goal, row.progress + amount) } });
            }
        }
        // Achievement checks read fresh counts.
        const [tiles, buildings, troops] = await Promise.all([
            tx.tile.count({ where: { ownerPlayerId: playerId } }),
            tx.territoryBuilding.count({ where: { tile: { ownerPlayerId: playerId } } }),
            tx.armyUnit.aggregate({ _sum: { count: true }, where: { army: { playerId } } }).then((r) => r._sum.count ?? 0),
        ]);
        // battle_win counts resolved-battle audit rows. Callers invoke recordProgress
        // after the battle tx commits, so the just-finished battle is included.
        const totalWins = await tx.gameEventLog.count({ where: { playerId, eventType: "battle.resolved" } });
        const metrics = { tiles, buildings, troops, battle_win: totalWins };
        for (const def of ACHIEVEMENT_DEFS) {
            if ((metrics[def.event] ?? 0) < def.goal)
                continue;
            // Idempotent by unique row. `skipDuplicates` is load-bearing, not just
            // convenience: catching a P2002 from `create` would abort the whole
            // Postgres transaction, so every LATER statement here — including the
            // next achievement's insert — would fail with 25P02 and break battle
            // resolution for any ruler crossing two thresholds (e.g. a first win
            // while owning 10+ regions). skipDuplicates never errors, and `count`
            // still tells us whether THIS call is the one that granted the row, so
            // the gems below are granted exactly once.
            const created = await tx.playerAchievement.createMany({
                data: { playerId, achievementId: def.id },
                skipDuplicates: true,
            });
            if (created.count === 1) {
                const gems = await tx.playerResource.findUnique({ where: { playerId_type: { playerId, type: "gems" } } });
                if (gems) {
                    await tx.playerResource.update({ where: { id: gems.id }, data: { amount: { increment: def.gems } } });
                    await tx.gameEventLog.create({
                        data: {
                            playerId, actorType: "SYSTEM", eventType: "economy.grant",
                            payload: { reason: "achievement", achievement: def.id, gems: def.gems },
                        },
                    });
                }
            }
        }
    });
}
export async function listQuests(userId, now = Date.now()) {
    const player = await prisma.player.findUnique({ where: { userId } });
    if (!player)
        throw coded("No character yet.", "NO_PLAYER");
    const dateKey = utcDateKey(now);
    const rows = await prisma.questProgress.findMany({ where: { playerId: player.id } });
    const byKey = new Map(rows.map((r) => [`${r.questId}|${r.dateKey}`, r]));
    const quests = QUEST_DEFS.map((def) => {
        const key = def.kind === "daily" ? dateKey : "";
        const row = byKey.get(`${def.id}|${key}`) ?? null;
        return {
            id: row?.id ?? null,
            questId: def.id,
            kind: def.kind,
            name: def.name,
            description: def.description,
            goal: def.goal,
            xp: def.xp,
            progress: row?.progress ?? 0,
            completed: (row?.progress ?? 0) >= def.goal,
            claimed: !!row?.claimedAt,
        };
    });
    const achievements = await prisma.playerAchievement.findMany({ where: { playerId: player.id } });
    const unlocked = new Set(achievements.map((a) => a.achievementId));
    return {
        quests,
        achievements: ACHIEVEMENT_DEFS.map((d) => ({ ...d, unlocked: unlocked.has(d.id) })),
    };
}
export async function claimQuestReward(userId, progressId, now = Date.now()) {
    return prisma.$transaction(async (tx) => {
        const player = await tx.player.findUnique({ where: { userId } });
        if (!player)
            throw coded("No character yet.", "NO_PLAYER");
        const row = await tx.questProgress.findUnique({ where: { id: progressId } });
        if (!row || row.playerId !== player.id)
            throw coded("Quest not found.", "NOT_FOUND");
        const def = QUEST_DEFS.find((q) => q.id === row.questId);
        if (!def)
            throw coded("Unknown quest.", "NOT_FOUND");
        if (row.progress < def.goal)
            throw coded("Quest not completed.", "NOT_COMPLETE");
        if (row.claimedAt)
            throw coded("Reward already claimed.", "ALREADY_CLAIMED_REWARD");
        // Mark claimed first (conditional: double-claim loses the race here).
        const marked = await tx.questProgress.updateMany({
            where: { id: row.id, claimedAt: null },
            data: { claimedAt: new Date(now) },
        });
        if (marked.count === 0)
            throw coded("Reward already claimed.", "ALREADY_CLAIMED_REWARD");
        // Grant XP with carry-over + refresh stats (same math as progression).
        const next = applyXpGain(player.level, player.xp, def.xp);
        await tx.player.update({ where: { id: player.id }, data: { level: next.level, xp: next.xp } });
        const stats = statsForLevel(player.classId, next.level);
        await tx.playerStats.update({
            where: { playerId: player.id },
            data: { attack: stats.attack, defense: stats.defense, vitality: stats.vitality, power: powerFor(player.classId, next.level) },
        });
        await tx.gameEventLog.create({
            data: {
                playerId: player.id, actorType: "USER", eventType: "quest.claimed",
                payload: { questId: def.id, xp: def.xp },
            },
        });
        // Level-up gem rewards via the existing idempotent path (outside this tx
        // to avoid nesting; safe to retry: unique reward rows deduplicate).
        const levelsGained = next.level - player.level;
        return { questId: def.id, xp: def.xp, level: next.level, levelsGained };
    }).then(async (result) => {
        if (result.levelsGained > 0) {
            const p = await prisma.player.findUniqueOrThrow({ where: { userId } });
            await applyLevelUpRewards(p.id);
        }
        return result;
    });
}
//# sourceMappingURL=service.js.map