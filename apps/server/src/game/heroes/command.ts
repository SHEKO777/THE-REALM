// Phase 19: hero command bonuses. Pure functions — the ONLY place hero stats,
// equipment and abilities translate into battle math, so the rules are stated
// once and tested directly.
//
// A commanding hero bends a battle two ways: their attack stat drives assaults,
// their defense stat organizes defenses (+1% per point each), equipped gear
// adds +0.5% per power point to both, and abilities multiply on top
// (charge/volley on attack, formation/shield on defense, rally preserves
// troops). Combined multipliers cap at 2.0. See resolve.ts for application.

export type AbilityBattleEffect = {
  attackMult?: number;
  defenseMult?: number;
  /** Multiplier on the hero's OWN side casualty fraction (< 1 preserves troops). */
  casualtyMult?: number;
};

export const ABILITY_BATTLE_EFFECTS: Record<string, AbilityBattleEffect> = {
  // Lead the vanguard.
  charge: { attackMult: 1.15 },
  // Arrow storm before contact.
  volley: { attackMult: 1.1 },
  // Reform broken ranks.
  rally: { casualtyMult: 0.9 },
  // Lock shields.
  formation: { defenseMult: 1.2 },
  // Blessed ward / iron ledger discipline.
  shield: { defenseMult: 1.1 },
  // Non-combat: scouting speed (resolved by the scouting system, not battles).
  scout: {},
};

export type CommandInput = {
  attack: number;
  defense: number;
  abilities: { id: string }[] | unknown;
  /** Sum of equipped gear power. */
  gearPower?: number;
};

export type CommandBonus = {
  attackMult: number;
  defenseMult: number;
  casualtyMult: number;
};

const MAX_MULT = 2.0;

function abilityList(abilities: CommandInput["abilities"]): { id: string }[] {
  return Array.isArray(abilities) ? (abilities as { id: string }[]) : [];
}

export function commandBonus(hero: CommandInput): CommandBonus {
  const gear = Math.max(0, hero.gearPower ?? 0);
  let attackMult = (1 + Math.max(0, hero.attack) * 0.01) * (1 + gear * 0.005);
  let defenseMult = (1 + Math.max(0, hero.defense) * 0.01) * (1 + gear * 0.005);
  let casualtyMult = 1;
  for (const ab of abilityList(hero.abilities)) {
    const fx = ABILITY_BATTLE_EFFECTS[ab.id];
    if (!fx) continue; // unknown/future abilities never break battles
    if (fx.attackMult) attackMult *= fx.attackMult;
    if (fx.defenseMult) defenseMult *= fx.defenseMult;
    if (fx.casualtyMult) casualtyMult *= fx.casualtyMult;
  }
  return {
    attackMult: Math.min(MAX_MULT, attackMult),
    defenseMult: Math.min(MAX_MULT, defenseMult),
    casualtyMult: Math.max(0.1, Math.min(1, casualtyMult)),
  };
}

/** XP to reach the next hero level. */
export function heroXpNext(level: number): number {
  return Math.max(100, level * 100);
}

/** Flat per-level growth for heroes. */
export function heroLevelGrowth(): { attack: number; defense: number; vitality: number } {
  return { attack: 1, defense: 1, vitality: 1 };
}
