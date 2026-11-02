// Centralized unit definitions (Phase 7, overhauled by Phase 16).
// Phase 16: recruiting a unit requires the equipment listed in `equipment` to be
// crafted first; the items are consumed on recruitment (real resource sink).
// Units also carry a role, a counter profile, a march speed, and both food and
// gold upkeep.

export const UNIT_IDS = [
  "militia",
  "scout",
  "swordsman",
  "spearman",
  "archer",
  "crossbowman",
  "knight",
  "siege",
] as const;
export type UnitId = (typeof UNIT_IDS)[number];

export type UnitRole = "infantry" | "skirmisher" | "ranged" | "cavalry" | "siege";

export type EquipmentRequirement = { itemId: string; per: number };

export type UnitDef = {
  id: UnitId;
  name: string;
  description: string;
  role: UnitRole;
  attack: number;
  defense: number;
  /** Relative march speed; the slowest unit in a march sets the pace. */
  speed: number;
  upkeepFoodPerHour: number;
  upkeepGoldPerHour: number;
  cost: { gold: number; food: number; wood: number };
  /** Crafted items consumed on recruitment: ceil(count / per) of each. */
  equipment: EquipmentRequirement[];
};

export const UNIT_DEFS: Record<UnitId, UnitDef> = {
  militia: {
    id: "militia", name: "Militia", description: "Cheap levy infantry. No equipment needed.",
    role: "infantry", attack: 2, defense: 3, speed: 1,
    upkeepFoodPerHour: 0.5, upkeepGoldPerHour: 0, cost: { gold: 10, food: 5, wood: 0 }, equipment: [],
  },
  scout: {
    id: "scout", name: "Scout", description: "Very fast, fragile. Sets the pace of a march.",
    role: "skirmisher", attack: 2, defense: 1, speed: 2.2,
    upkeepFoodPerHour: 0.6, upkeepGoldPerHour: 0.2, cost: { gold: 20, food: 4, wood: 0 }, equipment: [],
  },
  swordsman: {
    id: "swordsman", name: "Swordsman", description: "Line infantry. Needs Iron Swords.",
    role: "infantry", attack: 5, defense: 5, speed: 1,
    upkeepFoodPerHour: 0.9, upkeepGoldPerHour: 0.2,
    cost: { gold: 30, food: 12, wood: 0 }, equipment: [{ itemId: "iron_sword", per: 3 }],
  },
  spearman: {
    id: "spearman", name: "Spearman", description: "Anti-cavalry infantry. Needs Iron Spears.",
    role: "infantry", attack: 4, defense: 6, speed: 0.95,
    upkeepFoodPerHour: 0.8, upkeepGoldPerHour: 0.1,
    cost: { gold: 25, food: 10, wood: 5 }, equipment: [{ itemId: "iron_spear", per: 3 }],
  },
  archer: {
    id: "archer", name: "Archer", description: "Ranged support. Needs Oak Bows.",
    role: "ranged", attack: 5, defense: 2, speed: 1,
    upkeepFoodPerHour: 0.8, upkeepGoldPerHour: 0.1,
    cost: { gold: 25, food: 10, wood: 0 }, equipment: [{ itemId: "oak_bow", per: 3 }],
  },
  crossbowman: {
    id: "crossbowman", name: "Crossbowman", description: "Heavy ranged. Needs Crossbows.",
    role: "ranged", attack: 8, defense: 3, speed: 0.85,
    upkeepFoodPerHour: 1.2, upkeepGoldPerHour: 0.4,
    cost: { gold: 55, food: 15, wood: 10 }, equipment: [{ itemId: "crossbow", per: 2 }],
  },
  knight: {
    id: "knight", name: "Knight", description: "Heavy cavalry. Needs Warhorses and Plate Armor.",
    role: "cavalry", attack: 11, defense: 9, speed: 1.5,
    upkeepFoodPerHour: 2.2, upkeepGoldPerHour: 1,
    cost: { gold: 90, food: 30, wood: 0 },
    equipment: [{ itemId: "warhorse", per: 1 }, { itemId: "plate_armor", per: 2 }],
  },
  siege: {
    id: "siege", name: "Siege Engine", description: "Slow wall-breaker. Needs a Siege Kit.",
    role: "siege", attack: 14, defense: 2, speed: 0.5,
    upkeepFoodPerHour: 3, upkeepGoldPerHour: 1,
    cost: { gold: 150, food: 40, wood: 60 }, equipment: [{ itemId: "siege_kit", per: 1 }],
  },
};

