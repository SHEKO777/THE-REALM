// Phase D: ruler archetypes are SUPERSEDED by nations (game/nations/config.ts).
//
// This module is now a compatibility shim, kept so the migration is safe:
//  - every export it has ever had still exists with the same signature;
//  - NEW ids (nations) resolve to nation identity, stats and modifiers;
//  - LEGACY archetype ids ("warden", ...) resolve to the same gameplay profile
//    with their ORIGINAL branding, so historical Player.classId rows read back
//    exactly as they were written;
//  - ancient pre-Phase-16 class ids ("knight", ...) chain to successor nations.
//  - new code must use the nation vocabulary (`getNation`, `normalizeNation`,
//    `nationModifiers`) instead of adding to this file.
import {
  LEGACY_ARCHETYPE_MAP,
  NATION_DEFS,
  getNation,
  isNation,
  normalizeNation,
  type NationDef,
  type NationId,
} from "../nations/config.js";

// Legacy ids, retained as a vocabulary for old rows and old imports. New
// players store a NATION id in Player.classId.
export const ARCHETYPE_IDS = ["warlord", "ranger", "warden", "steward", "architect"] as const;
export type ArchetypeId = (typeof ARCHETYPE_IDS)[number];

export type ArchetypeModifiers = {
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
};

export type ArchetypeDef = {
  id: string;
  name: string;
  title: string;
  description: string;
  advantages: string[];
  disadvantages: string[];
  baseAtk: number;
  baseDef: number;
  baseVit: number;
  growthAtk: number;
  growthDef: number;
  growthVit: number;
  modifiers: ArchetypeModifiers;
};

// Original Phase 16 branding for legacy ids. Gameplay numbers always come from
// the successor nation; only the display strings are preserved, so an old row
// reads back exactly what its owner chose.
const LEGACY_BRANDING: Record<string, Pick<ArchetypeDef, "name" | "title" | "description" | "advantages" | "disadvantages">> = {
  warlord: {
    name: "Warlord",
    title: "The Blooded Hand",
    description: "Raises the finest armies and wastes nothing on comfort — but her fields and mines barely feed them.",
    advantages: ["+25% army attack", "+20 army capacity", "+15% march speed"],
    disadvantages: ["-20% resource production", "+10% army upkeep"],
  },
  ranger: {
    name: "Ranger",
    title: "The Long Road",
    description: "Strikes far and fast before the enemy knows the war has started.",
    advantages: ["+30% march speed", "+15% army attack", "+10% gold production"],
    disadvantages: ["-20% storage caps", "-15% army defense"],
  },
  warden: {
    name: "Warden",
    title: "The Standing Stone",
    description: "Holds what it takes. Slow to grow, impossible to shift.",
    advantages: ["+30% army defense", "-15% army upkeep", "+15% storage caps"],
    disadvantages: ["-15% army attack", "-10% march speed"],
  },
  steward: {
    name: "Steward",
    title: "The Counting House",
    description: "Turns a hamlet into a treasury. Buys the war it will not fight.",
    advantages: ["+35% resource production", "+25% gold production", "+2 building slots"],
    disadvantages: ["-20% army attack", "-10% army capacity"],
  },
  architect: {
    name: "Architect",
    title: "The First Stone",
    description: "Builds cheaper and faster than anyone — and lets the walls do the fighting.",
    advantages: ["-30% building costs", "+3 building slots", "+25% storage caps"],
    disadvantages: ["-15% resource production", "-10% army defense"],
  },
};

function toArchetypeDef(
  def: NationDef,
  brand?: Pick<ArchetypeDef, "name" | "title" | "description" | "advantages" | "disadvantages">,
): ArchetypeDef {
  const { scoutMult: _scout, ...mods } = def.modifiers;
  void _scout;
  return {
    id: def.id,
    name: brand?.name ?? def.name,
    title: brand?.title ?? def.title,
    description: brand?.description ?? def.description,
    advantages: brand?.advantages ?? def.advantages,
    disadvantages: brand?.disadvantages ?? def.disadvantages,
    baseAtk: def.baseAtk,
    baseDef: def.baseDef,
    baseVit: def.baseVit,
    growthAtk: def.growthAtk,
    growthDef: def.growthDef,
    growthVit: def.growthVit,
    modifiers: mods,
  };
}

