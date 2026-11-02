import { getArchetype, normalizeArchetype } from "../rulers/archetypes.js";

export type StatBlock = { attack: number; defense: number; vitality: number };

// Server-derived stats. Growth comes from ARCHETYPE_DEFS, never hard-coded.
// Accepts legacy class ids and normalizes them (see LEGACY_CLASS_MAP).
export function statsForLevel(archetypeId: string, level: number): StatBlock {
  const def = getArchetype(normalizeArchetype(archetypeId));
  return {
    attack: def.baseAtk + Math.floor(def.growthAtk * (level - 1)),
    defense: def.baseDef + Math.floor(def.growthDef * (level - 1)),
    vitality: def.baseVit + Math.floor(def.growthVit * (level - 1)),
  };
}

export type PowerBonuses = {
  equipment?: number;
  building?: number;
  territory?: number;
  army?: number;
  buff?: number;
};

// Total power for rankings and display. Single authoritative source:
// persisted base (PlayerStats.power) + army contribution + equipment (P11).
// Army attack is compressed (floor(/10)) so troops matter without dwarfing levels.
export function totalPower(basePower: number, armyAttack: number, equipment = 0): number {
  return basePower + Math.floor(armyAttack / 10) + equipment;
}

// Approved P2: power = Atk + Def + Vit.
export function powerFor(archetypeId: string, level: number, bonuses: PowerBonuses = {}): number {
  const s = statsForLevel(archetypeId, level);
  const extra =
    (bonuses.equipment ?? 0) +
    (bonuses.building ?? 0) +
    (bonuses.territory ?? 0) +
    (bonuses.army ?? 0) +
    (bonuses.buff ?? 0);
  return s.attack + s.defense + s.vitality + extra;
}
