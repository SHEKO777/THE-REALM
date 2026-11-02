import { prisma } from "../../app.js";
import { gameConfig } from "../../game/config.js";
import { checkConquerable, isConquerableTerrain } from "../../game/territory/conquest.js";
import { anyNeighbourOwned, regionFootprintTileIds } from "../../game/world/regionRoute.js";
import { regionGraphFor } from "../world/regiongraph.js";
import { isCastleTile } from "../world/service.js";
import { canReadRegion } from "../world/discovery.js";
import { gridWorldOf, regionWorldOf } from "../world/resolve.js";
import { inBounds } from "../../game/world/coords.js";
import { startingRegions } from "../../game/world/regions.js";
import { footprintTiles, landmarkSpec } from "../../game/world/landmarks.js";
import { armyStats } from "../../game/army/config.js";
import { getBuildingDef } from "../../game/buildings/config.js";
import { productionRateFor } from "../../game/economy/production.js";
import { capitalOf, totalComposition } from "../army/service.js";
import { planMarch, planRegionMarch } from "../combat/service.js";
function coded(message, code) {
    const err = new Error(message);
    err.code = code;
    return err;
}
/**
 * Map Phase 13B: coordinate-shaped `checkConquerable` arguments for region
 * worlds. Adjacency is computed on the TileEdge graph by the caller; the
 * coordinate arguments are deliberately inert (NaN) while the owned list keeps
 * its REAL length (it feeds the NO_TERRITORY guard). If `adjacent` were ever
 * omitted the check fails CLOSED (NOT_ADJACENT) — synthetic coordinates can
 * never be measured with grid math and pass by accident.
 */
