-- Phase 17: strategic map. ADDITIVE ONLY.
--
-- Safety notes
--  * Every statement is additive. No column is dropped, retyped or re-defaulted,
--    so no table is rewritten and no existing row can be lost.
--  * `Landmark` stores no owner column. Who holds a strategic location is always
--    read from the anchor `Tile.ownerPlayerId`, which keeps conquest a single
--    conditional `Tile` write exactly as it was in Phase 16. Existing ownership,
--    capitals, resources and in-flight marches are therefore unaffected.
--  * `Army.locationX/locationY` start NULL. A NULL simply means "not yet
--    placed"; the server backfills it to the ruler's capital from a ledgered
--    script, and every reader treats NULL as "at the capital".

-- 1) Strategic locations.
CREATE TABLE IF NOT EXISTS "Landmark" (
    "id"        TEXT      NOT NULL,
    "worldId"   UUID      NOT NULL,
    "x"         INTEGER   NOT NULL,
    "y"         INTEGER   NOT NULL,
    "kind"      TEXT      NOT NULL,
    "name"      TEXT      NOT NULL,
    "radius"    INTEGER   NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Landmark_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "Landmark_worldId_x_y_key" ON "Landmark"("worldId", "x", "y");
CREATE INDEX IF NOT EXISTS "Landmark_worldId_kind_idx" ON "Landmark"("worldId", "kind");

ALTER TABLE "Landmark"
  ADD CONSTRAINT "Landmark_worldId_fkey"
  FOREIGN KEY ("worldId") REFERENCES "World"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 2) Garrison position for armies.
ALTER TABLE "Army" ADD COLUMN IF NOT EXISTS "locationX" INTEGER;
ALTER TABLE "Army" ADD COLUMN IF NOT EXISTS "locationY" INTEGER;

-- Ruler capitals are NOT seeded here. They are registered by the ledgered
-- backfill script (`seed-landmarks`) and, for every ruler created from now on,
-- inside the character-creation transaction itself (`assignHomeland`). Keeping
-- that out of the migration means the migration stays a pure schema change with
-- no data-shaping logic that could mis-fire, and re-running the script is how
-- any ruler created later picks up their seat.
