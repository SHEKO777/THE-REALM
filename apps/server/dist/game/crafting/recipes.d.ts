export declare const RECIPE_IDS: readonly ["runeblade", "dragonscale_armor", "wyrmeye_amulet"];
export type RecipeId = (typeof RECIPE_IDS)[number];
export type RecipeDef = {
    /** The itemId this recipe produces (must exist in ITEM_DEFS). */
    id: RecipeId;
    name: string;
    description: string;
    /** Blacksmith lair key that teaches it. */
    unlockedBy: string;
    /** Human name of that smith, for lock messages. */
    smithName: string;
    /** How long the smith labors once materials arrive. */
    craftMs: number;
};
export declare const RECIPE_DEFS: Record<RecipeId, RecipeDef>;
export declare function getRecipeDef(id: string): RecipeDef;
export declare function isRecipeId(id: string): id is RecipeId;
//# sourceMappingURL=recipes.d.ts.map