-- Phase 23: exactly five protected neutral trade castles. ADDITIVE ONLY.
--
-- New `TradeCastle` table. Castle tiles are never conquered because conquest
-- and attack validation rejects them explicitly (code, not schema); the table
-- itself only pins the five permanent locations. No existing table is touched.

CREATE TABLE IF NOT EXISTS "TradeCastle" (
    "id"        UUID        NOT NULL,
    "worldId"   UUID        NOT NULL,
    "x"         INTEGER     NOT NULL,
    "y"         INTEGER     NOT NULL,
    "name"      TEXT        NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TradeCastle_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "TradeCastle_worldId_x_y_key" ON "TradeCastle"("worldId", "x", "y");

ALTER TABLE "TradeCastle"
  ADD CONSTRAINT "TradeCastle_worldId_fkey"
  FOREIGN KEY ("worldId") REFERENCES "World"("id") ON DELETE CASCADE ON UPDATE CASCADE;
