// Centralized class/balancing data (approved Phase 2, amendment 3).
// Calculation logic must read from here; never hard-code bases/growth elsewhere.
export const MAX_LEVEL = 100;
export const CLASS_DEFS = {
    knight: {
        id: "knight",
        name: "Knight",
        description: "Balanced tank.",
        baseAtk: 8,
        baseDef: 10,
        baseVit: 12,
        growthAtk: 1.2,
        growthDef: 1.1,
        growthVit: 1.5,
    },
    archer: {
        id: "archer",
        name: "Archer",
        description: "Ranged attacker.",
        baseAtk: 12,
        baseDef: 7,
        baseVit: 9,
        growthAtk: 1.2,
        growthDef: 1.1,
        growthVit: 1.5,
    },
    mage: {
        id: "mage",
        name: "Mage",
        description: "High attack, fragile.",
        baseAtk: 14,
        baseDef: 5,
        baseVit: 8,
        growthAtk: 1.2,
        growthDef: 1.1,
        growthVit: 1.5,
    },
    barbarian: {
        id: "barbarian",
        name: "Barbarian",
        description: "Brutal brawler.",
        baseAtk: 13,
        baseDef: 8,
        baseVit: 11,
        growthAtk: 1.2,
        growthDef: 1.1,
        growthVit: 1.5,
    },
    assassin: {
        id: "assassin",
        name: "Assassin",
        description: "Fast striker.",
        baseAtk: 13,
        baseDef: 6,
        baseVit: 9,
        growthAtk: 1.2,
        growthDef: 1.1,
        growthVit: 1.5,
    },
    cleric: {
        id: "cleric",
        name: "Cleric",
        description: "Defensive support.",
        baseAtk: 7,
        baseDef: 11,
        baseVit: 12,
        growthAtk: 1.2,
        growthDef: 1.1,
        growthVit: 1.5,
    },
    merchant: {
        id: "merchant",
        name: "Merchant",
        description: "Economy-leaning lord. +10% gold hook consumed in Phase 3.",
        baseAtk: 7,
        baseDef: 8,
        baseVit: 10,
        growthAtk: 1.2,
        growthDef: 1.1,
        growthVit: 1.5,
    },
};
export const CLASS_IDS = Object.keys(CLASS_DEFS);
export function getClassDef(classId) {
    const def = CLASS_DEFS[classId];
    if (!def)
        throw new Error(`Unknown class: ${classId}`);
    return def;
}
//# sourceMappingURL=classes.js.map