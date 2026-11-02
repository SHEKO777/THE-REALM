import { type ArmyComposition } from "../army/config.js";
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
    attackerHero?: {
        attackMult: number;
        defenseMult: number;
        casualtyMult: number;
    } | null;
    defenderHero?: {
        attackMult: number;
        defenseMult: number;
        casualtyMult: number;
    } | null;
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
export declare function resolveBattle(input: BattleInput): BattleResult;
//# sourceMappingURL=resolve.d.ts.map