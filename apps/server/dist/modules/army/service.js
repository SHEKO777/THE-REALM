import { prisma } from "../../app.js";
import { ARMY_BASE_CAPACITY, DESERT_EVERY_MS, FAMINE_POWER_MULT, STARVE_GRACE_MS, STARVE_POWER_MULT, UNIT_IDS, armyStats, getUnitDef, weakestFirst, } from "../../game/army/config.js";
import { getBuildingModifiers } from "../buildings/service.js";
import { spendResourcesAtomic } from "../economy/service.js";
import { consumeRecruitmentMaterials } from "../items/service.js";
import { archetypeModifiers, getArchetype, normalizeArchetype } from "../../game/rulers/archetypes.js";
import { recordProgress } from "../quests/service.js";
import { gameConfig } from "../../game/config.js";
import { devResourcesEnabled } from "../../config/devResources.js";
function coded(message, code) {
    const err = new Error(message);
    err.code = code;
    return err;
}
const dec = (v) => Number(v);
const round6 = (n) => Math.round(n * 1_000_000) / 1_000_000;
export function powerMultFor(starvingSince, now = Date.now()) {
    if (!starvingSince)
        return 1;
    return now - starvingSince.getTime() > STARVE_GRACE_MS ? FAMINE_POWER_MULT : STARVE_POWER_MULT;
}
export function upkeepStatusFor(starvingSince, now = Date.now()) {
    if (!starvingSince)
        return "OK";
    return now - starvingSince.getTime() > STARVE_GRACE_MS ? "STARVING" : "WARNING";
}
// Phase 17: a ruler's seat. Armies are created lazily, so a new garrison is
// stood on the capital at creation; readers fall back to the capital for rows
// that predate the column rather than writing during a read.
export async function capitalOf(tx, playerId) {
    return tx.tile.findFirst({
        where: { ownerPlayerId: playerId, isCapital: true },
        select: { x: true, y: true },
    });
}
async function ensureArmy(tx, playerId, now) {
    let army = await tx.army.findUnique({ where: { playerId }, include: { units: true } });
    if (!army) {
        const cap = await capitalOf(tx, playerId);
        army = await tx.army.create({
            data: {
                playerId,
                lastUpkeepAt: new Date(now),
                locationX: cap?.x ?? null,
                locationY: cap?.y ?? null,
            },
            include: { units: true },
        });
    }
    return army;
}
function compositionOf(units) {
    const out = {};
    for (const u of units) {
        if (u.isMercenary)
            continue; // mercenaries are settled separately
        out[u.type] = (out[u.type] ?? 0) + u.count;
    }
    return out;
}
function mercenaryCompositionOf(units) {
    const out = {};
    for (const u of units) {
        if (!u.isMercenary)
            continue;
        out[u.type] = (out[u.type] ?? 0) + u.count;
    }
    return out;
}
export function totalComposition(units) {
    const out = {};
    for (const u of units)
        out[u.type] = (out[u.type] ?? 0) + u.count;
    return out;
}
// Lazily settles food + gold upkeep from timestamps. Called on every army
// read/write and before combat resolution. Idempotent per timestamp:
// repeated settles without time passing change nothing.
export async function settleUpkeep(playerId, now = Date.now()) {
    return prisma.$transaction(async (tx) => settleUpkeepInTx(tx, playerId, now));
}
// Tx-client variant for composition inside larger transactions (e.g. combat).
export async function settleUpkeepInTx(tx, playerId, now = Date.now()) {
    const player = await tx.player.findUnique({ where: { id: playerId }, include: { resources: true } });
    if (!player)
        throw coded("No character yet.", "NO_PLAYER");
    const army = await ensureArmy(tx, playerId, now);
    const raised = compositionOf(army.units);
    const mercs = mercenaryCompositionOf(army.units);
    const mods = archetypeModifiers(player.classId);
    const foodUpkeep = (armyStats(raised).upkeepFoodPerHour + armyStats(mercs).upkeepFoodPerHour) * mods.upkeepMult;
    // Both raised troops and mercenaries owe gold; the mercenary ledger only
    // decides *when* the contract lapses, not who pays upkeep.
    const goldUpkeep = (armyStats(raised).upkeepGoldPerHour + armyStats(mercs).upkeepGoldPerHour) * mods.upkeepMult;
    const elapsedHours = Math.max(0, now - army.lastUpkeepAt.getTime()) / 3_600_000;
    const owedFood = round6(foodUpkeep * elapsedHours);
    const owedGold = round6(goldUpkeep * elapsedHours);
    const food = player.resources.find((r) => r.type === "food");
    const gold = player.resources.find((r) => r.type === "gold");
    if (!food || !gold)
        throw coded("Economy not initialized.", "NO_ECONOMY");
    let starvingSince = army.starvingSince;
    const due = owedFood + owedGold;
    // Local development: feed and pay the host without touching persisted
    // balances. Advancing lastUpkeepAt prevents a backlog when the mode is
    // switched off again, and clearing the famine state prevents desertion.
    if (devResourcesEnabled()) {
        if (due > 0 || army.starvingSince) {
            await tx.army.update({
                where: { id: army.id },
                data: { lastUpkeepAt: new Date(now), starvingSince: null },
            });
        }
        return { deserted: {}, starvingSince: null };
    }
    // Can the treasury cover this period at all?
    const covered = dec(food.amount) >= owedFood - 1e-9 && dec(gold.amount) >= owedGold - 1e-9;
    // Recovery requires food actually in the granary — a zero bill is not "fed".
    const fed = covered && dec(food.amount) > 0;
    if (due > 0) {
        // Food first (it is what causes desertion), then gold.
        if (dec(food.amount) >= owedFood - 1e-9) {
            await tx.playerResource.update({ where: { id: food.id }, data: { amount: round6(dec(food.amount) - owedFood) } });
        }
        else {
            await tx.playerResource.update({ where: { id: food.id }, data: { amount: 0 } });
        }
        await tx.playerResource.update({
            where: { id: gold.id },
            data: { amount: round6(Math.max(0, dec(gold.amount) - owedGold)) },
        });
        if (!covered && !starvingSince)
            starvingSince = new Date(now);
        // Fed and covered: the famine is over and the penalty lifts.
        if (fed)
            starvingSince = null;
        await tx.army.update({
            where: { id: army.id },
            data: { lastUpkeepAt: new Date(now), starvingSince },
        });
    }
    else if (starvingSince && fed) {
        // Nothing is owed this instant and the granary has food again: recover
        // without waiting for another upkeep period to elapse.
        starvingSince = null;
        await tx.army.update({ where: { id: army.id }, data: { starvingSince: null } });
    }
    // Desertion: weakest units leave after the grace period.
    let deserted = {};
    const current = starvingSince ?? army.starvingSince;
    if (current && now - current.getTime() > STARVE_GRACE_MS) {
        const since = army.lastDesertionAt && army.lastDesertionAt > current ? army.lastDesertionAt : current;
        const effectiveStart = Math.max(since.getTime(), current.getTime() + STARVE_GRACE_MS);
        const periods = Math.floor((now - effectiveStart) / DESERT_EVERY_MS);
        const fresh = await tx.armyUnit.findMany({ where: { armyId: army.id, isMercenary: false } });
        const total = fresh.reduce((s, u) => s + u.count, 0);
        if (periods > 0 && total > 0) {
            let remaining = periods;
            deserted = {};
            for (const type of weakestFirst(fresh.map((u) => u.type))) {
                if (remaining <= 0)
                    break;
                const row = fresh.find((u) => u.type === type);
                const loss = Math.min(row.count, remaining);
                if (loss <= 0)
                    continue;
                await tx.armyUnit.update({ where: { id: row.id }, data: { count: row.count - loss } });
                deserted[type] = loss;
                remaining -= loss;
            }
            await tx.army.update({ where: { id: army.id }, data: { lastDesertionAt: new Date(now) } });
            await tx.gameEventLog.create({
                data: {
                    playerId,
                    actorType: "SYSTEM",
                    eventType: "army.deserted",
                    payload: { deserted },
                },
            });
        }
    }
    return { deserted, starvingSince };
}
export async function getArmy(userId, now = Date.now()) {
    const player = await prisma.player.findUnique({ where: { userId } });
    if (!player)
        throw coded("No character yet.", "NO_PLAYER");
    await settleUpkeep(player.id, now);
    const army = await prisma.army.findUnique({ where: { playerId: player.id }, include: { units: true } });
    const mods = await getBuildingModifiers(player.id);
    const arch = archetypeModifiers(player.classId);
    const capacity = Math.max(1, ARMY_BASE_CAPACITY + mods.capacity + arch.armyCapacityBonus);
    const raised = compositionOf(army?.units ?? []);
    const total = totalComposition(army?.units ?? []);
    const stats = armyStats(total);
    const contracts = await prisma.mercenaryContract.findMany({
        where: { playerId: player.id, status: "ACTIVE" },
        orderBy: { hiredAt: "desc" },
    });
    const inventory = await prisma.inventoryItem.groupBy({
        by: ["itemId"],
        where: { playerId: player.id, locked: false, equipped: false },
        _count: { _all: true },
    });
    const have = new Map(inventory.map((r) => [r.itemId, r._count._all]));
    // Phase 17: where this garrison stands, so the map can draw it. Legacy rows
    // (created before the column existed) read as "at the capital".
    const location = army?.locationX != null && army?.locationY != null
        ? { x: army.locationX, y: army.locationY }
        : await capitalOf(prisma, player.id);
    // Phase 19: commanding hero, so the UI can show who leads this host.
    const commander = army?.commanderHeroId
        ? await prisma.hero.findUnique({ where: { id: army.commanderHeroId }, select: { id: true, name: true, level: true } })
        : null;
    return {
        location,
        commander: commander ? { heroId: commander.id, name: commander.name, level: commander.level } : null,
        units: army?.units
            .filter((u) => !u.isMercenary && u.count > 0)
            .map((u) => ({ type: u.type, count: u.count })) ?? [],
        mercenaryUnits: army?.units
            .filter((u) => u.isMercenary && u.count > 0)
            .map((u) => ({
            type: u.type,
            count: u.count,
            expiresAt: u.contractExpiresAt ? u.contractExpiresAt.toISOString() : null,
        })) ?? [],
        contracts: contracts.map((c) => ({
            id: c.id,
            unitType: c.unitType,
            count: c.count,
            hireCost: c.hireCost,
            hiredAt: c.hiredAt.toISOString(),
            expiresAt: c.expiresAt.toISOString(),
        })),
        capacity,
        used: stats.count,
        attack: stats.attack,
        defense: stats.defense,
        upkeepFoodPerHour: stats.upkeepFoodPerHour * arch.upkeepMult,
        upkeepGoldPerHour: stats.upkeepGoldPerHour * arch.upkeepMult,
        marchSpeed: stats.speed * arch.marchSpeedMult,
        powerMult: powerMultFor(army?.starvingSince ?? null, now),
        status: upkeepStatusFor(army?.starvingSince ?? null, now),
        // Phase 16: mercenary terms, exposed so the client never hard-codes them.
        mercenaryPolicy: {
            contractHours: gameConfig.mercenaries.contractHours,
            hireFeeMultiplier: gameConfig.mercenaries.hireFeeMultiplier,
            capacityShare: gameConfig.mercenaries.capacityShare,
        },
        archetype: {
            id: player.classId,
            name: getArchetype(normalizeArchetype(player.classId)).name,
            armyAttackMult: arch.armyAttackMult,
            armyDefenseMult: arch.armyDefenseMult,
            armyCapacityBonus: arch.armyCapacityBonus,
            upkeepMult: arch.upkeepMult,
            marchSpeedMult: arch.marchSpeedMult,
        },
        raised,
        // Everything a ruler needs to decide what to craft and what to recruit.
        roster: UNIT_IDS.map((id) => {
            const def = getUnitDef(id);
            const requirements = def.equipment.map((e) => {
                const owned = have.get(e.itemId) ?? 0;
                return {
                    itemId: e.itemId,
                    per: e.per,
                    neededForOne: Math.ceil(1 / e.per),
                    owned,
                    missing: Math.max(0, Math.ceil(1 / e.per) - owned),
                };
            });
            return {
                type: def.id,
                name: def.name,
                description: def.description,
                role: def.role,
                attack: def.attack,
                defense: def.defense,
                speed: def.speed,
                cost: def.cost,
                upkeepFoodPerHour: def.upkeepFoodPerHour,
                upkeepGoldPerHour: def.upkeepGoldPerHour,
                requirements,
                canRecruit: requirements.every((r) => r.missing === 0),
            };
        }),
    };
}
export async function recruit(userId, type, count, now = Date.now()) {
    const def = getUnitDef(type);
    if (!Number.isInteger(count) || count < 1 || count > 100)
        throw coded("Count must be 1-100.", "VALIDATION");
    const player = await prisma.player.findUnique({ where: { userId } });
    if (!player)
        throw coded("No character yet.", "NO_PLAYER");
    await settleUpkeep(player.id, now);
    const result = await prisma.$transaction(async (tx) => {
        const army = await ensureArmy(tx, player.id, now);
        const raisedUnits = army.units.filter((u) => !u.isMercenary);
        const current = raisedUnits.reduce((s, u) => s + u.count, 0);
        const mods = await getBuildingModifiers(player.id, tx);
        const arch = archetypeModifiers(player.classId);
        const capacity = Math.max(1, ARMY_BASE_CAPACITY + mods.capacity + arch.armyCapacityBonus);
        if (current + count > capacity)
            throw coded("Army at capacity. Build barracks.", "CAPACITY");
        // Equipment gate: crafted items are consumed before any unit is raised.
        await consumeRecruitmentMaterials(tx, player.id, def.equipment, count, type);
        await spendResourcesAtomic(player.id, { gold: def.cost.gold * count, food: def.cost.food * count, wood: def.cost.wood * count }, tx);
        const existing = army.units.find((u) => u.type === type && !u.isMercenary);
        if (existing) {
            await tx.armyUnit.update({ where: { id: existing.id }, data: { count: existing.count + count } });
        }
        else {
            await tx.armyUnit.create({ data: { armyId: army.id, type, count, isMercenary: false } });
        }
        await tx.gameEventLog.create({
            data: {
                playerId: player.id,
                actorType: "USER",
                eventType: "army.recruited",
                payload: { type, count },
            },
        });
        return { type, count, playerId: player.id };
    });
    const { playerId, ...rest } = result;
    await recordProgress(playerId, "recruit", count);
    return rest;
}
// Gold-hired mercenaries. No equipment needed, but the hire fee is steep and
// the contract expires (units are swept by the mercenary worker).
export async function hireMercenaries(userId, type, count, now = Date.now()) {
    const def = getUnitDef(type);
    if (!Number.isInteger(count) || count < 1 || count > 50)
        throw coded("Count must be 1-50.", "VALIDATION");
    const player = await prisma.player.findUnique({ where: { userId } });
    if (!player)
        throw coded("No character yet.", "NO_PLAYER");
    await settleUpkeep(player.id, now);
    const feeEach = Math.ceil(def.cost.gold * gameConfig.mercenaries.hireFeeMultiplier);
    return prisma.$transaction(async (tx) => {
        const army = await ensureArmy(tx, player.id, now);
        const used = army.units.reduce((s, u) => s + u.count, 0);
        const mods = await getBuildingModifiers(player.id, tx);
        const arch = archetypeModifiers(player.classId);
        const capacity = Math.max(1, ARMY_BASE_CAPACITY + mods.capacity + arch.armyCapacityBonus);
        if (used + count > capacity)
            throw coded("Army at capacity. Build barracks.", "CAPACITY");
        await spendResourcesAtomic(player.id, { gold: feeEach * count }, tx);
        const existing = army.units.find((u) => u.type === type && u.isMercenary);
        const base = existing?.contractExpiresAt && existing.contractExpiresAt.getTime() > now ? existing.contractExpiresAt.getTime() : now;
        const expiresAt = new Date(base + gameConfig.mercenaries.contractHours * 3_600_000);
        if (existing) {
            await tx.armyUnit.update({ where: { id: existing.id }, data: { count: existing.count + count, contractExpiresAt: expiresAt } });
        }
        else {
            await tx.armyUnit.create({ data: { armyId: army.id, type, count, isMercenary: true, contractExpiresAt: expiresAt } });
        }
        const contract = await tx.mercenaryContract.create({
            data: {
                playerId: player.id,
                unitType: type,
                count,
                hireCost: feeEach * count,
                hiredAt: new Date(now),
                expiresAt,
            },
        });
        await tx.gameEventLog.create({
            data: {
                playerId: player.id,
                actorType: "USER",
                eventType: "mercenaries.hired",
                payload: { type, count, hireCost: feeEach * count, contractId: contract.id, expiresAt: expiresAt.toISOString() },
            },
        });
        return { contractId: contract.id, type, count, hireCost: feeEach * count, expiresAt: expiresAt.toISOString() };
    });
}
// Sweep expired mercenary contracts. Conditional ACTIVE -> DISBANDED makes the
// sweep exactly-once even with overlapping workers.
export async function disbandExpiredMercenaries(now = Date.now()) {
    const due = await prisma.mercenaryContract.findMany({
        where: { status: "ACTIVE", expiresAt: { lte: new Date(now) } },
        take: 50,
    });
    let disbanded = 0;
    for (const contract of due) {
        await prisma.$transaction(async (tx) => {
            const claimed = await tx.mercenaryContract.updateMany({
                where: { id: contract.id, status: "ACTIVE" },
                data: { status: "DISBANDED", disbandedAt: new Date(now) },
            });
            if (claimed.count === 0)
                return;
            const army = await tx.army.findUnique({ where: { playerId: contract.playerId }, include: { units: true } });
            const row = army?.units.find((u) => u.type === contract.unitType && u.isMercenary);
            if (row) {
                const loss = Math.min(row.count, contract.count);
                await tx.armyUnit.update({ where: { id: row.id }, data: { count: row.count - loss } });
            }
            await tx.gameEventLog.create({
                data: {
                    playerId: contract.playerId,
                    actorType: "SYSTEM",
                    eventType: "mercenaries.disbanded",
                    payload: { contractId: contract.id, unitType: contract.unitType, count: contract.count },
                },
            });
            disbanded++;
        });
    }
    return { disbanded };
}
//# sourceMappingURL=service.js.map