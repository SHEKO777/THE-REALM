// Phase D: NATIONS replace ruler archetypes as the player-facing faction system.
//
// A nation is a full gameplay identity: name, title, heraldry (colours +
// emblem), lore description, honest trade-offs, server-side stat growth, the
// complete gameplay modifier set (production, gold, build, capacity, attack,
// defense, upkeep, march speed, storage, scouting), and a signature starting
// hero.
//
// Balance is inherited, not re-rolled: each nation's stat growth and modifiers
// are the five validated Phase 16 profiles, so no nation is strictly better.
// The one NEW axis is scouting (march of the Pathfinder nation); it touches no
// combat or economy math, so parity on every contested axis is preserved by
// construction (see tests/nations.test.ts).
//
// `Player.classId` keeps storing the selected id (column name retained for
// migration safety); new rows store a NATION id. Legacy archetype ids resolve
// through LEGACY_ARCHETYPE_MAP, and pre-Phase-16 class ids through the old
// LEGACY_CLASS_MAP chain.

export const NATION_IDS = ["pyre", "mistral", "bulwark", "gilt", "keystone"] as const;
export type NationId = (typeof NATION_IDS)[number];

export type NationModifiers = {
  /** Multiplier on every production rate. */
  productionMult: number;
  /** Extra multiplier applied to gold production only. */
  goldMult: number;
  /** Multiplier on building construction/upgrade costs. */
  buildCostMult: number;
  /** Extra building slots on every owned tile. */
  buildSlotsBonus: number;
  /** Flat extra army capacity. */
  armyCapacityBonus: number;
  /** Multiplier on army attack power in battle. */
  armyAttackMult: number;
  /** Multiplier on army defense power in battle. */
  armyDefenseMult: number;
  /** Multiplier on army food upkeep. */
  upkeepMult: number;
  /** Multiplier on march speed (higher = faster). */
  marchSpeedMult: number;
  /** Multiplier on storage caps. */
  storageCapMult: number;
  /** Multiplier on scouting speed (higher = faster reveals). Neutral except Mistral. */
  scoutMult: number;
};

export type StartingHeroTemplate = {
  /** Stable key, unique per nation (used for idempotent creation). */
  key: string;
  name: string;
  title: string;
  rarity: "common" | "uncommon" | "rare" | "epic" | "legendary" | "mythic";
  lore: string;
  attack: number;
  defense: number;
  vitality: number;
  abilities: { id: string; name: string; description: string }[];
};

export type NationDef = {
  id: NationId;
  name: string;
  title: string;
  description: string;
  advantages: string[];
  disadvantages: string[];
  colors: { primary: string; secondary: string };
  emblem: string;
  baseAtk: number;
  baseDef: number;
  baseVit: number;
  growthAtk: number;
  growthDef: number;
  growthVit: number;
  modifiers: NationModifiers;
  startingHero: StartingHeroTemplate;
};

const NEUTRAL: NationModifiers = {
  productionMult: 1,
  goldMult: 1,
  buildCostMult: 1,
  buildSlotsBonus: 0,
  armyCapacityBonus: 0,
  armyAttackMult: 1,
  armyDefenseMult: 1,
  upkeepMult: 1,
  marchSpeedMult: 1,
  storageCapMult: 1,
  scoutMult: 1,
};

const mod = (over: Partial<NationModifiers>): NationModifiers => ({ ...NEUTRAL, ...over });

