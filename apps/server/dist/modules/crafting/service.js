import { prisma } from "../../app.js";
import { getItemDef } from "../../game/items/config.js";
import { RECIPE_IDS, getRecipeDef, isRecipeId } from "../../game/crafting/recipes.js";
import { dispatchCaravanInTx } from "../caravan/service.js";
import { devResourcesEnabled } from "../../config/devResources.js";
function coded(message, code) {
    const err = new Error(message);
    err.code = code;
    return err;
}
async function playerOf(userId) {
    const player = await prisma.player.findUnique({ where: { userId } });
    if (!player)
        throw coded("No character yet.", "NO_PLAYER");
    return player;
}
/**
 * Commission boss-tier gear: validate the unlock and the purse, deduct the
 * materials, create the job, and dispatch the laden caravan to the smith —
 * all atomically. The job starts only when the caravan lands (its own sweep);
 * if the wagons never arrive, the job fails instead of conjuring the item.
 */
export async function startCraftingJob(userId, recipeId, blacksmithId, now = Date.now()) {
    if (!isRecipeId(recipeId))
        throw coded("Unknown recipe.", "VALIDATION");
    const recipe = getRecipeDef(recipeId);
    const def = getItemDef(recipeId);
    const player = await playerOf(userId);
    const smith = await prisma.worldBoss.findUnique({ where: { id: blacksmithId } });
    if (!smith || smith.kind !== "BLACKSMITH" || smith.status !== "ACTIVE") {
        throw coded("That smith is not at work.", "NO_SMITH");
    }
    if (smith.recipeId !== recipeId || smith.x === null || smith.y === null) {
        throw coded("That smith does not know this work.", "WRONG_SMITH");
    }
    // Plain values: property narrowing does not survive the tx closure below.
    const destX = smith.x;
    const destY = smith.y;
    const smithId = smith.id;
    const unlock = await prisma.recipeUnlock.findUnique({
        where: { playerId_recipeId: { playerId: player.id, recipeId } },
    });
    if (!unlock)
        throw coded(`Locked recipe — ${recipe.smithName} must fall first.`, "RECIPE_LOCKED");
    return prisma.$transaction(async (tx) => {
        // Validate the purse inside the tx (read-only); the caravan dispatch
        // below performs the single, atomic deduction into its cargo.
        const rows = await tx.playerResource.findMany({ where: { playerId: player.id } });
        const byType = new Map(rows.map((r) => [r.type, r]));
        const materials = {};
        const devInfinite = devResourcesEnabled();
        for (const [type, cost] of Object.entries(def.cost)) {
            const row = byType.get(type);
            if (!devInfinite && (!row || Number(row.amount) < (cost ?? 0) - 1e-9)) {
                throw coded(`Insufficient ${type}.`, "INSUFFICIENT");
            }
            materials[type] = cost ?? 0;
        }
        const job = await tx.craftingJob.create({
            data: { playerId: player.id, recipeId, blacksmithId: smithId, status: "AWAITING_DELIVERY", materials },
        });
        // The caravan carries the deducted materials in the SAME transaction, so
        // the job, the deduction and the wagons commit or roll back together.
        const dispatch = await dispatchCaravanInTx(tx, userId, {
            toX: destX,
            toY: destY,
            cargo: { gold: 0, resources: materials, items: [] },
            escort: false,
            kind: "CRAFT_DELIVERY",
            missionType: "CRAFT_DELIVERY",
            missionId: job.id,
        }, now);
        await tx.craftingJob.update({ where: { id: job.id }, data: { caravanId: dispatch.id } });
        return { jobId: job.id, caravanId: dispatch.id, arrivesAt: dispatch.arrivesAt };
    });
}
export async function listRecipes(userId) {
    const player = await playerOf(userId);
    const unlocks = await prisma.recipeUnlock.findMany({ where: { playerId: player.id }, select: { recipeId: true } });
    const has = new Set(unlocks.map((u) => u.recipeId));
    return RECIPE_IDS.map((id) => {
        const recipe = getRecipeDef(id);
        const item = getItemDef(id);
        return {
            id,
            name: recipe.name,
            description: recipe.description,
            smithName: recipe.smithName,
            craftMs: recipe.craftMs,
            cost: item.cost,
            power: item.power,
            slot: item.slot,
            unlocked: has.has(id),
        };
    });
}
export async function listCraftingJobs(userId) {
    const player = await playerOf(userId);
    const rows = await prisma.craftingJob.findMany({
        where: { playerId: player.id },
        orderBy: { createdAt: "desc" },
        take: 50,
    });
    return rows.map((j) => ({
        id: j.id,
        recipeId: j.recipeId,
        blacksmithId: j.blacksmithId,
        status: j.status,
        materials: j.materials,
        caravanId: j.caravanId,
        completesAt: j.completesAt,
        collectedAt: j.collectedAt,
        createdAt: j.createdAt,
    }));
}
/**
 * Start jobs whose delivery wagons have landed. Conditional claim per job, so
 * sweeps never start the same job twice. Material rows ride locked in cargo
 * and are consumed here, at the anvil, not at dispatch.
 */
export async function resolveDueCrafting(now = Date.now()) {
    const waiting = await prisma.craftingJob.findMany({
        where: { status: "AWAITING_DELIVERY", caravanId: { not: null } },
        select: { id: true, caravanId: true, recipeId: true },
    });
    let started = 0;
    let failed = 0;
    for (const job of waiting) {
        const caravan = await prisma.caravan.findUnique({ where: { id: job.caravanId } });
        if (!caravan)
            continue;
        if (caravan.status === "FAILED") {
            const done = await prisma.craftingJob.updateMany({
                where: { id: job.id, status: "AWAITING_DELIVERY" },
                data: { status: "FAILED" },
            });
            if (done.count > 0)
                failed++;
            continue;
        }
        if (caravan.status !== "ARRIVED")
            continue;
        const recipe = getRecipeDef(job.recipeId);
        const done = await prisma.craftingJob.updateMany({
            where: { id: job.id, status: "AWAITING_DELIVERY" },
            data: { status: "IN_PROGRESS", completesAt: new Date(now + recipe.craftMs) },
        });
        if (done.count > 0)
            started++;
    }
    return { started, failed };
}
/**
 * Collect a finished piece. Conditional COLLECTED write: retried collections
 * pay out exactly once, come what may.
 */
export async function collectCraftingJob(userId, jobId, now = Date.now()) {
    const player = await playerOf(userId);
    const job = await prisma.craftingJob.findUnique({ where: { id: jobId } });
    if (!job || job.playerId !== player.id)
        throw coded("Job not found.", "NOT_FOUND");
    if (job.status === "COLLECTED")
        throw coded("Already collected.", "ALREADY_COLLECTED");
    if (job.status !== "IN_PROGRESS" || !job.completesAt || job.completesAt.getTime() > now) {
        throw coded("The smith is still at work.", "NOT_READY");
    }
    return prisma.$transaction(async (tx) => {
        const claimed = await tx.craftingJob.updateMany({
            where: { id: jobId, status: "IN_PROGRESS" },
            data: { status: "COLLECTED", collectedAt: new Date(now) },
        });
        if (claimed.count === 0)
            throw coded("Already collected.", "ALREADY_COLLECTED");
        const row = await tx.inventoryItem.create({ data: { playerId: player.id, itemId: job.recipeId } });
        await tx.gameEventLog.create({
            data: {
                playerId: player.id,
                actorType: "USER",
                eventType: "item.crafted",
                payload: { itemId: job.recipeId, jobId },
            },
        });
        return { id: row.id, itemId: row.itemId };
    });
}
//# sourceMappingURL=service.js.map