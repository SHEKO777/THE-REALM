// Centralized item definitions. Items enter via crafting (resource sink).
// Phase 16: several items are also RECRUITMENT MATERIALS — recruiting certain
// units consumes them (see game/army/config.ts `equipment`). Equipment bonuses
// still feed totalPower through equipmentBonuses() (single source).

export const ITEM_IDS = [
  // Ruler equipment (equippable gear).
  "iron_sword",
  "steel_blade",
  "oak_bow",
  "iron_shield",
  "plate_armor",
  "lucky_amulet",
  // Recruitment materials (Phase 16).
  "iron_spear",
  "crossbow",
  "warhorse",
  "siege_kit",
  // Boss-tier gear (Phase 21): recipe-locked, never materials.
  "runeblade",
  "dragonscale_armor",
  "wyrmeye_amulet",
] as const;
export type ItemId = (typeof ITEM_IDS)[number];

export type EquipSlot = "weapon" | "armor" | "accessory";

export type ItemCost = { gold: number; wood: number; stone: number };

export type ItemDef = {
  id: ItemId;
  name: string;
  description: string;
  slot: EquipSlot;
  power: number; // equipment power contribution when equipped
  cost: ItemCost; // crafting cost
  /** True when the item is consumed to recruit units (as well as wearable). */
  material: boolean;
};

const def = (
  id: ItemId,
  name: string,
  description: string,
  slot: EquipSlot,
  power: number,
  cost: ItemCost,
  material = false,
): ItemDef => ({ id, name, description, slot, power, cost, material });

export const ITEM_DEFS: Record<ItemId, ItemDef> = {
  iron_sword: def("iron_sword", "Iron Sword", "+4 power. 3 Swordsman per sword.", "weapon", 4, { gold: 120, wood: 0, stone: 40 }, true),
  steel_blade: def("steel_blade", "Steel Blade", "+9 power.", "weapon", 9, { gold: 300, wood: 0, stone: 120 }),
  oak_bow: def("oak_bow", "Oak Bow", "+6 power. 3 Archers per bow.", "weapon", 6, { gold: 200, wood: 120, stone: 0 }, true),
  iron_shield: def("iron_shield", "Iron Shield", "+5 power.", "armor", 5, { gold: 150, wood: 0, stone: 80 }),
  plate_armor: def("plate_armor", "Plate Armor", "+11 power. 2 Knights per set.", "armor", 11, { gold: 400, wood: 0, stone: 200 }, true),
  lucky_amulet: def("lucky_amulet", "Lucky Amulet", "+3 power.", "accessory", 3, { gold: 250, wood: 50, stone: 50 }),
  iron_spear: def("iron_spear", "Iron Spear", "+3 power. 3 Spearmen per spear.", "weapon", 3, { gold: 60, wood: 0, stone: 20 }, true),
  crossbow: def("crossbow", "Crossbow", "+7 power. 2 Crossbowmen per crossbow.", "weapon", 7, { gold: 180, wood: 90, stone: 0 }, true),
  warhorse: def("warhorse", "Warhorse", "+8 power. 1 Knight per horse.", "accessory", 8, { gold: 350, wood: 60, stone: 0 }, true),
  siege_kit: def("siege_kit", "Siege Kit", "+6 power. 1 Siege Engine per kit.", "accessory", 6, { gold: 400, wood: 150, stone: 80 }, true),
  // Boss-tier gear: recipe-locked (see game/crafting/recipes.ts), never consumed.
  runeblade: def("runeblade", "Runeblade", "+16 power. Ember-etched greatblade.", "weapon", 16, { gold: 900, wood: 0, stone: 300 }),
  dragonscale_armor: def("dragonscale_armor", "Dragonscale Armor", "+18 power. Frost-wyrm scale plate.", "armor", 18, { gold: 1200, wood: 0, stone: 450 }),
  wyrmeye_amulet: def("wyrmeye_amulet", "Wyrmeye Amulet", "+12 power. A pale gem that watches back.", "accessory", 12, { gold: 800, wood: 100, stone: 100 }),
};

export function getItemDef(id: string): ItemDef {
  const d = (ITEM_DEFS as Record<string, ItemDef>)[id];
  if (!d) throw new Error(`Unknown item: ${id}`);
  return d;
}

export function isItemId(id: string): id is ItemId {
  return Object.prototype.hasOwnProperty.call(ITEM_DEFS, id);
}