export const NATION_DEFS: Record<NationId, NationDef> = {
  pyre: {
    id: "pyre",
    name: "The Pyrelands",
    title: "The Cinder Throne",
    description:
      "Ash-stained clans who raise the finest war hosts in the realm and waste nothing on comfort — but their fields barely feed the armies they field.",
    advantages: ["+25% army attack", "+20 army capacity", "+15% march speed"],
    disadvantages: ["-20% resource production", "+10% army upkeep"],
    colors: { primary: "#e25822", secondary: "#2b2320" },
    emblem: "flame",
    baseAtk: 13,
    baseDef: 8,
    baseVit: 11,
    growthAtk: 1.2,
    growthDef: 1.1,
    growthVit: 1.5,
    modifiers: mod({ armyAttackMult: 1.25, armyCapacityBonus: 20, marchSpeedMult: 1.15, productionMult: 0.8, upkeepMult: 1.1 }),
    startingHero: {
      key: "pyre-vanguard",
      name: "Kaela Ashborn",
      title: "Vanguard of the Cinder Throne",
      rarity: "rare",
      lore: "First through every breach since the Ashen Ford, Kaela carries the Pact's ember standard and has never lowered it.",
      attack: 14,
      defense: 9,
      vitality: 12,
      abilities: [
        { id: "charge", name: "Charge", description: "Lead the vanguard: +15% army attack for this battle." },
        { id: "rally", name: "Rally", description: "Reform broken ranks: recover 10% of casualties after battle." },
      ],
    },
  },
  mistral: {
    id: "mistral",
    name: "The Mistral Coast",
    title: "The Salt Wind",
    description:
      "Seafarers and pathfinders who strike far and fast before the enemy knows the war has started — and map everything they touch.",
    advantages: ["+30% march speed", "+15% army attack", "+10% gold production", "+25% scouting speed"],
    disadvantages: ["-20% storage caps", "-15% army defense"],
    colors: { primary: "#2fa3a0", secondary: "#16323a" },
    emblem: "sail",
    baseAtk: 12,
    baseDef: 7,
    baseVit: 9,
    growthAtk: 1.2,
    growthDef: 1.1,
    growthVit: 1.5,
    modifiers: mod({ marchSpeedMult: 1.3, armyAttackMult: 1.15, armyDefenseMult: 0.85, storageCapMult: 0.8, goldMult: 1.1, scoutMult: 1.25 }),
    startingHero: {
      key: "mistral-pathfinder",
      name: "Sefarina Tidecaller",
      title: "Pathfinder of the Salt Wind",
      rarity: "rare",
      lore: "She charted the Sunken Fen by starlight and lived. No coast in the realm lacks her footprints.",
      attack: 12,
      defense: 8,
      vitality: 11,
      abilities: [
        { id: "volley", name: "Volley", description: "Signal-arrow barrage: +10% army attack for this battle." },
        { id: "scout", name: "Far Eyes", description: "Her marches scout 25% faster and reveal more." },
      ],
    },
  },
  bulwark: {
    id: "bulwark",
    name: "The Bulwark Holds",
    title: "The Standing Stone",
    description: "Mountain clans who hold what they take. Slow to grow, impossible to shift.",
    advantages: ["+30% army defense", "-15% army upkeep", "+15% storage caps"],
    disadvantages: ["-15% army attack", "-10% march speed"],
    colors: { primary: "#7d8a6f", secondary: "#2e3138" },
    emblem: "tower",
    baseAtk: 8,
    baseDef: 11,
    baseVit: 12,
    growthAtk: 1.2,
    growthDef: 1.1,
    growthVit: 1.5,
    modifiers: mod({ armyDefenseMult: 1.3, armyAttackMult: 0.85, upkeepMult: 0.85, marchSpeedMult: 0.9, storageCapMult: 1.15 }),
    startingHero: {
      key: "bulwark-guardian",
      name: "Dunric Stonehelm",
      title: "Guardian of the Standing Stone",
      rarity: "rare",
      lore: "He held Grey stranding bridge alone for a night and a day. The Holds have not forgotten.",
      attack: 9,
      defense: 14,
      vitality: 13,
      abilities: [
        { id: "formation", name: "Shieldwall", description: "Lock shields: +20% army defense for this battle." },
        { id: "rally", name: "Hold Fast", description: "No step back: casualties reduced by 10%." },
      ],
    },
  },
  gilt: {
    id: "gilt",
    name: "The Gilt Compact",
    title: "The Counting House",
    description:
      "Coin-princes who turn a hamlet into a treasury. They buy the wars they will not fight.",
    advantages: ["+35% resource production", "+25% gold production", "+2 building slots"],
    disadvantages: ["-20% army attack", "-10% army capacity"],
    colors: { primary: "#d4af37", secondary: "#1d1a24" },
    emblem: "coin",
    baseAtk: 7,
    baseDef: 8,
    baseVit: 10,
    growthAtk: 1.2,
    growthDef: 1.1,
    growthVit: 1.5,
    modifiers: mod({ productionMult: 1.35, goldMult: 1.25, buildSlotsBonus: 2, armyAttackMult: 0.8, armyCapacityBonus: -10 }),
    startingHero: {
      key: "gilt-quartermaster",
      name: "Odette Coinwright",
      title: "Quartermaster of the Compact",
      rarity: "rare",
      lore: "She once bought a siege, a surrender, and the besieging army — in that order, with the same chest of gold.",
      attack: 8,
      defense: 9,
      vitality: 11,
      abilities: [
        { id: "rally", name: "Golden Tongue", description: "Mercenaries cost 15% less while she commands." },
        { id: "shield", name: "Iron Ledger", description: "Supply lines hold: army upkeep reduced by 10%." },
      ],
    },
  },
  keystone: {
    id: "keystone",
    name: "The Keystone Guild",
    title: "The First Stone",
    description: "Master masons who build cheaper and faster than anyone — and let the walls do the fighting.",
    advantages: ["-30% building costs", "+3 building slots", "+25% storage caps"],
    disadvantages: ["-15% resource production", "-10% army defense"],
    colors: { primary: "#c98a3d", secondary: "#33383f" },
    emblem: "arch",
    baseAtk: 7,
    baseDef: 9,
    baseVit: 11,
    growthAtk: 1.2,
    growthDef: 1.1,
    growthVit: 1.5,
    modifiers: mod({ buildCostMult: 0.7, buildSlotsBonus: 3, storageCapMult: 1.25, productionMult: 0.85, armyDefenseMult: 0.9 }),
    startingHero: {
      key: "keystone-engineer",
      name: "Bram Ironwright",
      title: "Siege Engineer of the Guild",
      rarity: "rare",
      lore: "His trebuchets have unmade twelve fortresses. He names each one, apologises, and fires anyway.",
      attack: 10,
      defense: 10,
      vitality: 12,
      abilities: [
        { id: "volley", name: "Siege Works", description: "Engines ready: +15% damage against fortifications." },
        { id: "formation", name: "Fieldworks", description: "Entrench: +10% army defense when defending." },
      ],
    },
  },
};

