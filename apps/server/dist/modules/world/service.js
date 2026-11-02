import { prisma } from "../../app.js";
import { exploredSet } from "../scout/service.js";
import { gameConfig } from "../../game/config.js";
import { inBounds } from "../../game/world/coords.js";
import { gridWorldOf, mainWorld, worldOfPlayer } from "./resolve.js";
import { ensureDiscoveredRegionSet, sortRegionKeys } from "./discovery.js";
import { advanceRegionScoutForPlayer } from "./scouts.js";
function coded(message, code) {
    const err = new Error(message);
    err.code = code;
    return err;
}
/**
 * The region world (Map Phase 13). Seeded once from the frozen map geometry;
 * `kind` guards against accidentally serving a grid world under this name.
 */
export async function regionWorld() {
    const world = await prisma.world.findUnique({ where: { name: "main-b" } });
    if (!world || world.kind !== "region")
        throw coded("World not seeded yet.", "NO_WORLD");
    return world;
}
/**
 * Phase 23: protected trade-castle tiles, as a "x,y" set. Deliberately
 * uncached (at most five rows; one indexed query): castles are seeded once,
 * and every conquest check must see the truth, including in tests that seed
 * mid-suite.
 */
export async function castleTileSet(worldId) {
    const rows = await prisma.tradeCastle.findMany({ where: { worldId }, select: { x: true, y: true } });
    return new Set(rows.map((r) => `${r.x},${r.y}`));
}
export async function isCastleTile(worldId, x, y) {
    const row = await prisma.tradeCastle.findFirst({ where: { worldId, x, y }, select: { id: true } });
    return row !== null;
}
/**
 * Phase 23: the protected neutral trade castles. Permanent public locations —
 * every ruler may know and use them, so no scouting gate applies. Map Phase 13:
 * grid-only feature; region-world rulers get a clear refusal.
 */
