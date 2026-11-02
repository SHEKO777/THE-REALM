export declare const MAX_LEVEL = 100;
export type ClassId = "knight" | "archer" | "mage" | "barbarian" | "assassin" | "cleric" | "merchant";
export type ClassDef = {
    id: ClassId;
    name: string;
    description: string;
    baseAtk: number;
    baseDef: number;
    baseVit: number;
    growthAtk: number;
    growthDef: number;
    growthVit: number;
};
export declare const CLASS_DEFS: Record<ClassId, ClassDef>;
export declare const CLASS_IDS: ClassId[];
export declare function getClassDef(classId: string): ClassDef;
//# sourceMappingURL=classes.d.ts.map