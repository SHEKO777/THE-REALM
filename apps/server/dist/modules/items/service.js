import { prisma } from "../../app.js";
import { getItemDef } from "../../game/items/config.js";
import { getRecipeDef, isRecipeId } from "../../game/crafting/recipes.js";
import { spendResourcesAtomic } from "../economy/service.js";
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
// Single authoritative source for equipment power (rankings + display).
// Hero-worn gear is EXCLUDED: it empowers battles through command bonuses
// (game/heroes/command.ts), and counting it here too would double-count it.
export async function equipmentBonuses(playerIds) {
    const rows = await prisma.inventoryItem.findMany({ where: { playerId: { in: playerIds }, equipped: true, equippedHeroId: null, locked: false } });
    const out = new Map();
    for (const row of rows) {
        try {
            out.set(row.playerId, (out.get(row.playerId) ?? 0) + getItemDef(row.itemId).power);
        }
        catch {
            continue;
        }
    }
    return out;
}
export async function getInventory(userId) {
    const player = await playerOf(userId);
    const rows = await prisma.inventoryItem.findMany({ where: { playerId: player.id }, orderBy: { createdAt: "asc" } });
    return rows.map((r) => ({ id: r.id, itemId: r.itemId, equipped: r.equipped, locked: r.locked, equippedHeroId: r.equippedHeroId }));
}
export async function craft(userId, itemId) {
    let def;
    try {
        def = getItemDef(itemId);
    }
    catch {
        throw coded("Unknown item.", "VALIDATION");
    }
    const player = await playerOf(userId);
    // Boss-tier gear needs its Blacksmith's secret: the kill grants every
    // contributor a persistent unlock, checked here inside the same transaction
    // that spends the materials, so validation and deduction are atomic.
    if (isRecipeId(itemId)) {
        const unlock = await prisma.recipeUnlock.findUnique({
            where: { playerId_recipeId: { playerId: player.id, recipeId: itemId } },
        });
        if (!unlock) {
            const recipe = getRecipeDef(itemId);
            throw coded(`Locked recipe — ${recipe.smithName} must fall first.`, "RECIPE_LOCKED");
        }
    }
    return prisma.$transaction(async (tx) => {
        await spendResourcesAtomic(player.id, def.cost, tx);
        const row = await tx.inventoryItem.create({ data: { playerId: player.id, itemId } });
        await tx.gameEventLog.create({
            data: { playerId: player.id, actorType: "USER", eventType: "item.crafted", payload: { itemId } },
        });
        return { id: row.id, itemId };
    });
}
export async function equip(userId, inventoryItemId, heroId) {
    const player = await playerOf(userId);
    return prisma.$transaction(async (tx) => {
        const row = await tx.inventoryItem.findUnique({ where: { id: inventoryItemId } });
        if (!row || row.playerId !== player.id)
            throw coded("Item not found.", "NO_ITEM");
        if (row.locked)
            throw coded("Item is in escrow.", "ITEM_LOCKED");
        // Hero gear must belong to a live hero of the same ruler.
        let wearer = null;
        if (heroId !== undefined && heroId !== null) {
            const hero = await tx.hero.findUnique({ where: { id: heroId } });
            if (!hero || hero.playerId !== player.id)
                throw coded("Hero not found.", "NO_HERO");
            if (hero.status !== "ACTIVE")
                throw coded("That hero cannot bear arms.", "HERO_UNAVAILABLE");
            wearer = hero.id;
        }
        const def = getItemDef(row.itemId);
        // One equipped item per slot per wearer: clear the wearer's slot first.
        // The slot match runs per wearer, so the ruler's sword never unseats a
        // hero's bow and a hero can never wear two helmets.
        const siblings = await tx.inventoryItem.findMany({
            where: wearer ? { playerId: player.id, equipped: true, equippedHeroId: wearer } : { playerId: player.id, equipped: true, equippedHeroId: null },
        });
        for (const s of siblings) {
            try {
                if (getItemDef(s.itemId).slot === def.slot) {
                    await tx.inventoryItem.update({ where: { id: s.id }, data: { equipped: false, equippedHeroId: null } });
                }
            }
            catch {
                continue;
            }
        }
        await tx.inventoryItem.update({ where: { id: row.id }, data: { equipped: true, equippedHeroId: wearer } });
        return { id: row.id, itemId: row.itemId, equipped: true, equippedHeroId: wearer };
    });
}
export async function unequip(userId, inventoryItemId) {
    const player = await playerOf(userId);
    const updated = await prisma.inventoryItem.updateMany({
        where: { id: inventoryItemId, playerId: player.id },
        data: { equipped: false, equippedHeroId: null },
    });
    if (updated.count === 0)
        throw coded("Item not found.", "NO_ITEM");
    return { id: inventoryItemId, equipped: false };
}
// Inventory plus per-item-type counts of what is actually usable right now
// (unlocked and not equipped). Drives the recruitment equipment gate UI.
export async function getInventoryWithCounts(userId) {
    const player = await playerOf(userId);
    const rows = await prisma.inventoryItem.findMany({
        where: { playerId: player.id },
        orderBy: { createdAt: "asc" },
    });
    const counts = {};
    for (const r of rows) {
        if (r.locked || r.equipped)
            continue;
        counts[r.itemId] = (counts[r.itemId] ?? 0) + 1;
    }
    return {
        items: rows.map((r) => ({ id: r.id, itemId: r.itemId, equipped: r.equipped, locked: r.locked, equippedHeroId: r.equippedHeroId })),
        counts,
    };
}
// Phase 16 equipment gate: consume `ceil(count / per)` of each required item
// BEFORE any unit is raised. Race-safe by construction — the caller passes the
// surrounding transaction, and every delete is conditional on the row still
// being unlocked/unequipped, so a concurrent market escrow can never be
// double-spent. A short count aborts the whole transaction.
export async function consumeRecruitmentMaterials(tx, playerId, requirements, count, unitType) {
    const consumed = {};
    for (const req of requirements) {
        const needed = Math.ceil(count / req.per);
        if (needed <= 0)
            continue;
        const rows = await tx.inventoryItem.findMany({
            where: { playerId, itemId: req.itemId, locked: false, equipped: false },
            select: { id: true },
            orderBy: { createdAt: "asc" },
            take: needed,
        });
        if (rows.length < needed) {
            throw coded(`Recruiting ${unitType} needs ${needed}× ${req.itemId} (you have ${rows.length}). Craft them first.`, "INSUFFICIENT_EQUIPMENT");
        }
        const deleted = await tx.inventoryItem.deleteMany({
            where: { id: { in: rows.map((r) => r.id) }, locked: false, equipped: false },
        });
        if (deleted.count < needed) {
            throw coded("Your inventory changed while recruiting. Try again.", "INSUFFICIENT_EQUIPMENT");
        }
        consumed[req.itemId] = needed;
    }
    return { consumed };
}
//# sourceMappingURL=service.js.map