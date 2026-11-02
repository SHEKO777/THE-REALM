-- Presence check for the apply script: true when this migration's effects exist.
SELECT
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'WorldBoss' AND column_name = 'recipeId')
  AND EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'RecipeUnlock') AS ok;
