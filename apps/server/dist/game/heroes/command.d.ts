export type AbilityBattleEffect = {
    attackMult?: number;
    defenseMult?: number;
    /** Multiplier on the hero's OWN side casualty fraction (< 1 preserves troops). */
    casualtyMult?: number;
};
export declare const ABILITY_BATTLE_EFFECTS: Record<string, AbilityBattleEffect>;
export type CommandInput = {
    attack: number;
    defense: number;
    abilities: {
        id: string;
    }[] | unknown;
    /** Sum of equipped gear power. */
    gearPower?: number;
};
export type CommandBonus = {
    attackMult: number;
    defenseMult: number;
    casualtyMult: number;
};
export declare function commandBonus(hero: CommandInput): CommandBonus;
/** XP to reach the next hero level. */
export declare function heroXpNext(level: number): number;
/** Flat per-level growth for heroes. */
export declare function heroLevelGrowth(): {
    attack: number;
    defense: number;
    vitality: number;
};
//# sourceMappingURL=command.d.ts.map