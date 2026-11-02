import { prisma } from "../../app.js";
import { gameConfig } from "../../game/config.js";
import { getUnitDef } from "../../game/army/config.js";
import { resolveBattle } from "../../game/combat/resolve.js";
import { inBounds, isAdjacent } from "../../game/world/coords.js";
import { findRoute } from "../../game/world/pathing.js";
import { anyNeighbourOwned, findRegionRoute, regionFootprintTileIds } from "../../game/world/regionRoute.js";
import { regionGraphFor } from "../world/regiongraph.js";
import { HERO_XP_LOSS, HERO_XP_WIN, commandBonusFor, grantHeroXp } from "../heroes/service.js";
import { footprintTiles, landmarkSpec } from "../../game/world/landmarks.js";
import { isConquerableTerrain } from "../../game/territory/conquest.js";
import { castleTileSet, isCastleTile } from "../world/service.js";
import { worldOfAttack, worldOfPlayer } from "../world/resolve.js";
import { archetypeModifiers } from "../../game/rulers/archetypes.js";
import { capitalOf, powerMultFor, settleUpkeep, settleUpkeepInTx, totalComposition } from "../army/service.js";
import { recordProgress } from "../quests/service.js";
import { emitTo } from "../../realtime/socket.js";
function coded(message, code) {
    const err = new Error(message);
    err.code = code;
    return err;
}
export function normalizeStoredUnits(raw) {
    if (raw && typeof raw === "object" && "roster" in raw) {
        const env = raw;
        return { roster: { ...(env.roster ?? {}) }, mercenary: { ...(env.mercenary ?? {}) } };
    }
    // Legacy rows: a flat composition, entirely raised units.
    return { roster: { ...(raw ?? {}) }, mercenary: {} };
}
/** Total soldiers represented by a composition (authoritative event counts). */
function troopTotal(composition) {
    return Object.values(composition).reduce((sum, n) => sum + (Number.isFinite(n) && n > 0 ? n : 0), 0);
}
function validUnits(input) {
    if (typeof input !== "object" || input === null)
        throw coded("Units required.", "VALIDATION");
    const out = {};
    for (const [type, n] of Object.entries(input)) {
        if (!Number.isInteger(n) || n < 1)
            throw coded("Unit counts must be positive integers.", "VALIDATION");
        getUnitDef(type); // throws on unknown unit
        out[type] = n;
    }
    if (Object.keys(out).length === 0)
        throw coded("Units required.", "VALIDATION");
    return out;
}
// Packed terrain codes for the routing lookup below. Each terrain keeps a
// stable ordinal so a cached box encodes and decodes identically; `desert` is
// appended last, which never moves an existing ordinal. Unknown or unvisited
// cells fall back to `plains`.
const TERRAIN_ORDER = ["plains", "forest", "hill", "mountain", "water", "desert"];
function expandBox(from, to, size, margin) {
    return {
        minX: Math.max(0, Math.min(from.x, to.x) - margin),
        maxX: Math.min(size - 1, Math.max(from.x, to.x) + margin),
        minY: Math.max(0, Math.min(from.y, to.y) - margin),
        maxY: Math.min(size - 1, Math.max(from.y, to.y) + margin),
    };
}
// Terrain lookup for routing, scoped to a bounding box so a march never has to
// hydrate the whole 65k-tile world. Outside the box routing sees water (an
// impassable boundary), and the box is widened until a route is found.
async function terrainLookupInBox(worldId, box) {
    const rows = await prisma.tile.findMany({
        where: {
            worldId,
            x: { gte: box.minX, lte: box.maxX },
            y: { gte: box.minY, lte: box.maxY },
        },
        select: { x: true, y: true, terrain: true },
    });
    const w = box.maxX - box.minX + 1;
    const h = box.maxY - box.minY + 1;
    const map = new Uint8Array(w * h);
    for (const r of rows) {
        const code = TERRAIN_ORDER.indexOf(r.terrain) + 1;
        map[(r.y - box.minY) * w + (r.x - box.minX)] = code;
    }
    return (x, y) => {
        if (x < box.minX || x > box.maxX || y < box.minY || y > box.maxY)
            return "water";
        return TERRAIN_ORDER[(map[(y - box.minY) * w + (x - box.minX)] ?? 5) - 1] ?? "plains";
    };
}
// Route-aware march time: base + route cost / slowest speed, scaled by the
// ruler's archetype speed bonus and hard-capped.
export function marchDurationMs(routeCost, slowestSpeed, marchSpeedMult, minimumMs = gameConfig.travel.minimumMs, msPerCost = gameConfig.travel.msPerTerrainCost) {
    const speed = Math.max(0.1, slowestSpeed) * Math.max(0.1, marchSpeedMult);
    const raw = minimumMs + (routeCost * msPerCost) / speed;
    return Math.round(Math.min(gameConfig.travel.maxMarchMs, raw));
}
export async function planMarch(worldId, size, from, to, composition, marchSpeedMult) {
    const slowest = Object.keys(composition).reduce((min, type) => Math.min(min, getUnitDef(type).speed), Infinity);
    const speedMult = Number.isFinite(slowest) ? slowest : 1;
    const speed = speedMult * marchSpeedMult;
    // Widen the search window until a land corridor is found (bounded so a
    // fully-enclosed start still resolves as NO_ROUTE).
    const MARGINS = [8, 24, 64, 160];
    for (const margin of MARGINS) {
        const box = expandBox(from, to, size, margin);
        const terrainAt = await terrainLookupInBox(worldId, box);
        const route = findRoute(size, terrainAt, from, to);
        if (!route)
            continue;
        const duration = marchDurationMs(route.cost, speedMult, marchSpeedMult);
        return {
            route: route.path,
            cost: route.cost,
            steps: route.steps,
            distanceTiles: route.steps,
            speed,
            arrivesAtMs: duration,
        };
    }
    throw coded("No passable route between those tiles.", "NO_ROUTE");
}
/**
 * Map Phase 13B: route-aware march planning on the region graph (Dijkstra over
 * TileEdge). Phase 25 changes ONLY the region-world clock: each crossed
 * boundary costs 30 seconds, independent of terrain or unit composition. The
 * grid formula, combat, conquest and route validation are untouched. Throws
 * NO_ROUTE when the endpoints are not connected (islands exist in the frozen
 * geometry).
 */
