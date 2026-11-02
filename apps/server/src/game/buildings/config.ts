// Centralized building definitions (code enum like resources; no DB table).
// Phase 16: buildings are now the ONLY source of resource production. Each
// producing building carries its own base rate, so the economy reads exactly
// one place for "how much does a level-N X make".

export const BUILDING_IDS = [
  "farm",
  "sawmill",
  "quarry",
  "mine",
  "gem_mine",
  "warehouse",
  "barracks",
  "scout_hq",
] as const;
export type BuildingId = (typeof BUILDING_IDS)[number];

export type BuildingCost = { gold: number; wood: number; stone: number };

export type BuildingDef = {
  id: BuildingId;
  name: string;
  description: string;
  maxLevel: number;
  // Cost to reach `level` (1-based). Economy cost only; food/gems never spent here.
  costFor: (level: number) => BuildingCost;
  // Resource produced per hour at level 1 per building, or null for none.
  // Production scales linearly with the SUM of this building's levels across
  // every tile the ruler owns.
  produces: "gold" | "wood" | "stone" | "food" | "gems" | null;
  basePerHourPerLevel: number;
  // Additive storage-cap bonus per level (fraction of base cap).
  capBonusPerLevel: number;
  // Army capacity granted per level (barracks only).
  capacityPerLevel: number;
};

function scaled(base: BuildingCost, level: number): BuildingCost {
  const m = Math.pow(level, 1.6);
  return {
    gold: Math.ceil(base.gold * m),
    wood: Math.ceil(base.wood * m),
    stone: Math.ceil(base.stone * m),
  };
}

export const BUILDING_DEFS: Record<BuildingId, BuildingDef> = {
  farm: {
    id: "farm", name: "Farm", description: "Produces 18 food per hour per level.",
    maxLevel: 10, costFor: (l) => scaled({ gold: 60, wood: 40, stone: 0 }, l),
    produces: "food", basePerHourPerLevel: 18, capBonusPerLevel: 0, capacityPerLevel: 0,
  },
  sawmill: {
    id: "sawmill", name: "Sawmill", description: "Produces 14 wood per hour per level.",
    maxLevel: 10, costFor: (l) => scaled({ gold: 60, wood: 0, stone: 30 }, l),
    produces: "wood", basePerHourPerLevel: 14, capBonusPerLevel: 0, capacityPerLevel: 0,
  },
  quarry: {
    id: "quarry", name: "Quarry", description: "Produces 12 stone per hour per level.",
    maxLevel: 10, costFor: (l) => scaled({ gold: 70, wood: 30, stone: 0 }, l),
    produces: "stone", basePerHourPerLevel: 12, capBonusPerLevel: 0, capacityPerLevel: 0,
  },
  mine: {
    id: "mine", name: "Gold Mine", description: "Produces 8 gold per hour per level. Slow, but it never stops.",
    maxLevel: 10, costFor: (l) => scaled({ gold: 0, wood: 50, stone: 50 }, l),
    produces: "gold", basePerHourPerLevel: 8, capBonusPerLevel: 0, capacityPerLevel: 0,
  },
  gem_mine: {
    id: "gem_mine", name: "Gem Mine", description: "Produces 0.4 gems per hour per level. Rare and expensive.",
    maxLevel: 5, costFor: (l) => scaled({ gold: 250, wood: 80, stone: 120 }, l),
    produces: "gems", basePerHourPerLevel: 0.4, capBonusPerLevel: 0, capacityPerLevel: 0,
  },
  warehouse: {
    id: "warehouse", name: "Warehouse", description: "+20% storage cap per level.",
    maxLevel: 8, costFor: (l) => scaled({ gold: 50, wood: 50, stone: 20 }, l),
    produces: null, basePerHourPerLevel: 0, capBonusPerLevel: 0.2, capacityPerLevel: 0,
  },
  barracks: {
    id: "barracks", name: "Barracks", description: "+10 army capacity per level.",
    maxLevel: 8, costFor: (l) => scaled({ gold: 80, wood: 40, stone: 40 }, l),
    produces: null, basePerHourPerLevel: 0, capBonusPerLevel: 0, capacityPerLevel: 10,
  },
  // Phase 25: the real, persisted frontier-scout headquarters. One per ruler,
  // level 1 only, built on any owned region with a free slot. Cost 150 gold /
  // 100 wood / 50 stone. It produces nothing and grants no army capacity; its
  // sole effect is unlocking server-gated region scouting.
  scout_hq: {
    id: "scout_hq", name: "Scout Headquarters", description: "Unlocks frontier scouting. One per ruler.",
    maxLevel: 1, costFor: () => ({ gold: 150, wood: 100, stone: 50 }),
    produces: null, basePerHourPerLevel: 0, capBonusPerLevel: 0, capacityPerLevel: 0,
  },
};

// Slots per tile before the ruler's archetype buildSlotsBonus is applied.
export const BUILD_SLOTS = { capital: 6, normal: 3 };

export function getBuildingDef(type: string): BuildingDef {
  const def = (BUILDING_DEFS as Record<string, BuildingDef>)[type];
  if (!def) throw new Error(`Unknown building: ${type}`);
  return def;
}
