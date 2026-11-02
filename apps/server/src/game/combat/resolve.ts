import { armyStats, getUnitDef, type ArmyComposition } from "../army/config.js";
import { statsForLevel } from "../progression/power.js";
import { archetypeModifiers } from "../rulers/archetypes.js";

// Deterministic battle math. Randomness derives from the attack id hash,
// so resolution is stable and idempotent for a given attack.
export type BattleInput = {
  attackId: string;
  attackerUnits: ArmyComposition;
  attackerMult: number;
  /** Ruler archetype id (or legacy class id) driving server-side bonuses. */
  attackerArchetypeId?: string | null;
  defenderUnits: ArmyComposition;
  defenderMult: number;
  defenderArchetypeId?: string | null;
  /** Deprecated alias kept for older callers/tests. */
  defenderClassId?: string | null;
  defenderLevel: number;
  /** Levels of fortification buildings on the defended tile. */
  defenderFortification?: number;
  /** Phase 19: commanding-hero bonus (see game/heroes/command.ts). */
  attackerHero?: { attackMult: number; defenseMult: number; casualtyMult: number } | null;
  defenderHero?: { attackMult: number; defenseMult: number; casualtyMult: number } | null;
};

export type BattleResult = {
  attackerWins: boolean;
  attackerPower: number;
  defenderPower: number;
  attackerLosses: ArmyComposition;
  defenderLosses: ArmyComposition;
  attackerSurvivors: ArmyComposition;
  /** Counter multiplier the attacker's roster applied against the defender. */
  attackerCounter: number;
  defenderCounter: number;
  /** Siege contribution against fortifications (0 when none). */
  fortificationPenalty: number;
};

function hash01(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 4294967296;
}

function scaleLosses(units: ArmyComposition, fraction: number): { losses: ArmyComposition; survivors: ArmyComposition } {
  const losses: ArmyComposition = {};
  const survivors: ArmyComposition = {};
  for (const [type, n] of Object.entries(units)) {
    const lost = Math.min(n, Math.floor(n * fraction));
    losses[type] = lost;
    survivors[type] = n - lost;
  }
  return { losses, survivors };
}

// Siege engines are the only thing that meaningfully cracks fortifications.
function siegePressure(units: ArmyComposition): number {
  let total = 0;
  let siege = 0;
  for (const [type, n] of Object.entries(units)) {
    total += n;
    if (getUnitDef(type).role === "siege") siege += n;
  }
  return total > 0 ? siege / total : 0;
}

export function resolveBattle(input: BattleInput): BattleResult {
  const atk = armyStats(input.attackerUnits);
  const dfn = armyStats(input.defenderUnits);
  const attackerMods = archetypeModifiers(input.attackerArchetypeId ?? "warden");
  const defenderMods = archetypeModifiers(input.defenderArchetypeId ?? input.defenderClassId ?? "warden");

  // Counter-adjusted roster strength: each attacker type is scaled by how well
  // its role matches the defender's roster mix (and vice versa).
  let attackerRoster = 0;
  let attackerRaw = 0;
  for (const [type, n] of Object.entries(input.attackerUnits)) {
    if (n <= 0) continue;
    const raw = getUnitDef(type).attack * n;
    attackerRaw += raw;
    attackerRoster += raw * dfn.counterMultiplier(type);
  }
  let defenderRoster = 0;
  let defenderRaw = 0;
  for (const [type, n] of Object.entries(input.defenderUnits)) {
    if (n <= 0) continue;
    const raw = getUnitDef(type).defense * n;
    defenderRaw += raw;
    defenderRoster += raw * atk.counterMultiplier(type);
  }

  const fortification = Math.max(0, input.defenderFortification ?? 0);
  const fortificationPenalty =
    fortification > 0 ? fortification * 2 * (1 - siegePressure(input.attackerUnits)) : 0;

  const defenderBase = statsForLevel(input.defenderArchetypeId ?? input.defenderClassId ?? "warden", input.defenderLevel)
    .defense;

  // Phase 19: a commander's attack drives assaults, their defense organizes
  // defenses; rally-type abilities preserve their own side's troops.
  const aHero = input.attackerHero ?? { attackMult: 1, defenseMult: 1, casualtyMult: 1 };
  const dHero = input.defenderHero ?? { attackMult: 1, defenseMult: 1, casualtyMult: 1 };
  const attackerPower =
    attackerRoster * input.attackerMult * attackerMods.armyAttackMult * aHero.attackMult;
  const defenderPower =
    (defenderRoster * input.defenderMult * defenderMods.armyDefenseMult * dHero.defenseMult +
      defenderBase +
      fortificationPenalty) || 0.001;

  const roll = hash01(`battle:${input.attackId}`);
  // Attacker needs a margin: roll in [0.9, 1.1) applied asymmetrically.
  const attackerWins = attackerPower * (0.9 + 0.2 * roll) > defenderPower * (1.1 - 0.2 * roll);
  const aLoss = attackerWins ? 0.25 : 0.6;
  const dLoss = attackerWins ? 0.6 : 0.25;
  const a = scaleLosses(input.attackerUnits, Math.min(1, aLoss * aHero.casualtyMult));
  const d = scaleLosses(input.defenderUnits, Math.min(1, dLoss * dHero.casualtyMult));
  return {
    attackerWins,
    attackerPower: Math.round(attackerPower * 100) / 100,
    defenderPower: Math.round(defenderPower * 100) / 100,
    attackerLosses: a.losses,
    defenderLosses: d.losses,
    attackerSurvivors: a.survivors,
    attackerCounter: Math.round((attackerRaw > 0 ? attackerRoster / attackerRaw : 1) * 100) / 100,
    defenderCounter: Math.round((defenderRaw > 0 ? defenderRoster / defenderRaw : 1) * 100) / 100,
    fortificationPenalty: Math.round(fortificationPenalty * 100) / 100,
  };
}