export async function listTradeCastles(userId) {
    const player = await prisma.player.findUnique({ where: { userId }, select: { id: true, worldId: true } });
    const world = await gridWorldOf(prisma, player ?? { worldId: null });
    const rows = await prisma.tradeCastle.findMany({
        where: { worldId: world.id },
        select: { id: true, name: true, x: true, y: true },
        orderBy: { name: "asc" },
    });
    return rows;
}
export async function getWorldMeta(userId) {
    const player = await prisma.player.findUnique({ where: { userId } });
    // Map Phase 13: meta follows the ruler's own world; every grid-shaped read
    // below refuses region worlds with NOT_AVAILABLE_IN_WORLD.
    const world = await worldOfPlayer(prisma, player ?? { worldId: null });
    const tileCount = await prisma.tile.count({ where: { worldId: world.id } });
    const capital = player
        ? await prisma.tile.findFirst({
            where: { worldId: world.id, ownerPlayerId: player.id, isCapital: true },
            select: { x: true, y: true },
        })
        : null;
    return {
        id: world.id,
        name: world.name,
        kind: world.kind,
        size: world.size,
        tileCount,
        myCapital: capital,
        // Client fetch tuning (single source of truth stays server-side).
        chunkSize: gameConfig.world.chunkSize,
        maxViewportTiles: gameConfig.world.maxViewportTiles,
        startingRegionCount: gameConfig.world.startingRegionCount,
    };
}
export async function getTiles(userId, minX, maxX, minY, maxY) {
    const player = await prisma.player.findUnique({ where: { userId }, select: { id: true, worldId: true } });
    const world = await gridWorldOf(prisma, player ?? { worldId: null });
    // Validate before touching tiles: integers, ordered, inside world.
    for (const v of [minX, maxX, minY, maxY]) {
        if (!Number.isInteger(v))
            throw coded("Viewport must be integers.", "VALIDATION");
    }
    if (minX > maxX || minY > maxY)
        throw coded("Viewport min must be <= max.", "VALIDATION");
    if (!inBounds(world.size, minX, minY) || !inBounds(world.size, maxX, maxY)) {
        throw coded("Viewport outside world bounds.", "OUT_OF_BOUNDS");
    }
    const area = (maxX - minX + 1) * (maxY - minY + 1);
    if (area > gameConfig.world.maxViewportTiles) {
        throw coded(`Viewport too large (max ${gameConfig.world.maxViewportTiles} tiles).`, "VIEWPORT_TOO_LARGE");
    }
    // Single ordered query; owner displayName joined (no N+1). Buildings come
    // back typed and leveled so the map can draw the structures that actually
    // exist (Phase 17) instead of an anonymous count.
    const [tiles, landmarks, explored] = await Promise.all([
        prisma.tile.findMany({
            where: { worldId: world.id, x: { gte: minX, lte: maxX }, y: { gte: minY, lte: maxY } },
            select: {
                x: true,
                y: true,
                terrain: true,
                isCapital: true,
                buildings: { select: { type: true, level: true }, orderBy: { level: "desc" } },
                owner: { select: { id: true, displayName: true, classId: true } },
            },
            orderBy: [{ y: "asc" }, { x: "asc" }],
        }),
        prisma.landmark.findMany({
            where: { worldId: world.id, x: { gte: minX, lte: maxX }, y: { gte: minY, lte: maxY } },
            select: { x: true, y: true, kind: true, name: true, radius: true },
        }),
        // Phase 20: personal fog of war. Owned ground and home ground around it
        // plus scouted tiles read as explored; everything else gets the veil.
        player
            ? exploredSet(player.id, world.id, minX, maxX, minY, maxY)
            : Promise.resolve(new Set()),
    ]);
    const landmarkAt = new Map(landmarks.map((l) => [`${l.x},${l.y}`, l]));
    return {
        world: { size: world.size },
        tiles: tiles.map((t) => ({
            x: t.x,
            y: t.y,
            terrain: t.terrain,
            isCapital: t.isCapital,
            buildingCount: t.buildings.length,
            buildings: t.buildings.map((b) => ({ type: b.type, level: b.level })),
            landmark: landmarkAt.get(`${t.x},${t.y}`) ?? null,
            owner: t.owner ? { id: t.owner.id, displayName: t.owner.displayName, archetype: t.owner.classId } : null,
            explored: explored.has(`${t.x},${t.y}`),
        })),
    };
}
// Phase 17: every strategic location in the world, each carrying its current
// holder (derived from the anchor tile, never stored on the landmark). Bounded
// by landmarkBudget(size) so this stays a single small payload.
export async function getLandmarks(userId) {
    const player = await prisma.player.findUnique({ where: { userId }, select: { id: true, worldId: true } });
    const world = await gridWorldOf(prisma, player ?? { worldId: null });
    const rows = await prisma.landmark.findMany({
        where: { worldId: world.id },
        select: { x: true, y: true, kind: true, name: true, radius: true },
        orderBy: [{ y: "asc" }, { x: "asc" }],
    });
    // Anchors are read from Tile rather than joined, so Landmark stays a purely
    // additive table with no relation to the ownership data it must never touch.
    const anchors = rows.length
        ? await prisma.tile.findMany({
            where: { worldId: world.id, OR: rows.map((r) => ({ x: r.x, y: r.y })) },
            select: { x: true, y: true, ownerPlayerId: true, isCapital: true, terrain: true },
        })
        : [];
    const anchorAt = new Map(anchors.map((a) => [`${a.x},${a.y}`, a]));
    const owners = anchors.map((a) => a.ownerPlayerId).filter((id) => !!id);
    const players = owners.length
        ? await prisma.player.findMany({ where: { id: { in: [...new Set(owners)] } }, select: { id: true, displayName: true } })
        : [];
    const nameOf = new Map(players.map((p) => [p.id, p.displayName]));
    return {
        world: { size: world.size },
        myPlayerId: player?.id ?? null,
        landmarks: rows.map((r) => {
            const anchor = anchorAt.get(`${r.x},${r.y}`);
            const holderId = anchor?.ownerPlayerId ?? null;
            return {
                x: r.x,
                y: r.y,
                kind: r.kind,
                name: r.name,
                radius: r.radius,
                terrain: anchor?.terrain ?? "plains",
                isCapital: anchor?.isCapital ?? false,
                heldBy: holderId ? { id: holderId, displayName: nameOf.get(holderId) ?? "Unknown" } : null,
            };
        }),
    };
}
// Phase 17: where every ruler's garrison actually stands, so the map can draw
// armies on real tiles instead of implying them from ownership.
//
// Only the POSITION and the STRENGTH are published, never the composition. The
// map needs to show that a host is quartered somewhere and roughly how large it
// is; handing out the defender's exact order of battle would be a cheat vector
// the game has no fog-of-war rule to justify.
//
// Armies created before Phase 17 have no stored position; those read as their
// ruler's capital, which is where a garrison with nowhere else to be belongs.
export async function getArmyPositions(userId) {
    const player = await prisma.player.findUnique({ where: { userId }, select: { id: true, worldId: true } });
    const world = await gridWorldOf(prisma, player ?? { worldId: null });
    const rows = await prisma.army.findMany({
        // Player carries no world foreign key, so the world is reached through the
        // land its ruler holds â€” which is also the only set worth drawing.
        where: { player: { ownedTiles: { some: { worldId: world.id } } } },
        select: {
            playerId: true,
            locationX: true,
            locationY: true,
            units: { select: { count: true } },
            player: { select: { displayName: true } },
        },
    });
    const unplaced = rows.filter((r) => r.locationX == null || r.locationY == null);
    // One lookup for every unplaced garrison, not one per row.
    const capitals = unplaced.length
        ? await prisma.tile.findMany({
            where: { worldId: world.id, isCapital: true, ownerPlayerId: { in: unplaced.map((r) => r.playerId) } },
            select: { x: true, y: true, ownerPlayerId: true },
        })
        : [];
    const capitalOf = new Map(capitals.map((c) => [c.ownerPlayerId, { x: c.x, y: c.y }]));
    const armies = rows.flatMap((r) => {
        const at = r.locationX != null && r.locationY != null
            ? { x: r.locationX, y: r.locationY }
            : (r.playerId ? capitalOf.get(r.playerId) : undefined) ?? null;
        if (!at)
            return [];
        return [
            {
                playerId: r.playerId,
                displayName: r.player.displayName,
                x: at.x,
                y: at.y,
                strength: r.units.reduce((s, u) => s + u.count, 0),
            },
        ];
    });
    return { myPlayerId: player?.id ?? null, armies };
}
const MINIMAP_TERRAIN = ["plains", "forest", "hill", "mountain", "water"];
// 36 single-character owner slots; beyond that tiles are drawn as unattributed.
const MINIMAP_OWNER_SLOTS = 36;
// Whole-world overview for the minimap in two compact strings (one char per
// tile): terrain codes and owner slots. 256x256 = 65,536 chars each (~64 KB),
// far cheaper than a per-tile JSON array and enough for a full-map overview.
export async function getMinimap(userId) {
    const player = await prisma.player.findUnique({ where: { userId }, select: { id: true, worldId: true } });
    const world = await gridWorldOf(prisma, player ?? { worldId: null });
    const tiles = await prisma.tile.findMany({
        where: { worldId: world.id },
        select: { x: true, y: true, terrain: true, isCapital: true, ownerPlayerId: true },
        orderBy: [{ y: "asc" }, { x: "asc" }],
    });
    const size = world.size;
    const terrain = new Array(size * size).fill("4");
    const owners = new Array(size * size).fill(".");
    const slotOf = new Map();
    const idOf = [];
    const capitals = [];
    for (const t of tiles) {
        const i = t.y * size + t.x;
        if (i < 0 || i >= size * size)
            continue;
        const code = MINIMAP_TERRAIN.indexOf(t.terrain);
        terrain[i] = String(code < 0 ? 4 : code);
        if (!t.ownerPlayerId)
            continue;
        let slot = slotOf.get(t.ownerPlayerId);
        if (!slot) {
            if (idOf.length >= MINIMAP_OWNER_SLOTS)
                slot = "?";
            else {
                slot = idOf.length.toString(36);
                idOf.push(t.ownerPlayerId);
                slotOf.set(t.ownerPlayerId, slot);
            }
        }
        owners[i] = slot;
        if (t.isCapital)
            capitals.push({ x: t.x, y: t.y });
    }
    const players = idOf.length
        ? await prisma.player.findMany({ where: { id: { in: idOf } }, select: { id: true, displayName: true } })
        : [];
    const byId = new Map(players.map((p) => [p.id, p.displayName]));
    return {
        size,
        terrain: terrain.join(""),
        owners: owners.join(""),
        // Ids ride along with the names so the minimap can key a colour to the
        // same stable faction identity the main map uses, instead of re-deriving
        // it from a display name two rulers could share.
        ownerIds: idOf,
        ownerNames: idOf.map((id) => byId.get(id) ?? "Unknown"),
        myPlayerSlot: player ? (slotOf.get(player.id) ?? null) : null,
        capitals,
    };
}
// ---------------------------------------------------------------------------
// Map Phase 13: region-world reads.
// ---------------------------------------------------------------------------
/**
 * The ten approved starting areas with their six frozen regions each. Public
 * geometry (the map draws the blue outlines from exactly this); `reservedBy`
 * is the only per-ruler datum.
 */