// Counter profile: multiplier applied to a unit type's attack against each
// defender role. Read by the deterministic resolver (no hidden modifiers).
export const COUNTERS: Record<UnitId, Partial<Record<UnitRole, number>>> = {
  militia: {},
  scout: { siege: 1.5 },
  swordsman: { infantry: 1.15 },
  spearman: { cavalry: 2 },
  archer: { infantry: 1.25 },
  crossbowman: { infantry: 1.4, cavalry: 1.1 },
  knight: { ranged: 1.5, skirmisher: 1.3 },
  siege: { infantry: 1.1 },
};

export const ARMY_BASE_CAPACITY = 30;
// Grace before desertion starts; power reduced while starving.
export const STARVE_GRACE_MS = 24 * 3_600_000;
export const STARVE_POWER_MULT = 0.75;
export const FAMINE_POWER_MULT = 0.5;
// One weakest unit deserts per 6h beyond grace.
export const DESERT_EVERY_MS = 6 * 3_600_000;

export function getUnitDef(type: string): UnitDef {
  const def = (UNIT_DEFS as Record<string, UnitDef>)[type];
  if (!def) throw new Error(`Unknown unit: ${type}`);
  return def;
}

export function isUnitId(type: string): type is UnitId {
  return Object.prototype.hasOwnProperty.call(UNIT_DEFS, type);
}

export type ArmyComposition = Record<string, number>;

export type ArmyStats = {
  attack: number;
  defense: number;
  upkeepFoodPerHour: number;
  upkeepGoldPerHour: number;
  count: number;
  /** Slowest unit speed in the composition (1 when empty). */
  speed: number;
  /** Counter multiplier of `attackerType` against this composition. */
  counterMultiplier: (attackerType: string) => number;
};

export function armyStats(units: ArmyComposition): ArmyStats {
  let attack = 0;
  let defense = 0;
  let upkeepFoodPerHour = 0;
  let upkeepGoldPerHour = 0;
  let count = 0;
  let speed = Infinity;
  const roleTotals: Partial<Record<UnitRole, number>> = {};
  for (const [type, n] of Object.entries(units)) {
    if (n <= 0) continue;
    const def = getUnitDef(type);
    attack += def.attack * n;
    defense += def.defense * n;
    upkeepFoodPerHour += def.upkeepFoodPerHour * n;
    upkeepGoldPerHour += def.upkeepGoldPerHour * n;
    count += n;
    speed = Math.min(speed, def.speed);
    roleTotals[def.role] = (roleTotals[def.role] ?? 0) + n;
  }
  return {
    attack,
    defense,
    upkeepFoodPerHour,
    upkeepGoldPerHour,
    count,
    speed: count > 0 ? speed : 1,
    counterMultiplier: (attackerType: string) => {
      if (count === 0) return 1;
      const profile = COUNTERS[getUnitDef(attackerType).id] ?? {};
      let acc = 0;
      for (const [role, n] of Object.entries(roleTotals)) {
        acc += (profile[role as UnitRole] ?? 1) * (n as number);
      }
      return acc / count;
    },
  };
}

// Total food+gold upkeep per hour, already multiplied by the ruler's upkeep
// modifier. Consumed by the lazily-settled upkeep path.
export function upkeepFor(units: ArmyComposition, upkeepMult = 1) {
  const s = armyStats(units);
  return {
    foodPerHour: s.upkeepFoodPerHour * upkeepMult,
    goldPerHour: s.upkeepGoldPerHour * upkeepMult,
  };
}

// Weakest-first order for desertion (lowest attack, then lowest defense).
export function weakestFirst(types: string[]): string[] {
  return [...types].sort((a, b) => {
    const da = getUnitDef(a);
    const db = getUnitDef(b);
    return da.attack - db.attack || da.defense - db.defense;
  });
}
