// Phase 21: boss-tier recipes. Each recipe is an itemId whose crafting is
// locked until every... — until its Blacksmith Boss falls and grants the
// unlock to every contributor. Base items (ITEM_DEFS materials and plain gear)
// stay unlocked for everyone; only these three need a smith's secret.

export const RECIPE_IDS = ["runeblade", "dragonscale_armor", "wyrmeye_amulet"] as const;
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

export const RECIPE_DEFS: Record<RecipeId, RecipeDef> = {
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

export function getRecipeDef(id: string): RecipeDef {
  const d = (RECIPE_DEFS as Record<string, RecipeDef>)[id];
  if (!d) throw new Error(`Unknown recipe: ${id}`);
  return d;
}

export function isRecipeId(id: string): id is RecipeId {
  return Object.prototype.hasOwnProperty.call(RECIPE_DEFS, id);
}
