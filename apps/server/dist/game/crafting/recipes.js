// Phase 21: boss-tier recipes. Each recipe is an itemId whose crafting is
// locked until every... — until its Blacksmith Boss falls and grants the
// unlock to every contributor. Base items (ITEM_DEFS materials and plain gear)
// stay unlocked for everyone; only these three need a smith's secret.
export const RECIPE_IDS = ["runeblade", "dragonscale_armor", "wyrmeye_amulet"];
export const RECIPE_DEFS = {
    runeblade: {
        id: "runeblade",
        name: "Runeblade",
        description: "A ember-etched greatblade. Only the Ember Smith knows the quenching oils.",
        unlockedBy: "smith-ember",
        smithName: "the Ember Smith",
        craftMs: 2 * 3_600_000,
    },
    dragonscale_armor: {
        id: "dragonscale_armor",
        name: "Dragonscale Armor",
        description: "Plate sewn from frost-wyrm scales. Only the Deep Smith can work it.",
        unlockedBy: "smith-deep",
        smithName: "the Deep Smith",
        craftMs: 3 * 3_600_000,
    },
    wyrmeye_amulet: {
        id: "wyrmeye_amulet",
        name: "Wyrmeye Amulet",
        description: "A pale gem that watches back. Only Frostforge knows the setting.",
        unlockedBy: "smith-frost",
        smithName: "Hilda Frostforge",
        craftMs: 1 * 3_600_000,
    },
};
export function getRecipeDef(id) {
    const d = RECIPE_DEFS[id];
    if (!d)
        throw new Error(`Unknown recipe: ${id}`);
    return d;
}
export function isRecipeId(id) {
    return Object.prototype.hasOwnProperty.call(RECIPE_DEFS, id);
}
//# sourceMappingURL=recipes.js.map