// Old ruler-archetype ids resolve to their successor nation. Pre-Phase-16 class
// ids chain through the same table, so every historical row still works.
export const LEGACY_ARCHETYPE_MAP: Record<string, NationId> = {
  warlord: "pyre",
  ranger: "mistral",
  warden: "bulwark",
  steward: "gilt",
  architect: "keystone",
  knight: "bulwark",
  cleric: "bulwark",
  archer: "mistral",
  assassin: "mistral",
  mage: "pyre",
  barbarian: "pyre",
  merchant: "gilt",
};

export function getNation(id: string): NationDef {
  const def = (NATION_DEFS as Record<string, NationDef>)[id];
  if (!def) throw new Error(`Unknown nation: ${id}`);
  return def;
}

export function isNation(id: string): boolean {
  return Object.prototype.hasOwnProperty.call(NATION_DEFS, id);
}

/** Accepts nation ids, legacy archetype ids, and legacy class ids. */
export function normalizeNation(id: string): NationId {
  if (isNation(id)) return id as NationId;
  const mapped = LEGACY_ARCHETYPE_MAP[id];
  if (mapped) return mapped;
  throw new Error(`Unknown nation: ${id}`);
}

/** Full gameplay modifiers for any id the game has ever stored. */
export function nationModifiers(id: string): NationModifiers {
  return getNation(normalizeNation(id)).modifiers;
}

/** Tolerant label for read paths that must never fail (rankings, profiles, map). */
export function nationLabel(id: string): string {
  try {
    return getNation(normalizeNation(id)).name;
  } catch {
    return id.charAt(0).toUpperCase() + id.slice(1);
  }
}

/** Public catalogue for the nation-selection screen. */
export function listNations() {
  return Object.values(NATION_DEFS).map((def) => ({
    id: def.id,
    name: def.name,
    title: def.title,
    description: def.description,
    advantages: def.advantages,
    disadvantages: def.disadvantages,
    colors: def.colors,
    emblem: def.emblem,
  }));
}