export async function getSpawns(userId) {
    const world = await regionWorld();
    const spawns = await prisma.kingdomSpawn.findMany({
        where: { worldId: world.id },
        orderBy: { spawnIndex: "asc" },
        select: {
            spawnIndex: true,
            name: true,
            centerX: true,
            centerY: true,
            radius: true,
            reservedBy: { select: { id: true, displayName: true } },
            castleTile: { select: { regionKey: true } },
            tiles: {
                select: { ord: true, tile: { select: { regionKey: true } } },
                orderBy: { ord: "asc" },
            },
        },
    });
    // Phase 25: spawn geometry stays public, but who reserved a starting area
    // (and therefore which hidden regions belong to them) is only revealed once
    // the caller has discovered at least one of that spawn's regions.
    let discovered = null;
    if (userId) {
        const player = await prisma.player.findUnique({
            where: { userId },
            select: { id: true, worldId: true, spawnId: true },
        });
        if (player?.worldId === world.id)
            discovered = await ensureDiscoveredRegionSet(player);
    }
    return {
        world: { name: world.name, kind: world.kind },
        spawns: spawns.map((s) => {
            const visible = !!discovered && s.tiles.some((t) => !!t.tile.regionKey && discovered.has(t.tile.regionKey));
            return {
                index: s.spawnIndex,
                name: s.name,
                center: { x: s.centerX, y: s.centerY },
                radius: s.radius,
                castleRegionKey: s.castleTile.regionKey ?? "",
                regionKeys: s.tiles.map((t) => t.tile.regionKey ?? ""),
                reservedBy: visible && s.reservedBy ? { playerId: s.reservedBy.id, displayName: s.reservedBy.displayName } : null,
            };
        }),
    };
}
/**
 * Sparse region-world state for the map: only regions that carry something
 * (an owner, a capital flag, buildings, or an army standing on them) are
 * listed. All ownership here is read from the tile rows themselves — the map
 * can never disagree with what the server actually granted.
 */
