import { prisma } from "../../app.js";
import { gameConfig } from "../../game/config.js";
import { claimCost } from "../../game/territory/claim.js";
import { checkClaimable } from "../../game/territory/validation.js";
import { inBounds } from "../../game/world/coords.js";
import { recordProgress } from "../quests/service.js";
function coded(message, code) {
    const err = new Error(message);
    err.code = code;
    return err;
}
const dec = (v) => Number(v);
// Amendment 5: EVERYTHING authoritative happens inside one transaction.
// The tx re-reads the tile, recounts territory, rechecks adjacency, recomputes
// cost, and uses conditional writes. Claim-info output is never trusted.
// NOTE: requiresLevel is kept in config but NOT enforced until P9 (no XP
// sources exist yet; enforcing now would brick claiming).
export async function claimTile(userId, x, y) {
    const result = await prisma.$transaction(async (tx) => {
        const player = await tx.player.findUnique({ where: { userId } });
        if (!player)
            throw coded("No character yet.", "NO_PLAYER");
        // P9: level gate active now that tutorial quests provide a real path to L2.
        if (player.level < gameConfig.claim.requiresLevel) {
            throw coded(`Reach level ${gameConfig.claim.requiresLevel} to claim territory.`, "LEVEL_LOCKED");
        }
        const world = await tx.world.findUnique({ where: { name: "main" } });
        if (!world)
            throw coded("World not seeded yet.", "NO_WORLD");
        if (!inBounds(world.size, x, y))
            throw coded("Coordinates outside world bounds.", "OUT_OF_BOUNDS");
        // Re-read target tile inside the tx (never trust pre-read state).
        const tile = await tx.tile.findUnique({ where: { worldId_x_y: { worldId: world.id, x, y } } });
        if (!tile)
            throw coded("Tile not found.", "NOT_FOUND");
        // Recount owned territory inside the tx (capital included).
        const ownedCount = await tx.tile.count({ where: { worldId: world.id, ownerPlayerId: player.id } });
        // Recheck adjacency from authoritative DB state.
        const ownedTiles = await tx.tile.findMany({
            where: { worldId: world.id, ownerPlayerId: player.id },
            select: { x: true, y: true },
        });
        const check = checkClaimable({
            terrain: tile.terrain,
            ownerPlayerId: tile.ownerPlayerId,
            requesterPlayerId: player.id,
            target: { x, y },
            ownedTiles,
        });
        if (!check.ok)
            throw coded(check.message, check.code);
        // Recompute cost on the server.
        const cost = claimCost(ownedCount);
        // Conditional tile claim: wins only if still unowned (race-safe).
        const claimed = await tx.tile.updateMany({
            where: { id: tile.id, ownerPlayerId: null },
            data: { ownerPlayerId: player.id },
        });
        if (claimed.count === 0)
            throw coded("This tile was just claimed.", "ALREADY_CLAIMED");
        // Conditional gold deduction: succeeds only if balance covers cost (double-spend safe).
        const paid = await tx.playerResource.updateMany({
            where: { playerId: player.id, type: "gold", amount: { gte: cost } },
            data: { amount: { decrement: cost } },
        });
        if (paid.count === 0)
            throw coded("Insufficient gold.", "INSUFFICIENT");
        // Authoritative audit record (no secrets, no balances).
        await tx.gameEventLog.create({
            data: {
                playerId: player.id,
                actorType: "USER",
                eventType: "world.claim",
                payload: { x, y, terrain: tile.terrain, cost, resource: "gold", territoryCountBefore: ownedCount },
            },
        });
        const goldRow = await tx.playerResource.findUniqueOrThrow({
            where: { playerId_type: { playerId: player.id, type: "gold" } },
        });
        return {
            playerId: player.id,
            tile: { x, y, terrain: tile.terrain, isCapital: false, owner: { displayName: player.displayName } },
            cost: { resource: "gold", amount: cost },
            balances: { gold: dec(goldRow.amount) },
            territoryCount: ownedCount + 1,
        };
    });
    const { playerId, ...rest } = result;
    await recordProgress(playerId, "claim");
    return rest;
}
// UI guidance only (amendment 6): may be cached, never authoritative.
// POST /claim revalidates everything from scratch.
export async function claimInfo(userId, x, y) {
    const player = await prisma.player.findUnique({ where: { userId } });
    if (!player)
        throw coded("No character yet.", "NO_PLAYER");
    const world = await prisma.world.findUnique({ where: { name: "main" } });
    if (!world)
        throw coded("World not seeded yet.", "NO_WORLD");
    if (player.level < gameConfig.claim.requiresLevel) {
        return { claimable: false, cost: null, reasons: [{ code: "LEVEL_LOCKED", message: `Reach level ${gameConfig.claim.requiresLevel} to claim territory.` }] };
    }
    if (!inBounds(world.size, x, y)) {
        return { claimable: false, cost: null, reasons: [{ code: "OUT_OF_BOUNDS", message: "Outside world bounds." }] };
    }
    const tile = await prisma.tile.findUnique({
        where: { worldId_x_y: { worldId: world.id, x, y } },
        include: { owner: { select: { displayName: true } } },
    });
    if (!tile) {
        return { claimable: false, cost: null, reasons: [{ code: "NOT_FOUND", message: "Tile not found." }] };
    }
    const ownedCount = await prisma.tile.count({ where: { worldId: world.id, ownerPlayerId: player.id } });
    const ownedTiles = await prisma.tile.findMany({
        where: { worldId: world.id, ownerPlayerId: player.id },
        select: { x: true, y: true },
    });
    const check = checkClaimable({
        terrain: tile.terrain,
        ownerPlayerId: tile.ownerPlayerId,
        requesterPlayerId: player.id,
        target: { x, y },
        ownedTiles,
    });
    const cost = claimCost(ownedCount);
    if (!check.ok) {
        return { claimable: false, cost: { resource: "gold", amount: cost }, reasons: [{ code: check.code, message: check.message }] };
    }
    const gold = await prisma.playerResource.findUnique({ where: { playerId_type: { playerId: player.id, type: "gold" } } });
    if (!gold || dec(gold.amount) < cost) {
        return { claimable: false, cost: { resource: "gold", amount: cost }, reasons: [{ code: "INSUFFICIENT", message: `Requires ${cost} gold.` }] };
    }
    return { claimable: true, cost: { resource: "gold", amount: cost }, reasons: [] };
}
//# sourceMappingURL=service.js.map