export async function planRegionMarch(worldId, fromRegionKey, toRegionKey, composition, marchSpeedMult) {
    const slowest = Object.keys(composition).reduce((min, type) => Math.min(min, getUnitDef(type).speed), Infinity);
    const speedMult = Number.isFinite(slowest) ? slowest : 1;
    const speed = speedMult * marchSpeedMult;
    const graph = await regionGraphFor(worldId);
    const route = findRegionRoute(graph, fromRegionKey, toRegionKey);
    if (!route)
        throw coded("No passable route between those regions.", "NO_ROUTE");
    const duration = route.steps * gameConfig.regionMarches.msPerEdge;
    return {
        path: route.path,
        cost: route.cost,
        steps: route.steps,
        distanceTiles: route.steps,
        speed,
        arrivesAtMs: duration,
    };
}
export async function launchAttack(userId, body, opts = {}) {
    const kind = body.kind === "MOVE" ? "MOVE" : "ATTACK";
    const now = opts.now ?? Date.now();
    // A MOVE march takes the entire garrison, so there is no roster to validate.
    const units = kind === "MOVE" ? {} : validUnits(body.units);
    const player = await prisma.player.findUnique({ where: { userId } });
    if (!player)
        throw coded("No character yet.", "NO_PLAYER");
    if (player.level < gameConfig.conquest.requiresLevel) {
        throw coded(`Reach level ${gameConfig.conquest.requiresLevel} to take the field.`, "LEVEL_LOCKED");
    }
    const world = await worldOfPlayer(prisma, player);
    const shapedRegion = body.fromRegion !== undefined || body.toRegion !== undefined;
    if (world.kind === "region" && !shapedRegion) {
        throw coded("This feature is not available in the new world yet.", "NOT_AVAILABLE_IN_WORLD");
    }
    if (world.kind !== "region" && shapedRegion) {
        throw coded("This ruler's kingdom is not in the region world.", "NO_REGION_WORLD");
    }
    // Endpoints: region ids in region worlds, coordinates on the grid. Same
    // ownership rules either way — clients send intent, never truth.
    let from;
    let to;
    if (world.kind === "region") {
        const { fromRegion, toRegion } = body;
        if (typeof fromRegion !== "string" || typeof toRegion !== "string")
            throw coded("Invalid input.", "VALIDATION");
        if (fromRegion === toRegion)
            throw coded("Target must differ from staging region.", "VALIDATION");
        const [fromTile, toTile] = await Promise.all([
            prisma.tile.findUnique({ where: { worldId_regionKey: { worldId: world.id, regionKey: fromRegion } } }),
            prisma.tile.findUnique({
                where: { worldId_regionKey: { worldId: world.id, regionKey: toRegion } },
                include: { owner: { include: { user: true } } },
            }),
        ]);
        if (!fromTile || !toTile)
            throw coded("Region not found.", "NOT_FOUND");
        from = fromTile;
        to = toTile;
    }
    else {
        const { fromX, fromY, toX, toY } = body;
        if (fromX === undefined || fromY === undefined || toX === undefined || toY === undefined) {
            throw coded("Invalid input.", "VALIDATION");
        }
        if (!inBounds(world.size, fromX, fromY) || !inBounds(world.size, toX, toY)) {
            throw coded("Coordinates outside world bounds.", "OUT_OF_BOUNDS");
        }
        if (fromX === toX && fromY === toY)
            throw coded("Target must differ from staging tile.", "VALIDATION");
        const [fromTile, toTile] = await Promise.all([
            prisma.tile.findUnique({ where: { worldId_x_y: { worldId: world.id, x: fromX, y: fromY } } }),
            prisma.tile.findUnique({
                where: { worldId_x_y: { worldId: world.id, x: toX, y: toY } },
                include: { owner: { include: { user: true } }, buildings: true },
            }),
        ]);
        if (!fromTile || !toTile)
            throw coded("Tile not found.", "NOT_FOUND");
        from = fromTile;
        to = toTile;
    }
    if (from.ownerPlayerId !== player.id)
        throw coded("Staging tile must be yours.", "NOT_OWNER");
    if (kind === "MOVE") {
        // Relocation only: no combat, no adjacency test, no escrow, no ownership
        // change. Both ends must be land the ruler already holds, so a MOVE can
        // never be used to slip into enemy ground or to capture anything.
        if (to.ownerPlayerId !== player.id)
            throw coded("You can only reposition onto land you hold.", "NOT_OWNER");
    }
    else {
        if (to.ownerPlayerId === player.id) {
            throw coded("You already own that region; attacks can only target neutral or rival land.", "OWN_TARGET");
        }
        if (await isCastleTile(world.id, to.x, to.y))
            throw coded("Trade castles are protected neutral ground.", "CASTLE_PROTECTED");
        if (to.isCapital && gameConfig.combat.capitalImmune)
            throw coded("Capitals cannot be conquered.", "CAPITAL_IMMUNE");
        if (!isConquerableTerrain(to.terrain))
            throw coded(`${to.terrain} cannot be held.`, "BLOCKED_TERRAIN");
    }
    // Conquest adjacency is enforced at launch: you march from your own land onto
    // land that touches your own territory — 8-direction Chebyshev on the grid,
    // a shared boundary (TileEdge) on the region graph.
    const ownedTiles = await prisma.tile.findMany({
        where: { worldId: world.id, ownerPlayerId: player.id },
        select: { id: true, x: true, y: true },
    });
    if (ownedTiles.length === 0)
        throw coded("You hold no land to march from.", "NO_TERRITORY");
    let adjacent;
    if (world.kind === "region") {
        const graph = await regionGraphFor(world.id);
        adjacent = anyNeighbourOwned(graph, to.id, new Set(ownedTiles.map((t) => t.id)));
    }
    else {
        adjacent = ownedTiles.some((t) => isAdjacent({ x: t.x, y: t.y }, { x: to.x, y: to.y }));
    }
    if (kind === "ATTACK" && gameConfig.conquest.requireAdjacency) {
        const { checkConquerable } = await import("../../game/territory/conquest.js");
        const check = checkConquerable({
            terrain: to.terrain,
            ownerPlayerId: to.ownerPlayerId,
            requesterPlayerId: player.id,
            isCapital: to.isCapital,
            isCastle: await isCastleTile(world.id, to.x, to.y),
            target: { x: to.x, y: to.y },
            ownedTiles,
            adjacent,
        });
        if (!check.ok)
            throw coded(check.message, check.code);
    }
    // New-player protection applies to the defender (not to your own moves).
    const defenderUser = kind === "ATTACK" ? (to.owner?.user ?? null) : null;
    if (defenderUser && now - defenderUser.createdAt.getTime() < gameConfig.combat.protectionHours * 3_600_000) {
        throw coded("Defender is under new-player protection.", "PROTECTED");
    }
    // Settle attacker upkeep first so escrow reflects true strength.
    await settleUpkeep(player.id, now);
    const arch = archetypeModifiers(player.classId);
    const isRegionWorld = world.kind === "region";
    return prisma.$transaction(async (tx) => {
        // Phase 28.1: return-command guards. The Player row lock serializes two
        // return clicks; the army/location checks run after the lock so they see a
        // fully settled state. Normal attack/MOVE launches do not set these options
        // and keep their existing concurrency semantics.
        if (opts.lockPlayer) {
            await tx.$queryRaw `SELECT id FROM "Player" WHERE id = ${player.id}::uuid FOR UPDATE`;
        }
        if (opts.requireArmyAt) {
            const standing = await tx.army.findUnique({
                where: { playerId: player.id },
                select: { locationX: true, locationY: true },
            });
            if (!standing ||
                standing.locationX !== opts.requireArmyAt.x ||
                standing.locationY !== opts.requireArmyAt.y) {
                throw coded("Your army moved before the return could begin. Refresh and try again.", "ARMY_MOVED");
            }
        }
        if (opts.requireNoActiveMarch) {
            const alreadyMoving = await tx.attack.findFirst({
                where: {
                    attackerPlayerId: player.id,
                    status: { in: ["MARCHING", "RESOLVING"] },
                },
                select: { id: true, kind: true },
            });
            if (alreadyMoving) {
                throw coded("Your army is already marching. Wait for that march to finish before returning to the kingdom.", "MARCH_BUSY");
            }
        }
        // Phase 28: ownership is re-read at the write boundary. A region can be
        // granted to the attacker (or lost) between the pre-check above and this
        // transaction, so the authoritative row is checked again immediately
        // before escrow and the march row are created. This is the rule that makes
        // attacks on one's own region impossible even for direct API calls.
        const [targetNow, stagingNow] = await Promise.all([
            tx.tile.findUnique({ where: { id: to.id }, select: { ownerPlayerId: true } }),
            tx.tile.findUnique({ where: { id: from.id }, select: { ownerPlayerId: true } }),
        ]);
        if (!targetNow)
            throw coded("Region not found.", "NOT_FOUND");
        if (stagingNow?.ownerPlayerId !== player.id) {
            throw coded("Staging region must be yours.", "NOT_OWNER");
        }
        if (kind === "ATTACK" && targetNow.ownerPlayerId === player.id) {
            throw coded("You already own that region; attacks can only target neutral or rival land.", "OWN_TARGET");
        }
        if (kind === "MOVE" && targetNow.ownerPlayerId !== player.id) {
            throw coded("You can only reposition onto land you hold.", "NOT_OWNER");
        }
        const army = await tx.army.findUnique({ where: { playerId: player.id }, include: { units: true } });
        const garrison = totalComposition((army?.units ?? []).map((u) => ({ type: u.type, count: u.count })));
        if (kind === "MOVE" && Object.keys(garrison).length === 0) {
            throw coded("No garrison to reposition.", "INSUFFICIENT_UNITS");
        }
        const raised = new Map((army?.units ?? []).filter((u) => !u.isMercenary).map((u) => [u.type, u]));
        const mercs = new Map((army?.units ?? []).filter((u) => u.isMercenary).map((u) => [u.type, u]));
        const rosterTake = {};
        const mercTake = {};
        for (const [type, n] of Object.entries(units)) {
            let remaining = n;
            const rRow = raised.get(type);
            const fromRoster = Math.min(remaining, rRow?.count ?? 0);
            if (fromRoster > 0) {
                const upd = await tx.armyUnit.updateMany({
                    where: { id: rRow.id, count: { gte: fromRoster } },
                    data: { count: { decrement: fromRoster } },
                });
                if (upd.count === 0)
                    throw coded(`Not enough ${type}.`, "INSUFFICIENT_UNITS");
                rosterTake[type] = fromRoster;
                remaining -= fromRoster;
            }
            if (remaining > 0) {
                const mRow = mercs.get(type);
                const fromMerc = Math.min(remaining, mRow?.count ?? 0);
                if (fromMerc > 0) {
                    const upd = await tx.armyUnit.updateMany({
                        where: { id: mRow.id, count: { gte: fromMerc } },
                        data: { count: { decrement: fromMerc } },
                    });
                    if (upd.count === 0)
                        throw coded(`Not enough ${type}.`, "INSUFFICIENT_UNITS");
                    mercTake[type] = fromMerc;
                    remaining -= fromMerc;
                }
            }
            if (remaining > 0)
                throw coded(`Not enough ${type}.`, "INSUFFICIENT_UNITS");
        }
        // A MOVE march travels at the pace of the whole garrison; an ATTACK march
        // at the pace of the column it escrows. Grid worlds route A* over tiles
        // (path stored as coordinates); region worlds route Dijkstra over TileEdge
        // (path stored as region ids) — same cost units either way.
        const marchUnits = kind === "MOVE" ? garrison : units;
        let path;
        let routeCost;
        let distanceTiles;
        let speed;
        let arrivesMs;
        if (isRegionWorld) {
            const plan = await planRegionMarch(world.id, from.regionKey, to.regionKey, marchUnits, arch.marchSpeedMult);
            path = plan.path;
            routeCost = plan.cost;
            distanceTiles = plan.distanceTiles;
            speed = plan.speed;
            arrivesMs = plan.arrivesAtMs;
        }
        else {
            const plan = await planMarch(world.id, world.size, { x: from.x, y: from.y }, { x: to.x, y: to.y }, marchUnits, arch.marchSpeedMult);
            path = plan.route;
            routeCost = plan.cost;
            distanceTiles = plan.distanceTiles;
            speed = plan.speed;
            arrivesMs = plan.arrivesAtMs;
        }
        const arrivesAt = new Date(now + arrivesMs);
        const stored = { roster: rosterTake, mercenary: mercTake };
        const attack = await tx.attack.create({
            data: {
                attackerPlayerId: player.id,
                defenderPlayerId: kind === "MOVE" ? null : to.ownerPlayerId,
                fromX: from.x, fromY: from.y, toX: to.x, toY: to.y,
                // Map Phase 13: every new march records the world it was planned in.
                worldId: world.id,
                units: stored,
                powerMult: powerMultFor(null, now),
                kind,
                path: path,
                speed,
                distanceTiles,
                routeCost,
                status: "MARCHING",
                departsAt: new Date(now),
                arrivesAt,
            },
        });
        // Phase 17: the garrison musters on the staging tile and departs from there,
        // so the sprite drawn on the map and the head of the march line agree.
        // Written inside the same transaction as the march itself.
        if (army) {
            await tx.army.update({ where: { id: army.id }, data: { locationX: from.x, locationY: from.y } });
        }
        await tx.gameEventLog.create({
            data: {
                playerId: player.id,
                actorType: "USER",
                eventType: kind === "MOVE" ? "attack.repositioned" : "attack.launched",
                payload: {
                    attackId: attack.id, fromX: from.x, fromY: from.y, toX: to.x, toY: to.y, kind,
                    ...(isRegionWorld ? { fromRegion: from.regionKey, toRegion: to.regionKey } : {}),
                    units: kind === "MOVE" ? garrison : units,
                    steps: distanceTiles, routeCost, arrivesAt: arrivesAt.toISOString(),
                },
            },
        });
        return {
            id: attack.id, fromX: from.x, fromY: from.y, toX: to.x, toY: to.y, units,
            ...(isRegionWorld ? { fromRegion: from.regionKey, toRegion: to.regionKey } : {}),
            status: "MARCHING",
            path,
            distanceTiles,
            speed,
            departsAt: attack.departsAt.toISOString(),
            arrivesAt: arrivesAt.toISOString(),
        };
    });
}
async function outgoingMarches(playerId, worldId) {
    const rows = await prisma.attack.findMany({
        where: {
            attackerPlayerId: playerId,
            status: { in: ["MARCHING", "RESOLVING"] },
        },
        orderBy: { createdAt: "desc" },
        select: {
            id: true,
            kind: true,
            fromX: true,
            fromY: true,
            toX: true,
            toY: true,
            path: true,
            departsAt: true,
            arrivesAt: true,
        },
    });
    if (rows.length === 0)
        return [];
    const tiles = await prisma.tile.findMany({
        where: {
            worldId,
            OR: rows.flatMap((r) => [
                { x: r.fromX, y: r.fromY },
                { x: r.toX, y: r.toY },
            ]),
        },
        select: { x: true, y: true, regionKey: true },
    });
    const keyAt = new Map(tiles.map((t) => [`${t.x},${t.y}`, t.regionKey]));
    return rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        fromRegion: keyAt.get(`${r.fromX},${r.fromY}`) ?? null,
        toRegion: keyAt.get(`${r.toX},${r.toY}`) ?? null,
        path: Array.isArray(r.path) && r.path.every((v) => typeof v === "string")
            ? r.path
            : null,
        departsAt: r.departsAt.toISOString(),
        arrivesAt: r.arrivesAt.toISOString(),
    }));
}
function returnAckFor(armyId, toRegion, march) {
    return {
        armyId,
        status: "RETURNING",
        attackId: march.id,
        fromRegion: march.fromRegion,
        toRegion,
        path: march.path,
        departsAt: march.departsAt,
        arrivesAt: march.arrivesAt,
    };
}
export async function returnArmyToCapital(userId, input = {}, now = Date.now()) {
    const player = await prisma.player.findUnique({ where: { userId } });
    if (!player)
        throw coded("No character yet.", "NO_PLAYER");
    const world = await worldOfPlayer(prisma, player);
    if (world.kind !== "region") {
        throw coded("Return to Kingdom is only available in the region world.", "NOT_AVAILABLE_IN_WORLD");
    }
    const [army, capital] = await Promise.all([
        prisma.army.findUnique({
            where: { playerId: player.id },
            select: { id: true, locationX: true, locationY: true },
        }),
        prisma.tile.findFirst({
            where: { worldId: world.id, ownerPlayerId: player.id, isCapital: true },
            select: { x: true, y: true, regionKey: true },
        }),
    ]);
    if (!army)
        throw coded("You have no standing army.", "NO_ARMY");
    if (input.armyId && input.armyId !== army.id) {
        throw coded("That army is no longer standing here. Refresh the map.", "STALE_ARMY");
    }
    if (!capital?.regionKey)
        throw coded("Your kingdom has no capital in this world.", "NO_CAPITAL");
    // Mirror the army readers' documented fallback: a null pre-backfill location
    // means the garrison is at the capital.
    let from = { x: capital.x, y: capital.y, regionKey: capital.regionKey };
    if (army.locationX !== null && army.locationY !== null) {
        const tile = await prisma.tile.findUnique({
            where: { worldId_x_y: { worldId: world.id, x: army.locationX, y: army.locationY } },
            select: { x: true, y: true, regionKey: true },
        });
        if (!tile?.regionKey)
            throw coded("Your army's position could not be resolved.", "NOT_FOUND");
        from = { x: tile.x, y: tile.y, regionKey: tile.regionKey };
    }
    const atCapital = from.regionKey === capital.regionKey;
    const active = await outgoingMarches(player.id, world.id);
    const activeReturn = active.find((m) => m.kind === "MOVE" && m.toRegion === capital.regionKey);
    // An in-flight return wins over the army row's pre-arrival location: the
    // garrison is on the road, not at home yet.
    if (activeReturn)
        return returnAckFor(army.id, capital.regionKey, activeReturn);
    if (active.length > 0) {
        // Any other outgoing march means part or all of the host is away. Reporting
        // AT_CAPITAL here would falsely claim the troops are home.
        throw coded("Your army is already marching. Wait for that march to finish before returning to the kingdom.", "MARCH_BUSY");
    }
    if (atCapital) {
        return {
            armyId: army.id,
            status: "AT_CAPITAL",
            attackId: null,
            fromRegion: from.regionKey,
            toRegion: capital.regionKey,
            path: null,
            departsAt: null,
            arrivesAt: null,
        };
    }
    try {
        const launched = await launchAttack(userId, { fromRegion: from.regionKey, toRegion: capital.regionKey, kind: "MOVE" }, {
            now,
            lockPlayer: true,
            requireArmyAt: { x: from.x, y: from.y },
            requireNoActiveMarch: true,
        });
        return {
            armyId: army.id,
            status: "LAUNCHED",
            attackId: launched.id,
            fromRegion: launched.fromRegion ?? from.regionKey,
            toRegion: launched.toRegion ?? capital.regionKey,
            path: Array.isArray(launched.path) && launched.path.every((v) => typeof v === "string")
                ? launched.path
                : null,
            departsAt: launched.departsAt,
            arrivesAt: launched.arrivesAt,
        };
    }
    catch (e) {
        const code = e.code;
        // A concurrent request may have won after the outer read. Report the same
        // authoritative march instead of a false failure.
        if (code === "MARCH_BUSY" || code === "ARMY_MOVED") {
            const retryActive = await outgoingMarches(player.id, world.id);
            const retryReturn = retryActive.find((m) => m.kind === "MOVE" && m.toRegion === capital.regionKey);
            if (retryReturn)
                return returnAckFor(army.id, capital.regionKey, retryReturn);
            if (code === "ARMY_MOVED") {
                const fresh = await prisma.army.findUnique({
                    where: { playerId: player.id },
                    select: { locationX: true, locationY: true },
                });
                const freshTile = fresh?.locationX != null && fresh.locationY != null
                    ? await prisma.tile.findUnique({
                        where: { worldId_x_y: { worldId: world.id, x: fresh.locationX, y: fresh.locationY } },
                        select: { regionKey: true },
                    })
                    : null;
                if (freshTile?.regionKey === capital.regionKey) {
                    return {
                        armyId: army.id,
                        status: "AT_CAPITAL",
                        attackId: null,
                        fromRegion: capital.regionKey,
                        toRegion: capital.regionKey,
                        path: null,
                        departsAt: null,
                        arrivesAt: null,
                    };
                }
            }
        }
        throw e;
    }
}
export async function cancelAttack(userId, attackId) {
    const player = await prisma.player.findUnique({ where: { userId } });
    if (!player)
        throw coded("No character yet.", "NO_PLAYER");
    return prisma.$transaction(async (tx) => {
        const attack = await tx.attack.findUnique({ where: { id: attackId } });
        if (!attack || attack.attackerPlayerId !== player.id)
            throw coded("Attack not found.", "NOT_FOUND");
        if (attack.status !== "MARCHING")
            throw coded("Only marching attacks can be cancelled.", "NOT_MARCHING");
        await refundStoredUnits(tx, attack.attackerPlayerId, normalizeStoredUnits(attack.units));
        await tx.attack.update({ where: { id: attack.id }, data: { status: "CANCELLED", resolvedAt: new Date() } });
        await tx.gameEventLog.create({
            data: { playerId: player.id, actorType: "USER", eventType: "attack.cancelled", payload: { attackId } },
        });
        return { id: attack.id, status: "CANCELLED" };
    });
}
export async function listAttacks(userId) {
    const player = await prisma.player.findUnique({ where: { userId } });
    if (!player)
        throw coded("No character yet.", "NO_PLAYER");
    // Map Phase 13B: all of a ruler's marches live in their own world, so the
    // world kind decides the payload shape once. Grid rows keep the exact
    // Phase-16 fields; region rows expose fromRegion/toRegion and paths of
    // region ids (synthetic coordinates remain for logging/legacy readers).
    const world = await worldOfPlayer(prisma, player);
    const rows = await prisma.attack.findMany({
        where: { OR: [{ attackerPlayerId: player.id }, { defenderPlayerId: player.id }] },
        orderBy: { createdAt: "desc" },
        take: 50,
        include: {
            attacker: { select: { displayName: true } },
            defender: { select: { displayName: true } },
        },
    });
    const view = (a) => {
        const units = normalizeStoredUnits(a.units);
        return {
            id: a.id,
            outgoing: a.attackerPlayerId === player.id,
            kind: a.kind,
            attacker: a.attacker.displayName,
            defender: a.defender?.displayName ?? null,
            attackerPlayerId: a.attackerPlayerId,
            defenderPlayerId: a.defenderPlayerId,
            fromX: a.fromX, fromY: a.fromY, toX: a.toX, toY: a.toY,
            units: totalComposition([
                ...Object.entries(units.roster).map(([type, count]) => ({ type, count })),
                ...Object.entries(units.mercenary).map(([type, count]) => ({ type, count })),
            ]),
            path: a.path ?? null,
            distanceTiles: a.distanceTiles,
            speed: a.speed,
            status: a.status,
            departsAt: a.departsAt.toISOString(),
            arrivesAt: a.arrivesAt.toISOString(),
            resolvedAt: a.resolvedAt?.toISOString() ?? null,
            result: a.result,
        };
    };
    if (world.kind !== "region") {
        return rows.map((a) => ({
            ...view(a),
            path: a.path ?? null,
        }));
    }
    // One indexed lookup resolves every endpoint to its server-owned region id.
    const coords = new Map();
    for (const a of rows) {
        coords.set(`${a.fromX},${a.fromY}`, { x: a.fromX, y: a.fromY });
        coords.set(`${a.toX},${a.toY}`, { x: a.toX, y: a.toY });
    }
    const regionKeyByCoord = new Map();
    if (coords.size > 0) {
        const tiles = await prisma.tile.findMany({
            where: { worldId: world.id, OR: [...coords.values()].map((c) => ({ x: c.x, y: c.y })) },
            select: { x: true, y: true, regionKey: true },
        });
        for (const t of tiles)
            regionKeyByCoord.set(`${t.x},${t.y}`, t.regionKey);
    }
    return rows.map((a) => ({
        ...view(a),
        fromRegion: regionKeyByCoord.get(`${a.fromX},${a.fromY}`) ?? null,
        toRegion: regionKeyByCoord.get(`${a.toX},${a.toY}`) ?? null,
        path: (a.path ?? null),
    }));
}
// Idempotent due-march worker. Claims each attack MARCHING->RESOLVING
// (conditional; concurrent workers deduplicate), resolves fully inside one tx
// (effects + RESOLVED commit together), and sweeps stale RESOLVING claims.
// Persisted in Postgres, so marches survive restarts and are resolved exactly
// once even with overlapping workers.
export async function resolveDueAttacks(now = Date.now()) {
    await prisma.attack.updateMany({
        where: { status: "RESOLVING", arrivesAt: { lt: new Date(now - gameConfig.combat.staleClaimMs) } },
        data: { status: "MARCHING" },
    });
    const due = await prisma.attack.findMany({
        where: { status: "MARCHING", arrivesAt: { lte: new Date(now) } },
        orderBy: { arrivesAt: "asc" },
        take: 25,
    });
    let resolved = 0;
    for (const row of due) {
        const claimed = await prisma.attack.updateMany({
            where: { id: row.id, status: "MARCHING" },
            data: { status: "RESOLVING" },
        });
        if (claimed.count === 0)
            continue; // lost race with another worker
        let won = false;
        let conquered = false;
        let conqueredTiles = 0;
        let emitAttacker = null;
        let emitDefender = null;
        let emitPayload = null;
        // Phase 28: authoritative strengths for the region-map combat vignette.
        // They are the pre-battle counts and the post-battle survivors, captured
        // inside this transaction; the client never derives them from its own
        // optimistic state.
        let attackerTroops = 0;
        let defenderTroops = 0;
        let attackerSurvivors = 0;
        let defenderSurvivorCount = 0;
        await prisma.$transaction(async (tx) => {
            const attack = await tx.attack.findUniqueOrThrow({ where: { id: row.id } });
            const attacker = await tx.player.findUniqueOrThrow({ where: { id: attack.attackerPlayerId } });
            // Map Phase 13: resolve in the world the march was planned in (legacy
            // rows without a worldId fall back to `main`). Map Phase 13B: the kind
            // decides which adjacency/footprint substrate the conquest uses.
            const world = await worldOfAttack(tx, attack);
            const regionWorld = world.kind === "region";
            const target = await tx.tile.findUnique({
                where: { worldId_x_y: { worldId: world.id, x: attack.toX, y: attack.toY } },
                include: { owner: true, buildings: true },
            });
            // A strategic location anchored on the target, if any. Queried separately
            // rather than as a relation so the Landmark table stays purely additive.
            const targetLandmark = target
                ? await tx.landmark.findUnique({
                    where: { worldId_x_y: { worldId: world.id, x: attack.toX, y: attack.toY } },
                    select: { kind: true, radius: true, name: true },
                })
                : null;
            const stored = normalizeStoredUnits(attack.units);
            const attackerRoster = totalComposition([
                ...Object.entries(stored.roster).map(([type, count]) => ({ type, count })),
                ...Object.entries(stored.mercenary).map(([type, count]) => ({ type, count })),
            ]);
            if (!target) {
                await refundStoredUnits(tx, attack.attackerPlayerId, stored);
                await tx.attack.update({
                    where: { id: attack.id },
                    data: { status: "RESOLVED", resolvedAt: new Date(now), result: { cancelled: "target gone" } },
                });
                return;
            }
            // Map Phase 13B: region ids ride along on logs and realtime events in
            // region worlds; grid payloads stay byte-identical.
            const regionPayload = {};
            if (world.kind === "region") {
                const fromTile = await tx.tile.findUnique({
                    where: { worldId_x_y: { worldId: world.id, x: attack.fromX, y: attack.fromY } },
                    select: { regionKey: true },
                });
                regionPayload.fromRegion = fromTile?.regionKey ?? null;
                regionPayload.toRegion = target.regionKey;
            }
            // Phase 17: a MOVE march relocates the garrison and fights nobody.
            // Nothing is escrowed and no ownership changes; the garrison only lands if
            // it is still standing exactly where it departed from (conditional write,
            // so a second concurrent resolution can never move it twice).
            if (attack.kind === "MOVE") {
                const landed = target.ownerPlayerId === attacker.id &&
                    (await tx.army.updateMany({
                        where: { playerId: attacker.id, locationX: attack.fromX, locationY: attack.fromY },
                        data: { locationX: attack.toX, locationY: attack.toY },
                    })).count === 1;
                await tx.attack.update({
                    where: { id: attack.id },
                    data: {
                        status: "RESOLVED",
                        resolvedAt: new Date(now),
                        result: { kind: "MOVE", landed },
                    },
                });
                await tx.gameEventLog.create({
                    data: {
                        playerId: attacker.id,
                        actorType: "SYSTEM",
                        eventType: "attack.resolved",
                        payload: { attackId: attack.id, kind: "MOVE", landed, ...regionPayload },
                    },
                });
                emitAttacker = attacker.id;
                emitPayload = { attackId: attack.id, kind: "MOVE", landed, ...regionPayload };
                return;
            }
            // Settle defender upkeep inside the same tx (no nested transactions).
            let defenderUnits = {};
            let defenderMult = 1;
            let defenderArchetype = null;
            let defenderLevel = 1;
            if (target.ownerPlayerId) {
                await settleUpkeepInTx(tx, target.ownerPlayerId, now);
                const dArmy = await tx.army.findUnique({ where: { playerId: target.ownerPlayerId }, include: { units: true } });
                defenderUnits = totalComposition((dArmy?.units ?? []).map((u) => ({ type: u.type, count: u.count })));
                const dPlayer = await tx.player.findUniqueOrThrow({ where: { id: target.ownerPlayerId } });
                defenderArchetype = dPlayer.classId;
                defenderLevel = dPlayer.level;
                const dArmyRow = await tx.army.findUnique({ where: { playerId: target.ownerPlayerId } });
                defenderMult = powerMultFor(dArmyRow?.starvingSince ?? null, now);
            }
            // Fortification = local building levels, plus the walls the strategic
            // location itself provides (a fortress is tougher than open country).
            const fortification = target.buildings.reduce((s, b) => s + b.level, 0) +
                (targetLandmark ? landmarkSpec(targetLandmark.kind).fortification : 0);
            // Phase 19: commanding heroes bend the battle (stats, gear, abilities) and
            // learn from it. Bonuses are computed from persisted rows inside this
            // same transaction, never from client input.
            const attackerCommand = await commandBonusFor(tx, attacker.id);
            const defenderCommand = target.ownerPlayerId
                ? await commandBonusFor(tx, target.ownerPlayerId)
                : null;
            const result = resolveBattle({
                attackId: attack.id,
                attackerUnits: attackerRoster,
                attackerMult: attack.powerMult,
                attackerArchetypeId: attacker.classId,
                attackerHero: attackerCommand?.bonus ?? null,
                defenderUnits,
                defenderMult,
                defenderArchetypeId: defenderArchetype,
                defenderHero: defenderCommand?.bonus ?? null,
                defenderLevel,
                defenderFortification: fortification,
            });
            attackerTroops = troopTotal(attackerRoster);
            defenderTroops = troopTotal(defenderUnits);
            attackerSurvivors = troopTotal(result.attackerSurvivors);
            const defenderAfter = {};
            for (const [type, count] of Object.entries(defenderUnits)) {
                const left = Math.max(0, count - (result.defenderLosses[type] ?? 0));
                if (left > 0)
                    defenderAfter[type] = left;
            }
            defenderSurvivorCount = troopTotal(defenderAfter);
            if (attackerCommand) {
                await grantHeroXp(tx, attackerCommand.heroId, result.attackerWins ? HERO_XP_WIN : HERO_XP_LOSS);
            }
            if (defenderCommand) {
                await grantHeroXp(tx, defenderCommand.heroId, result.attackerWins ? HERO_XP_LOSS : HERO_XP_WIN);
            }
            // Apply defender losses (player defenders only; wilderness has no army).
            if (target.ownerPlayerId) {
                const defenderArmy = await ensureArmy(tx, target.ownerPlayerId);
                for (const [type, lost] of Object.entries(result.defenderLosses)) {
                    if (lost <= 0)
                        continue;
                    await tx.armyUnit.updateMany({
                        where: { armyId: defenderArmy.id, type, count: { gte: lost }, isMercenary: false },
                        data: { count: { decrement: lost } },
                    });
                }
            }
            // Survivors return to the attacker (raised and mercenary buckets alike).
            const survivorsRoster = {};
            const survivorsMerc = {};
            for (const [type, n] of Object.entries(result.attackerSurvivors)) {
                const r = stored.roster[type] ?? 0;
                const m = stored.mercenary[type] ?? 0;
                const total = r + m;
                if (total <= 0)
                    continue;
                const keepRoster = Math.round((r / total) * n);
                const keepMerc = n - keepRoster;
                if (keepRoster > 0)
                    survivorsRoster[type] = keepRoster;
                if (keepMerc > 0)
                    survivorsMerc[type] = keepMerc;
            }
            await refundStoredUnits(tx, attack.attackerPlayerId, { roster: survivorsRoster, mercenary: survivorsMerc });
            // Conquest: re-checked authoritatively at resolution time (ownership and
            // adjacency may have changed while the army was on the road).
            conquered = false;
            let conquestBlocked = null;
            if (result.attackerWins && target.ownerPlayerId !== attacker.id) {
                if (await isCastleTile(world.id, target.x, target.y)) {
                    conquestBlocked = "CASTLE_PROTECTED";
                }
                else if (target.isCapital && gameConfig.combat.capitalImmune) {
                    conquestBlocked = "CAPITAL_IMMUNE";
                }
                else if (!isConquerableTerrain(target.terrain)) {
                    conquestBlocked = "BLOCKED_TERRAIN";
                }
                else {
                    const owned = await tx.tile.findMany({
                        where: { worldId: world.id, ownerPlayerId: attacker.id },
                        select: { id: true, x: true, y: true },
                    });
                    const { checkConquerable } = await import("../../game/territory/conquest.js");
                    // Map Phase 13B: adjacency on the region graph is a shared boundary
                    // (TileEdge), never grid math on synthetic coordinates.
                    const graph = regionWorld ? await regionGraphFor(world.id) : null;
                    const adjacent = graph
                        ? anyNeighbourOwned(graph, target.id, new Set(owned.map((t) => t.id)))
                        : owned.some((t) => isAdjacent({ x: t.x, y: t.y }, { x: target.x, y: target.y }));
                    const check = checkConquerable({
                        terrain: target.terrain,
                        ownerPlayerId: target.ownerPlayerId,
                        requesterPlayerId: attacker.id,
                        isCapital: target.isCapital,
                        isCastle: await isCastleTile(world.id, target.x, target.y),
                        target: { x: target.x, y: target.y },
                        ownedTiles: owned,
                        adjacent,
                    });
                    if (check.ok) {
                        // The anchor is claimed with the same conditional write as before,
                        // so a rival arriving later can never cause a lost update.
                        const taken = await tx.tile.updateMany({
                            where: { id: target.id, ownerPlayerId: target.ownerPlayerId },
                            data: { ownerPlayerId: attacker.id },
                        });
                        conquered = taken.count === 1;
                        conqueredTiles = 1;
                        // A strategic location brings its domain with it: every holdable
                        // region inside the footprint that still belongs to the holder we
                        // just defeated. Capitals and third-party land are never swept up,
                        // and the write stays conditional on the pre-battle owner.
                        const radius = targetLandmark?.radius ?? 0;
                        if (conquered && radius > 0 && graph) {
                            // Region worlds: the domain is BFS depth `radius` over TileEdge,
                            // with the SAME filters as the grid footprint (holdable, never a
                            // capital, never the requester's, only the defeated defender's
                            // or neutral; region worlds have no trade castles in v1).
                            const depthIds = regionFootprintTileIds(graph, target.id, radius);
                            if (depthIds.length > 0) {
                                const around = await tx.tile.findMany({
                                    where: { id: { in: depthIds } },
                                    select: { id: true, terrain: true, isCapital: true, ownerPlayerId: true },
                                });
                                const foot = around.filter((t) => isConquerableTerrain(t.terrain) &&
                                    !t.isCapital &&
                                    t.ownerPlayerId !== attacker.id &&
                                    (t.ownerPlayerId === null || t.ownerPlayerId === target.ownerPlayerId));
                                if (foot.length > 0) {
                                    const gained = await tx.tile.updateMany({
                                        where: { id: { in: foot.map((t) => t.id) }, ownerPlayerId: target.ownerPlayerId, isCapital: false },
                                        data: { ownerPlayerId: attacker.id },
                                    });
                                    conqueredTiles += gained.count;
                                }
                            }
                        }
                        else if (conquered && radius > 0) {
                            const around = await tx.tile.findMany({
                                where: {
                                    worldId: world.id,
                                    x: { gte: target.x - radius, lte: target.x + radius },
                                    y: { gte: target.y - radius, lte: target.y + radius },
                                },
                                select: { id: true, x: true, y: true, terrain: true, isCapital: true, ownerPlayerId: true },
                            });
                            // Trade-castle tiles are never swept up by a neighbouring domain.
                            const castles = await castleTileSet(world.id);
                            const foot = footprintTiles({ x: target.x, y: target.y }, radius, around, attacker.id, target.ownerPlayerId, castles).filter((t) => t.id !== target.id);
                            if (foot.length > 0) {
                                const gained = await tx.tile.updateMany({
                                    where: { id: { in: foot.map((t) => t.id) }, ownerPlayerId: target.ownerPlayerId, isCapital: false },
                                    data: { ownerPlayerId: attacker.id },
                                });
                                conqueredTiles += gained.count;
                            }
                        }
                    }
                    else {
                        conquestBlocked = check.code;
                    }
                }
            }
            // Phase 17: survivors who took ground hold it — the garrison stands on the
            // captured seat. Conditional on still being where it departed, so a second
            // in-flight march can never drag the same garrison twice. When the battle
            // is lost (or conquest is blocked) the column withdraws to its staging
            // tile, which is where launch already left it.
            if (conquered) {
                await tx.army.updateMany({
                    where: { playerId: attacker.id, locationX: attack.fromX, locationY: attack.fromY },
                    data: { locationX: attack.toX, locationY: attack.toY },
                });
            }
            await tx.attack.update({
                where: { id: attack.id },
                data: {
                    status: "RESOLVED",
                    resolvedAt: new Date(now),
                    result: { ...result, conquered, conquestBlocked, conqueredTiles },
                },
            });
            await tx.gameEventLog.create({
                data: {
                    playerId: attacker.id,
                    actorType: "SYSTEM",
                    eventType: "battle.resolved",
                    payload: {
                        attackId: attack.id,
                        attackerWins: result.attackerWins,
                        conquered,
                        conquestBlocked,
                        conqueredTiles,
                        ...regionPayload,
                        ...(regionWorld
                            ? {
                                attackerPlayerId: attacker.id,
                                defenderPlayerId: target.ownerPlayerId,
                                attackerTroops,
                                defenderTroops,
                                attackerSurvivors,
                                defenderSurvivors: defenderSurvivorCount,
                            }
                            : {}),
                    },
                },
            });
            won = result.attackerWins;
            emitAttacker = attacker.id;
            emitDefender = target.ownerPlayerId && target.ownerPlayerId !== attacker.id ? target.ownerPlayerId : null;
            emitPayload = {
                attackId: attack.id,
                attackerWins: result.attackerWins,
                conquered,
                ...regionPayload,
                // Region worlds only: the client needs these authoritative counts to
                // stage a representative combat vignette. Grid payloads stay as before.
                ...(regionWorld
                    ? {
                        attackerPlayerId: attacker.id,
                        defenderPlayerId: target.ownerPlayerId,
                        attackerTroops,
                        defenderTroops,
                        attackerSurvivors,
                        defenderSurvivors: defenderSurvivorCount,
                    }
                    : {}),
            };
        });
        if (emitAttacker)
            emitTo(`player:${emitAttacker}`, "battle:resolved", emitPayload);
        if (emitDefender)
            emitTo(`player:${emitDefender}`, "battle:resolved", emitPayload);
        if (won) {
            const attack = await prisma.attack.findUniqueOrThrow({ where: { id: row.id } });
            // "Take Ground" (the historical `first_claim` quest id) now completes on
            // a real conquest rather than a gold purchase.
            if (conquered)
                await recordProgress(attack.attackerPlayerId, "conquest");
            await recordProgress(attack.attackerPlayerId, "battle_win");
        }
        resolved++;
    }
    return { resolved };
}
async function ensureArmy(tx, playerId) {
    let army = await tx.army.findUnique({ where: { playerId } });
    if (!army) {
        // A defender's column is born standing on their seat, like any other.
        const cap = await capitalOf(tx, playerId);
        army = await tx.army.create({
            data: { playerId, lastUpkeepAt: new Date(), locationX: cap?.x ?? null, locationY: cap?.y ?? null },
        });
    }
    return army;
}
// Returns escrowed units to the correct bucket (raised vs mercenary).
async function refundStoredUnits(tx, playerId, units) {
    const army = await ensureArmy(tx, playerId);
    const refund = async (composition, isMercenary) => {
        for (const [type, n] of Object.entries(composition)) {
            if (n <= 0)
                continue;
            const row = await tx.armyUnit.findUnique({
                where: { armyId_type_isMercenary: { armyId: army.id, type, isMercenary } },
            });
            if (row) {
                await tx.armyUnit.update({ where: { id: row.id }, data: { count: row.count + n } });
            }
            else {
                await tx.armyUnit.create({ data: { armyId: army.id, type, count: n, isMercenary } });
            }
        }
    };
    await refund(units.roster, false);
    await refund(units.mercenary, true);
}
//# sourceMappingURL=service.js.map