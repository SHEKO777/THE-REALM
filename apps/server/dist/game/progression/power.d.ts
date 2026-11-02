export type StatBlock = {
    attack: number;
    defense: number;
    vitality: number;
};
export declare function statsForLevel(archetypeId: string, level: number): StatBlock;
export type PowerBonuses = {
    equipment?: number;
    building?: number;
    territory?: number;
    army?: number;
    buff?: number;
};
export declare function totalPower(basePower: number, armyAttack: number, equipment?: number): number;
export declare function powerFor(archetypeId: string, level: number, bonuses?: PowerBonuses): number;
//# sourceMappingURL=power.d.ts.map