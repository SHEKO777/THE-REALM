-- Phase 21: boss lairs and recipe unlocks. ADDITIVE ONLY.
--
--  * `WorldBoss` gains nullable lair columns (kind/world/x/y/power/recipe).
--    Legacy global event bosses keep NULLs and behave exactly as before.
--  * New `RecipeUnlock` table: one row per (player, recipe), granted to every
--    contributor when a Blacksmith Boss falls. No existing table is touched.

ALTER TABLE "WorldBoss" ADD COLUMN IF NOT EXISTS "kind" TEXT NOT NULL DEFAULT 'WORLD';
ALTER TABLE "WorldBoss" ADD COLUMN IF NOT EXISTS "worldId" UUID;
ALTER TABLE "WorldBoss" ADD COLUMN IF NOT EXISTS "x" INTEGER;
ALTER TABLE "WorldBoss" ADD COLUMN IF NOT EXISTS "y" INTEGER;
ALTER TABLE "WorldBoss" ADD COLUMN IF NOT EXISTS "powerMult" DOUBLE PRECISION NOT NULL DEFAULT 1;
ALTER TABLE "WorldBoss" ADD COLUMN IF NOT EXISTS "recipeId" TEXT;

CREATE INDEX IF NOT EXISTS "WorldBoss_kind_status_idx" ON "WorldBoss"("kind", "status");

CREATE TABLE IF NOT EXISTS "RecipeUnlock" (
    "playerId"   UUID        NOT NULL,
    "recipeId"   TEXT        NOT NULL,
    "source"     TEXT        NOT NULL,
    "unlockedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecipeUnlock_pkey" PRIMARY KEY ("playerId", "recipeId")
);

CREATE INDEX IF NOT EXISTS "RecipeUnlock_playerId_idx" ON "RecipeUnlock"("playerId");

ALTER TABLE "RecipeUnlock"
  ADD CONSTRAINT "RecipeUnlock_playerId_fkey"
  FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;
