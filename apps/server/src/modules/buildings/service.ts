import { Prisma } from "@prisma/client";
import { prisma } from "../../app.js";
import { BUILD_SLOTS, BUILDING_DEFS, BUILDING_IDS, getBuildingDef, type BuildingCost } from "../../game/buildings/config.js";
import { recordProgress } from "../quests/service.js";
import { RESOURCE_IDS, type ResourceId } from "../../game/economy/config.js";
import { spendResourcesAtomic } from "../economy/service.js";
import { archetypeModifiers } from "../../game/rulers/archetypes.js";
import { gridWorldOf, regionWorldOf } from "../world/resolve.js";
import { canReadRegion } from "../world/discovery.js";

function coded(message: string, code: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

export type BuildingModifiers = {
  /** Summed level of the producing building behind each resource (0 = no income). */
  productionLevels: Record<ResourceId, number>;
  /** Additive storage-cap fraction from warehouses. */
  caps: number;
  /** Flat army capacity from barracks. */
  capacity: number;
};

// Single application point for building effects. Phase 16: production is the
// summed level of the producing building per resource (not a percentage bonus).
export async function getBuildingModifiers(
  playerId: string,
  db: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<BuildingModifiers> {
  const rows = await db.territoryBuilding.findMany({ where: { tile: { ownerPlayerId: playerId } } });
  const productionLevels = Object.fromEntries(RESOURCE_IDS.map((r) => [r, 0])) as Record<ResourceId, number>;
  let caps = 0;
  let capacity = 0;
  for (const row of rows) {
    const def = getBuildingDef(row.type);
    if (def.produces) productionLevels[def.produces] += row.level;
    caps += def.capBonusPerLevel * row.level;
    capacity += def.capacityPerLevel * row.level;
  }
  return { productionLevels, caps, capacity };
}

// Effective build slots for a tile, including the ruler archetype bonus.
export function buildSlotsFor(tile: { isCapital: boolean }, archetypeId: string): number {
  const base = tile.isCapital ? BUILD_SLOTS.capital : BUILD_SLOTS.normal;
  return base + archetypeModifiers(archetypeId).buildSlotsBonus;
}

// Ruler archetype cost discount applied to every build/upgrade.
export function applyBuildCost(cost: BuildingCost, archetypeId: string): BuildingCost {
  const m = archetypeModifiers(archetypeId).buildCostMult;
  return {
    gold: Math.ceil(cost.gold * m),
    wood: Math.ceil(cost.wood * m),
    stone: Math.ceil(cost.stone * m),
  };
}

async function ownedTile(tx: Prisma.TransactionClient, worldId: string, x: number, y: number, playerId: string) {
  const tile = await tx.tile.findUnique({ where: { worldId_x_y: { worldId, x, y } } });
  if (!tile) throw coded("Tile not found.", "NOT_FOUND");
  if (tile.ownerPlayerId !== playerId) throw coded("You do not own this tile.", "NOT_OWNER");
  return tile;
}

async function ownedRegionTile(tx: Prisma.TransactionClient, worldId: string, regionKey: string, playerId: string) {
  const tile = await tx.tile.findUnique({ where: { worldId_regionKey: { worldId, regionKey } } });
  if (!tile) throw coded("Region not found.", "NOT_FOUND");
  if (tile.ownerPlayerId !== playerId) throw coded("You do not own this region.", "NOT_OWNER");
  return tile;
}

// Map Phase 13: legacy raw-coordinate routes are grid-only; region routes
// require the ruler's kingdom to actually live in the region world. A grid
// ruler (worldId NULL, or pointing at a grid world) is refused directly with
// the clear code — never with a confusing NO_WORLD or NOT_FOUND (shared
// implementation in modules/world/resolve.ts, Map Phase 13B).
async function regionWorldId(tx: Prisma.TransactionClient, player: { worldId: string | null }): Promise<string> {
  return (await regionWorldOf(tx, player)).id;
}

type TileForView = {
  x: number;
  y: number;
  regionKey: string | null;
  isCapital: boolean;
  ownerPlayerId: string | null;
  owner: { displayName: string } | null;
  buildings: { type: string; level: number }[];
};

function buildingView(tile: TileForView, player: { id: string; classId: string }) {
  const isOwner = tile.ownerPlayerId === player.id;
  const slots = buildSlotsFor(tile, player.classId);
  const owned = new Map(tile.buildings.map((b) => [b.type, b.level]));
  return {
    isOwner,
    slotsUsed: tile.buildings.length,
    slots,
    buildings: tile.buildings.map((b) => ({ type: b.type, level: b.level })),
    available: BUILDING_IDS.map((id) => {
      const def = BUILDING_DEFS[id];
      const level = owned.get(id) ?? 0;
      return {
        type: id,
        name: def.name,
        description: def.description,
        level,
        maxLevel: def.maxLevel,
        produces: def.produces,
        basePerHourPerLevel: def.basePerHourPerLevel,
        ratePerHour: def.produces ? def.basePerHourPerLevel * level : 0,
        nextRatePerHour: def.produces && level < def.maxLevel ? def.basePerHourPerLevel * (level + 1) : 0,
        nextCost: level < def.maxLevel ? applyBuildCost(def.costFor(level + 1), player.classId) : null,
      };
    }),
  };
}

export async function listBuildings(userId: string, x: number, y: number) {
  const player = await prisma.player.findUnique({ where: { userId } });
  if (!player) throw coded("No character yet.", "NO_PLAYER");
  const world = await gridWorldOf(prisma, player);
  const tile = await prisma.tile.findUnique({
    where: { worldId_x_y: { worldId: world.id, x, y } },
    include: { buildings: true, owner: { select: { displayName: true } } },
  });
  if (!tile) throw coded("Tile not found.", "NOT_FOUND");
  return {
    tile: { x, y, isCapital: tile.isCapital, owner: tile.owner ? { displayName: tile.owner.displayName } : null },
    ...buildingView(tile, player),
  };
}

/** Map Phase 13: the same view keyed by the region world's public region id. */
export async function listBuildingsRegion(userId: string, regionKey: string) {
  const player = await prisma.player.findUnique({ where: { userId } });
  if (!player) throw coded("No character yet.", "NO_PLAYER");
  const worldId = await regionWorldId(prisma, player);
  const tile = await prisma.tile.findUnique({
    where: { worldId_regionKey: { worldId, regionKey } },
    include: { buildings: true, owner: { select: { displayName: true } } },
  });
  if (!tile) throw coded("Region not found.", "NOT_FOUND");
  // Phase 25 fog: a hidden region's buildings (and owner name) are not readable.
  if (!(await canReadRegion(player.id, worldId, regionKey, tile.ownerPlayerId))) {
    throw coded("Region not found.", "NOT_FOUND");
  }
  return {
    tile: { regionKey, isCapital: tile.isCapital, owner: tile.owner ? { displayName: tile.owner.displayName } : null },
    ...buildingView(tile, player),
  };
}

type TileResolver = (
  tx: Prisma.TransactionClient,
  player: { id: string; classId: string; worldId: string | null },
) => Promise<{ id: string; worldId: string; x: number; y: number; regionKey: string | null; isCapital: boolean }>;

// Region worlds log region ids; grid worlds keep logging coordinates.
function regionOrCoords(tile: { x: number; y: number; regionKey: string | null }) {
  return tile.regionKey ? { regionKey: tile.regionKey } : { x: tile.x, y: tile.y };
}

async function constructAt(userId: string, type: string, resolve: TileResolver) {
  const def = getBuildingDef(type);
  const result = await prisma.$transaction(async (tx) => {
    const player = await tx.player.findUnique({ where: { userId } });
    if (!player) throw coded("No character yet.", "NO_PLAYER");
    const tile = await resolve(tx, player);
    const existing = await tx.territoryBuilding.findUnique({ where: { tileId_type: { tileId: tile.id, type } } });
    if (existing) throw coded("Building already exists here.", "DUPLICATE_BUILDING");
    if (type === "scout_hq") {
      // One persisted frontier scout per ruler, and only in the region world.
      const world = await tx.world.findUnique({ where: { id: tile.worldId }, select: { kind: true } });
      if (world?.kind !== "region") {
        throw coded("Scout Headquarters can only be built in the region world.", "NOT_AVAILABLE_IN_WORLD");
      }
      const otherHq = await tx.territoryBuilding.findFirst({
        where: { type: "scout_hq", tile: { ownerPlayerId: player.id } },
        select: { id: true },
      });
      if (otherHq) throw coded("You already have a Scout Headquarters.", "DUPLICATE_BUILDING");
    }
    const count = await tx.territoryBuilding.count({ where: { tileId: tile.id } });
    const slots = tile.isCapital ? BUILD_SLOTS.capital : BUILD_SLOTS.normal;
    if (count >= slots) throw coded("No building slots left on this tile.", "NO_SLOT");
    const cost: BuildingCost = def.costFor(1);
    await spendResourcesAtomic(player.id, cost, tx);
    const row = await tx.territoryBuilding.create({ data: { tileId: tile.id, type, level: 1 } });
    if (type === "scout_hq" && tile.regionKey) {
      // The scout is born with its headquarters, in the SAME transaction.
      await tx.regionScout.upsert({
        where: { playerId: player.id },
        create: { playerId: player.id, worldId: tile.worldId, regionKey: tile.regionKey, status: "IDLE" },
        update: {},
      });
    }
    await tx.gameEventLog.create({
      data: {
        playerId: player.id,
        actorType: "USER",
        eventType: "building.constructed",
        payload: { ...regionOrCoords(tile), type, level: 1, costs: cost } as Prisma.InputJsonValue,
      },
    });
    return { type: row.type, level: row.level, playerId: player.id };
  });
  const { playerId: constructedBy, ...constructedRest } = result;
  await recordProgress(constructedBy, "build");
  return constructedRest;
}

export async function construct(userId: string, x: number, y: number, type: string) {
  return constructAt(userId, type, async (tx, player) => {
    const world = await gridWorldOf(tx, player);
    return ownedTile(tx, world.id, x, y, player.id);
  });
}

/** Map Phase 13: construct on a region the ruler owns. */
export async function constructRegion(userId: string, regionKey: string, type: string) {
  return constructAt(userId, type, async (tx, player) => {
    const worldId = await regionWorldId(tx, player);
    return ownedRegionTile(tx, worldId, regionKey, player.id);
  });
}

async function upgradeAt(userId: string, type: string, resolve: TileResolver) {
  const def = getBuildingDef(type);
  const result = await prisma.$transaction(async (tx) => {
    const player = await tx.player.findUnique({ where: { userId } });
    if (!player) throw coded("No character yet.", "NO_PLAYER");
    const tile = await resolve(tx, player);
    const row = await tx.territoryBuilding.findUnique({ where: { tileId_type: { tileId: tile.id, type } } });
    if (!row) throw coded("No such building here.", "NO_BUILDING");
    if (row.level >= def.maxLevel) throw coded("Building at max level.", "MAX_LEVEL");
    const cost: BuildingCost = def.costFor(row.level + 1);
    await spendResourcesAtomic(player.id, cost, tx);
    const updated = await tx.territoryBuilding.update({ where: { id: row.id }, data: { level: row.level + 1 } });
    await tx.gameEventLog.create({
      data: {
        playerId: player.id,
        actorType: "USER",
        eventType: "building.upgraded",
        payload: { ...regionOrCoords(tile), type, level: updated.level, costs: cost } as Prisma.InputJsonValue,
      },
    });
    return { type: updated.type, level: updated.level, playerId: player.id };
  });
  const { playerId: upgradedBy, ...upgradedRest } = result;
  await recordProgress(upgradedBy, "build");
  return upgradedRest;
}

export async function upgrade(userId: string, x: number, y: number, type: string) {
  return upgradeAt(userId, type, async (tx, player) => {
    const world = await gridWorldOf(tx, player);
    return ownedTile(tx, world.id, x, y, player.id);
  });
}

/** Map Phase 13: upgrade a building on a region the ruler owns. */
export async function upgradeRegion(userId: string, regionKey: string, type: string) {
  return upgradeAt(userId, type, async (tx, player) => {
    const worldId = await regionWorldId(tx, player);
    return ownedRegionTile(tx, worldId, regionKey, player.id);
  });
}