const REGION_INERT_TILE = { x: Number.NaN, y: Number.NaN };
function regionOwnedInert(ownedCount) {
    return Array.from({ length: ownedCount }, () => REGION_INERT_TILE);
}
// Read-only guidance for the map UI. The authoritative checks re-run inside the
// march transaction in modules/combat/service.ts — this is never trusted.
export async function conquestInfo(userId, x, y) {
    const player = await prisma.player.findUnique({ where: { userId } });
    if (!player)
        throw coded("No character yet.", "NO_PLAYER");
    // Map Phase 13: raw-coordinate conquest guidance is grid-only; region
    // rulers get NOT_AVAILABLE_IN_WORLD (region-keyed info lands in 13B).
    const world = await gridWorldOf(prisma, player);
    const base = (code, message, extra = {}) => ({
        conquerable: false,
        adjacent: false,
        reasons: [{ code, message }],
        march: null,
        heldBy: extra.heldBy ?? null,
        isCapital: extra.isCapital ?? false,
        terrain: extra.terrain ?? "plains",
    });
    if (!inBounds(world.size, x, y))
        return base("OUT_OF_BOUNDS", "Outside world bounds.");
    if (player.level < gameConfig.conquest.requiresLevel) {
        return base("LEVEL_LOCKED", `Reach level ${gameConfig.conquest.requiresLevel} to take the field.`);
    }
    const tile = await prisma.tile.findUnique({
        where: { worldId_x_y: { worldId: world.id, x, y } },
        include: { owner: { select: { displayName: true } } },
    });
    if (!tile)
        return base("NOT_FOUND", "Tile not found.");
    const extra = {
        heldBy: tile.owner ? { displayName: tile.owner.displayName } : null,
        isCapital: tile.isCapital,
        terrain: tile.terrain,
    };
    const ownedTiles = await prisma.tile.findMany({
        where: { worldId: world.id, ownerPlayerId: player.id },
        select: { x: true, y: true },
    });
    // Grid adjacency, computed exactly as always (8-direction Chebyshev) and
    // passed in explicitly (Map Phase 13B).
    const adjacent = ownedTiles.some((t) => Math.max(Math.abs(t.x - x), Math.abs(t.y - y)) === 1);
    const check = checkConquerable({
        terrain: tile.terrain,
        ownerPlayerId: tile.ownerPlayerId,
        requesterPlayerId: player.id,
        isCapital: tile.isCapital,
        isCastle: await isCastleTile(world.id, x, y),
        target: { x, y },
        ownedTiles,
        adjacent,
    });
    if (!check.ok) {
        return { ...base(check.code, check.message, extra), adjacent };
    }
    // Reachability + duration estimate using a speed-1 reference column.
    // The real march re-plans with the units actually sent.
    const staging = ownedTiles.find((t) => Math.max(Math.abs(t.x - x), Math.abs(t.y - y)) === 1);
    try {
        const plan = await planMarch(world.id, world.size, staging, { x, y }, { militia: 1 }, 1);
        return {
            conquerable: true,
            adjacent: true,
            reasons: [],
            march: {
                fromX: staging.x,
                fromY: staging.y,
                steps: plan.distanceTiles,
                cost: plan.cost,
                estimatedMs: plan.arrivesAtMs,
            },
            heldBy: extra.heldBy ?? null,
            isCapital: extra.isCapital ?? false,
            terrain: extra.terrain ?? "plains",
        };
    }
    catch (e) {
        const code = e.code ?? "NO_ROUTE";
        return base(code, e instanceof Error ? e.message : "No passable route.", extra);
    }
}
// Map Phase 13B: the same read-only guidance keyed by region id, computed on
// the region graph — edge-adjacency (a shared TileEdge boundary) and a
// Dijkstra route estimate with the SAME duration formula. Never trusted: the
// march transaction re-runs every authoritative check.
export async function conquestInfoRegion(userId, regionKey) {
    const player = await prisma.player.findUnique({ where: { userId } });
    if (!player)
        throw coded("No character yet.", "NO_PLAYER");
    const world = await regionWorldOf(prisma, player);
    const base = (code, message, extra = {}) => ({
        regionKey,
        conquerable: false,
        adjacent: false,
        reasons: [{ code, message }],
        march: null,
        heldBy: extra.heldBy ?? null,
        isCapital: extra.isCapital ?? false,
        terrain: extra.terrain ?? "plains",
    });
    if (player.level < gameConfig.conquest.requiresLevel) {
        return base("LEVEL_LOCKED", `Reach level ${gameConfig.conquest.requiresLevel} to take the field.`);
    }
    const tile = await prisma.tile.findUnique({
        where: { worldId_regionKey: { worldId: world.id, regionKey } },
        include: { owner: { select: { displayName: true } } },
    });
    if (!tile)
        return base("NOT_FOUND", "Region not found.");
    // Phase 25 fog: hidden regions expose no owner, terrain, capital or march
    // guidance. The caller's own regions are always readable.
    if (!(await canReadRegion(player.id, world.id, regionKey, tile.ownerPlayerId))) {
        return base("NOT_FOUND", "Region not found.");
    }
    const extra = {
        heldBy: tile.owner ? { displayName: tile.owner.displayName } : null,
        isCapital: tile.isCapital,
        terrain: tile.terrain,
    };
    const [ownedTiles, graph] = await Promise.all([
        prisma.tile.findMany({ where: { worldId: world.id, ownerPlayerId: player.id }, select: { id: true, regionKey: true } }),
        regionGraphFor(world.id),
    ]);
    const adjacent = anyNeighbourOwned(graph, tile.id, new Set(ownedTiles.map((t) => t.id)));
    const check = checkConquerable({
        terrain: tile.terrain,
        ownerPlayerId: tile.ownerPlayerId,
        requesterPlayerId: player.id,
        isCapital: tile.isCapital,
        isCastle: false, // region worlds carry no trade castles (v1, §7.4)
        target: REGION_INERT_TILE,
        ownedTiles: regionOwnedInert(ownedTiles.length),
        adjacent,
    });
    if (!check.ok) {
        return { ...base(check.code, check.message, extra), adjacent };
    }
    // Deterministic staging: your lowest-index region sharing a boundary with
    // the target. The real march lets the client stage anywhere it holds.
    const ownedById = new Map(ownedTiles.map((t) => [t.id, t]));
    const staging = (graph.adjacency.get(tile.id) ?? [])
        .map((id) => ownedById.get(id))
        .find((t) => t !== undefined);
    try {
        const plan = await planRegionMarch(world.id, staging.regionKey, regionKey, { militia: 1 }, 1);
        return {
            regionKey,
            conquerable: true,
            adjacent: true,
            reasons: [],
            march: { fromRegion: staging.regionKey, steps: plan.distanceTiles, cost: plan.cost, estimatedMs: plan.arrivesAtMs },
            heldBy: extra.heldBy ?? null,
            isCapital: tile.isCapital,
            terrain: tile.terrain,
        };
    }
    catch (e) {
        const code = e.code ?? "NO_ROUTE";
        return base(code, e instanceof Error ? e.message : "No passable route.", extra);
    }
}
function scoreBand(ratio, defended) {
    if (!defended)
        return "EMPTY";
    if (ratio <= 0.35)
        return "LIGHT";
    if (ratio <= 0.75)
        return "AVERAGE";
    if (ratio <= 1.5)
        return "STRONG";
    return "OVERWHELMING";
}
export async function strongholdInfo(userId, x, y) {
    const player = await prisma.player.findUnique({ where: { userId } });
    if (!player)
        throw coded("No character yet.", "NO_PLAYER");
    // Map Phase 13: raw-coordinate conquest guidance is grid-only; region
    // rulers get NOT_AVAILABLE_IN_WORLD (region-keyed info lands in 13B).
    const world = await gridWorldOf(prisma, player);
    if (!inBounds(world.size, x, y))
        throw coded("Outside world bounds.", "OUT_OF_BOUNDS");
    const tile = await prisma.tile.findUnique({
        where: { worldId_x_y: { worldId: world.id, x, y } },
        include: {
            owner: { select: { id: true, displayName: true, classId: true, level: true } },
            buildings: { select: { type: true, level: true }, orderBy: { level: "desc" } },
        },
    });
    if (!tile)
        throw coded("Tile not found.", "NOT_FOUND");
    // Read separately rather than as a relation: Landmark never owns a Tile
    // foreign key, so the ownership model stays exactly as Phase 16 left it.
    const landmark = await prisma.landmark.findUnique({
        where: { worldId_x_y: { worldId: world.id, x, y } },
        select: { kind: true, name: true, radius: true },
    });
    const spec = landmark ? landmarkSpec(landmark.kind) : null;
    const fortification = tile.buildings.reduce((s, b) => s + b.level, 0) + (spec?.fortification ?? 0);
    const mine = tile.ownerPlayerId === player.id;
    // Footprint: the domain that would change hands with the site. Skipped when
    // you already hold it — there is nothing to take.
    let footprint = [];
    if (spec && landmark && landmark.radius > 0 && !mine) {
        const r = landmark.radius;
        const around = await prisma.tile.findMany({
            where: { worldId: world.id, x: { gte: x - r, lte: x + r }, y: { gte: y - r, lte: y + r } },
            select: { x: true, y: true, terrain: true, isCapital: true, ownerPlayerId: true },
        });
        footprint = footprintTiles({ x, y }, r, around, player.id, tile.ownerPlayerId).map((t) => ({ x: t.x, y: t.y }));
    }
    // Strategic value: what taking this site would add to your own economy.
    // Production scales with the summed level of a building across everything you
    // hold, so the honest number is the delta, not the site's raw rate.
    const ownBuildings = await prisma.territoryBuilding.findMany({
        where: { tile: { ownerPlayerId: player.id } },
        select: { type: true, level: true },
    });
    const ownSums = new Map();
    for (const b of ownBuildings)
        ownSums.set(b.type, (ownSums.get(b.type) ?? 0) + b.level);
    const strategicValue = [];
    if (!mine) {
        for (const b of tile.buildings) {
            const def = getBuildingDef(b.type);
            if (!def.produces)
                continue;
            const before = productionRateFor(def.produces, ownSums.get(b.type) ?? 0, player.level, player.classId);
            const after = productionRateFor(def.produces, (ownSums.get(b.type) ?? 0) + b.level, player.level, player.classId);
            strategicValue.push({ resource: def.produces, perHour: Math.round((after - before) * 1e6) / 1e6 });
        }
    }
    // Your own garrison, so the panel can offer a march from where you actually
    // stand rather than from an arbitrary neighbouring tile.
    const myArmy = await prisma.army.findUnique({ where: { playerId: player.id }, include: { units: true } });
    const myUnits = totalComposition((myArmy?.units ?? []).map((u) => ({ type: u.type, count: u.count })));
    const garrisonAt = myArmy?.locationX != null && myArmy?.locationY != null
        ? { x: myArmy.locationX, y: myArmy.locationY }
        : await capitalOf(prisma, player.id);
    // Defender score vs yours, as a band.
    const defenderArmy = tile.ownerPlayerId
        ? await prisma.army.findUnique({ where: { playerId: tile.ownerPlayerId }, include: { units: true } })
        : null;
    const defStats = armyStats(totalComposition((defenderArmy?.units ?? []).map((u) => ({ type: u.type, count: u.count }))));
    const myStats = armyStats(myUnits);
    const defScore = defStats.attack + defStats.defense + fortification * 3 + (tile.owner?.level ?? 1) * 4;
    const myScore = myStats.attack + myStats.defense;
    const ratio = myScore <= 0 ? Number.POSITIVE_INFINITY : defScore / myScore;
    const intel = {
        band: scoreBand(ratio, tile.ownerPlayerId !== null),
        youStronger: myScore > defScore,
    };
    // A march from where your garrison actually stands, when one is possible.
    let garrisonMarch = null;
    if (garrisonAt && isConquerableTerrain(tile.terrain)) {
        try {
            const plan = await planMarch(world.id, world.size, garrisonAt, { x, y }, myUnits, 1);
            garrisonMarch = {
                fromX: garrisonAt.x,
                fromY: garrisonAt.y,
                steps: plan.distanceTiles,
                cost: plan.cost,
                estimatedMs: plan.arrivesAtMs,
            };
        }
        catch {
            garrisonMarch = null; // unreachable / blocked terrain: the panel just omits it
        }
    }
    return {
        x,
        y,
        terrain: tile.terrain,
        isCapital: tile.isCapital,
        landmark: landmark
            ? {
                kind: landmark.kind,
                name: landmark.name,
                radius: landmark.radius,
                fortification: spec?.fortification ?? 0,
                footprint,
            }
            : null,
        heldBy: tile.owner
            ? { id: tile.owner.id, displayName: tile.owner.displayName, archetype: tile.owner.classId, level: tile.owner.level }
            : null,
        fortification,
        buildings: tile.buildings.map((b) => ({
            type: b.type,
            name: getBuildingDef(b.type).name,
            level: b.level,
        })),
        strategicValue,
        intel,
        yourGarrison: garrisonAt
            ? {
                x: garrisonAt.x,
                y: garrisonAt.y,
                units: Object.entries(myUnits).map(([type, count]) => ({ type, count })),
            }
            : null,
        garrisonMarch,
        conquest: await conquestInfo(userId, x, y),
    };
}
// Map Phase 13B: the same selection panel keyed by region id. Identical
// semantics — fortification, intel band, strategic value, footprint preview,
// march estimate — computed on the region graph. Read-only throughout.
export async function strongholdInfoRegion(userId, regionKey) {
    const player = await prisma.player.findUnique({ where: { userId } });
    if (!player)
        throw coded("No character yet.", "NO_PLAYER");
    const world = await regionWorldOf(prisma, player);
    const tile = await prisma.tile.findUnique({
        where: { worldId_regionKey: { worldId: world.id, regionKey } },
        include: {
            owner: { select: { id: true, displayName: true, classId: true, level: true } },
            buildings: { select: { type: true, level: true }, orderBy: { level: "desc" } },
        },
    });
    if (!tile)
        throw coded("Region not found.", "NOT_FOUND");
    // Phase 25 fog: no stronghold, owner, building or garrison intel for a
    // region the ruler has not discovered.
    if (!(await canReadRegion(player.id, world.id, regionKey, tile.ownerPlayerId))) {
        throw coded("Region not found.", "NOT_FOUND");
    }
    const landmark = await prisma.landmark.findUnique({
        where: { worldId_x_y: { worldId: world.id, x: tile.x, y: tile.y } },
        select: { kind: true, name: true, radius: true },
    });
    const spec = landmark ? landmarkSpec(landmark.kind) : null;
    const fortification = tile.buildings.reduce((s, b) => s + b.level, 0) + (spec?.fortification ?? 0);
    const mine = tile.ownerPlayerId === player.id;
    // Footprint preview: BFS depth `radius` over TileEdge with the SAME filters
    // the conquest write applies (holdable, never a capital, never your own,
    // only the current holder's or neutral). Writes nothing.
    let footprint = [];
    if (spec && landmark && landmark.radius > 0 && !mine) {
        const graph = await regionGraphFor(world.id);
        const depthIds = regionFootprintTileIds(graph, tile.id, landmark.radius);
        if (depthIds.length > 0) {
            const around = await prisma.tile.findMany({
                where: { id: { in: depthIds } },
                select: { regionKey: true, terrain: true, isCapital: true, ownerPlayerId: true },
            });
            footprint = around
                .filter((t) => isConquerableTerrain(t.terrain) &&
                !t.isCapital &&
                t.ownerPlayerId !== player.id &&
                (t.ownerPlayerId === null || t.ownerPlayerId === tile.ownerPlayerId))
                .map((t) => t.regionKey);
        }
    }
    // Strategic value: same delta computation as the grid panel (player-level
    // economy, world-agnostic).
    const ownBuildings = await prisma.territoryBuilding.findMany({
        where: { tile: { ownerPlayerId: player.id } },
        select: { type: true, level: true },
    });
    const ownSums = new Map();
    for (const b of ownBuildings)
        ownSums.set(b.type, (ownSums.get(b.type) ?? 0) + b.level);
    const strategicValue = [];
    if (!mine) {
        for (const b of tile.buildings) {
            const def = getBuildingDef(b.type);
            if (!def.produces)
                continue;
            const before = productionRateFor(def.produces, ownSums.get(b.type) ?? 0, player.level, player.classId);
            const after = productionRateFor(def.produces, (ownSums.get(b.type) ?? 0) + b.level, player.level, player.classId);
            strategicValue.push({ resource: def.produces, perHour: Math.round((after - before) * 1e6) / 1e6 });
        }
    }
    // Your garrison, resolved to a region id: armies store the region tile's
    // synthetic coordinates (§3.3 convention), and a fresh garrison stands on
    // the capital region.
    const myArmy = await prisma.army.findUnique({ where: { playerId: player.id }, include: { units: true } });
    const myUnits = totalComposition((myArmy?.units ?? []).map((u) => ({ type: u.type, count: u.count })));
    const garrisonAt = myArmy?.locationX != null && myArmy?.locationY != null
        ? { x: myArmy.locationX, y: myArmy.locationY }
        : await capitalOf(prisma, player.id);
    const garrisonRegionKey = garrisonAt
        ? (await prisma.tile.findFirst({
            where: { worldId: world.id, x: garrisonAt.x, y: garrisonAt.y },
            select: { regionKey: true },
        }))?.regionKey ?? null
        : null;
    // Defender score vs yours, as a band (identical math to the grid panel).
    const defenderArmy = tile.ownerPlayerId
        ? await prisma.army.findUnique({ where: { playerId: tile.ownerPlayerId }, include: { units: true } })
        : null;
    const defStats = armyStats(totalComposition((defenderArmy?.units ?? []).map((u) => ({ type: u.type, count: u.count }))));
    const myStats = armyStats(myUnits);
    const defScore = defStats.attack + defStats.defense + fortification * 3 + (tile.owner?.level ?? 1) * 4;
    const myScore = myStats.attack + myStats.defense;
    const ratio = myScore <= 0 ? Number.POSITIVE_INFINITY : defScore / myScore;
    const intel = {
        band: scoreBand(ratio, tile.ownerPlayerId !== null),
        youStronger: myScore > defScore,
    };
    // A march from where your garrison actually stands, when one is possible.
    let garrisonMarch = null;
    if (garrisonRegionKey && isConquerableTerrain(tile.terrain)) {
        try {
            const plan = await planRegionMarch(world.id, garrisonRegionKey, regionKey, myUnits, 1);
            garrisonMarch = {
                fromRegion: garrisonRegionKey,
                steps: plan.distanceTiles,
                cost: plan.cost,
                estimatedMs: plan.arrivesAtMs,
            };
        }
        catch {
            garrisonMarch = null; // unreachable region: the panel just omits it
        }
    }
    return {
        regionKey,
        terrain: tile.terrain,
        isCapital: tile.isCapital,
        landmark: landmark
            ? {
                kind: landmark.kind,
                name: landmark.name,
                radius: landmark.radius,
                fortification: spec?.fortification ?? 0,
                footprint,
            }
            : null,
        heldBy: tile.owner
            ? { id: tile.owner.id, displayName: tile.owner.displayName, archetype: tile.owner.classId, level: tile.owner.level }
            : null,
        fortification,
        buildings: tile.buildings.map((b) => ({
            type: b.type,
            name: getBuildingDef(b.type).name,
            level: b.level,
        })),
        strategicValue,
        intel,
        yourGarrison: garrisonAt
            ? {
                regionKey: garrisonRegionKey,
                units: Object.entries(myUnits).map(([type, count]) => ({ type, count })),
            }
            : null,
        garrisonMarch,
        conquest: await conquestInfoRegion(userId, regionKey),
    };
}
// The five homelands. Derived from the world seed, so every client agrees.
export async function listRegions(userId) {
    const player = await prisma.player.findUnique({ where: { userId } });
    if (!player)
        throw coded("No character yet.", "NO_PLAYER");
    // Map Phase 13: raw-coordinate conquest guidance is grid-only; region
    // rulers get NOT_AVAILABLE_IN_WORLD (region-keyed info lands in 13B).
    const world = await gridWorldOf(prisma, player);
    const regions = startingRegions(world.seed, world.size, gameConfig.world.startingRegionCount);
    const owners = await prisma.tile.findMany({
        where: { worldId: world.id, ownerPlayerId: { not: null } },
        select: { x: true, y: true, ownerPlayerId: true },
    });
    return {
        world: { size: world.size, seed: world.seed },
        myRegionIndex: player.startRegionIndex,
        regions: regions.map((r) => {
            const holding = owners.filter((o) => Math.max(Math.abs(o.x - r.center.x), Math.abs(o.y - r.center.y)) <= r.radius).length;
            return {
                index: r.index,
                name: r.name,
                center: r.center,
                radius: r.radius,
                heldTiles: holding,
            };
        }),
    };
}
export { isConquerableTerrain };
//# sourceMappingURL=service.js.map