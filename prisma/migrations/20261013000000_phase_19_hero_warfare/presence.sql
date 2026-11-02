-- Presence check for the apply script: true when this migration's effects exist.
SELECT
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'Army' AND column_name = 'commanderHeroId')
  AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'InventoryItem' AND column_name = 'equippedHeroId')
  AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Army_commanderHeroId_fkey')
  AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'InventoryItem_equippedHeroId_fkey') AS ok;