export async function getRegionMap(userId) {
    const [world, player] = await Promise.all([
        regionWorld(),
        prisma.player.findUnique({ where: { userId }, select: { id: true, worldId: true, spawnId: true } }),
    ]);
    // Phase 25: only a ruler who actually lives in this region world gets a
    // private discovery state. A grid ruler (or a missing player) sees no
    // gameplay rows at all; the map page never offers region gameplay to them.
    const inWorld = !!player && player.worldId === world.id;
    if (inWorld && player)
        await advanceRegionScoutForPlayer(player.id);
    const discovered = inWorld && player ? await ensureDiscoveredRegionSet(player) : new Set();
    const [tiles, landmarks, armies, regionCount] = await Promise.all([
        prisma.tile.findMany({
            where: {
                worldId: world.id,
                OR: [{ ownerPlayerId: { not: null } }, { isCapital: true }, { buildings: { some: {} } }],
            },
            select: {
                regionKey: true,
                x: true,
                y: true,
                isCapital: true,
                ownerPlayerId: true,
                buildings: { select: { type: true, level: true }, orderBy: [{ level: "desc" }, { type: "asc" }] },
            },
        }),
        prisma.landmark.findMany({
            where: { worldId: world.id },
            select: { x: true, y: true, kind: true, name: true },
        }),
        prisma.army.findMany({
            where: { locationX: { not: null }, locationY: { not: null }, player: { worldId: world.id } },
            select: { id: true, playerId: true, locationX: true, locationY: true, units: { select: { count: true } } },
        }),
        prisma.tile.count({ where: { worldId: world.id } }),
    ]);
    // Sparse rows are filtered against the caller's PRIVATE discovery set before
    // anything is serialized. Hidden regions keep only their public geometry.
    const visibleTiles = tiles.filter((t) => !!t.regionKey && discovered.has(t.regionKey));
    const regionKeyByCoord = new Map(visibleTiles.map((t) => [`${t.x},${t.y}`, t.regionKey]));
    const landmarkByCoord = new Map(landmarks
        .filter((l) => discovered.has(regionKeyByCoord.get(`${l.x},${l.y}`) ?? ""))
        .map((l) => [`${l.x},${l.y}`, { kind: l.kind, name: l.name }]));
    // An army may stand on a region that carries nothing else (after later
    // phases); resolve those coordinates too so every army has a region key.
    const missing = [...new Set(armies.map((a) => `${a.locationX},${a.locationY}`).filter((c) => !regionKeyByCoord.has(c)))];
    if (missing.length) {
        const coords = missing.map((c) => {
            const [x, y] = c.split(",").map(Number);
            return { x: x, y: y };
        });
        const extra = await prisma.tile.findMany({
            where: { worldId: world.id, OR: coords },
            select: { x: true, y: true, regionKey: true },
        });
        for (const t of extra)
            regionKeyByCoord.set(`${t.x},${t.y}`, t.regionKey);
    }
    const regions = visibleTiles.map((t) => ({
        regionKey: t.regionKey ?? "",
        ownerId: t.ownerPlayerId,
        isCapital: t.isCapital,
        buildings: t.buildings.map((b) => ({ type: b.type, level: b.level })),
        landmark: landmarkByCoord.get(`${t.x},${t.y}`) ?? null,
    }));
    const armyViews = armies.flatMap((a) => {
        const key = regionKeyByCoord.get(`${a.locationX},${a.locationY}`);
        if (!key || !discovered.has(key))
            return [];
        return [{ id: a.id, playerId: a.playerId, regionKey: key, strength: a.units.reduce((s, u) => s + u.count, 0) }];
    });
    const ownerIds = [
        ...new Set([
            ...(player ? [player.id] : []),
            ...(regions.map((r) => r.ownerId).filter((id) => !!id)),
            ...armyViews.map((a) => a.playerId),
        ]),
    ];
    const players = ownerIds.length
        ? await prisma.player.findMany({ where: { id: { in: ownerIds } }, select: { id: true, displayName: true } })
        : [];
    return {
        world: { name: world.name, kind: world.kind, regionCount },
        myPlayerId: player?.id ?? null,
        players: players.map((p) => ({ id: p.id, displayName: p.displayName })),
        regions,
        armies: armyViews,
        discoveredRegionKeys: sortRegionKeys(discovered),
    };
}
// Re-export for callers that used the old local helper (scripts/tests).
export { mainWorld };
//# sourceMappingURL=service.js.map