// Canonical nation entries plus legacy archetype ids (original branding, same
// engine), so `ARCHETYPE_DEFS["warden"]`-style lookups keep working.
export const ARCHETYPE_DEFS: Record<string, ArchetypeDef> = Object.fromEntries([
  ...Object.values(NATION_DEFS).map((def): [string, ArchetypeDef] => [def.id, toArchetypeDef(def)]),
  ...(Object.keys(LEGACY_BRANDING) as (keyof typeof LEGACY_BRANDING)[]).map(
    (legacy): [string, ArchetypeDef] => [
      legacy,
      { ...toArchetypeDef(getNation(LEGACY_ARCHETYPE_MAP[legacy]!)), id: legacy, ...LEGACY_BRANDING[legacy]! },
    ],
  ),
]);

export const ARCHETYPE_IDS_LIST = ARCHETYPE_IDS;

/**
 * Accepts nation ids, legacy archetype ids, and ancient class ids. Returns a
 * display-ready def: nation branding for nations, original branding for legacy
 * ids, so old rows read back exactly what was chosen.
 */
export function getArchetype(id: string): ArchetypeDef {
  if (!isNation(id) && LEGACY_BRANDING[id]) {
    const nation = LEGACY_ARCHETYPE_MAP[id]!;
    return { ...toArchetypeDef(getNation(nation)), id, ...LEGACY_BRANDING[id]! };
  }
  return toArchetypeDef(getNation(normalizeNation(id)));
}

export function isArchetype(id: string): boolean {
  return (
    isNation(id) ||
    Object.prototype.hasOwnProperty.call(LEGACY_BRANDING, id) ||
    Object.prototype.hasOwnProperty.call(LEGACY_ARCHETYPE_MAP, id)
  );
}

/**
 * What a NEW character may select: a nation, or a previous-generation
 * archetype id (kept selectable so in-flight creation screens never 400).
 * Ancient pre-Phase-16 class ids ("knight", ...) are NOT selectable — they
 * resolve on read, but nobody may found a house with one.
 */
export function isCreatableFaction(id: string): boolean {
  return isNation(id) || Object.prototype.hasOwnProperty.call(LEGACY_BRANDING, id);
}

// Legacy "class" ids stored in Player.classId by Phases 1-15, chained through
// the nation map. Kept for import compatibility; prefer LEGACY_ARCHETYPE_MAP.
export const LEGACY_CLASS_MAP: Record<string, string> = {
  knight: "bulwark",
  cleric: "bulwark",
  archer: "mistral",
  assassin: "mistral",
  mage: "pyre",
  barbarian: "pyre",
  merchant: "gilt",
};

/**
 * Legacy normalizer. Previous-generation archetype ids and nation ids are
 * already valid stored ids and pass through untouched; only ancient
 * pre-Phase-16 class ids are rewritten (to their successor nation). Never
 * rewrites a valid id, so read paths preserve the row's original branding.
 */
export function normalizeArchetype(id: string): string {
  if (isNation(id)) return id;
  if (Object.prototype.hasOwnProperty.call(LEGACY_BRANDING, id)) return id;
  const mapped = LEGACY_ARCHETYPE_MAP[id];
  if (mapped) return mapped;
  throw new Error(`Unknown ruler archetype: ${id}`);
}

// Tolerant label for read paths that must never fail on an unexpected id
// (rankings, public profiles, map): legacy rows keep their original name,
// nations show theirs, anything else humanizes.
export function archetypeLabel(id: string): string {
  if (LEGACY_BRANDING[id]) return LEGACY_BRANDING[id]!.name;
  try {
    return getNation(normalizeNation(id)).name;
  } catch {
    return id.charAt(0).toUpperCase() + id.slice(1);
  }
}

/** Gameplay modifiers for any id the game has ever stored (scout axis dropped). */
export function archetypeModifiers(id: string): ArchetypeModifiers {
  return getArchetype(id).modifiers;
}

// Re-exported nation vocabulary so new code imports from either place.
export type { NationDef, NationId };
export { NATION_DEFS };
export {
  NATION_IDS,
  getNation,
  isNation,
  listNations,
  nationLabel,
  nationModifiers,
  normalizeNation,
  type StartingHeroTemplate,
} from "../nations/config.js";
