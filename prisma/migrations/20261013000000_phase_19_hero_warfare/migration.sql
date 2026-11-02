-- Phase 19: hero warfare links. ADDITIVE ONLY.
--
--  * `InventoryItem.equippedHeroId` — which hero wears the item (NULL = the
--    ruler). A row is one physical item, so it can never be worn twice.
--  * `Army.commanderHeroId` — the commanding hero, validated to belong to the
--    same player at assignment time.
-- No table is rewritten; no existing row is touched.

ALTER TABLE "InventoryItem" ADD COLUMN IF NOT EXISTS "equippedHeroId" UUID;

ALTER TABLE "InventoryItem"
  ADD CONSTRAINT "InventoryItem_equippedHeroId_fkey"
  FOREIGN KEY ("equippedHeroId") REFERENCES "Hero"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX IF NOT EXISTS "InventoryItem_equippedHeroId_idx" ON "InventoryItem"("equippedHeroId");

ALTER TABLE "Army" ADD COLUMN IF NOT EXISTS "commanderHeroId" UUID;

ALTER TABLE "Army"
  ADD CONSTRAINT "Army_commanderHeroId_fkey"
  FOREIGN KEY ("commanderHeroId") REFERENCES "Hero"("id") ON DELETE SET NULL ON UPDATE CASCADE;
