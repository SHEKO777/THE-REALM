-- Phase 20: scouting and exploration. ADDITIVE ONLY.
--
--  * `ScoutMission` — one row per scouting mission, resolved exactly once by a
--    conditional status claim in the resolve sweep (same pattern as attacks).
--  * `ExploredTile` — sparse per-ruler fog-of-war memory. Only explored tiles
--    are stored; everything else reads as unexplored. No existing table is
--    touched.

CREATE TABLE IF NOT EXISTS "ScoutMission" (
    "id"         UUID        NOT NULL,
    "playerId"   UUID        NOT NULL,
    "worldId"    UUID        NOT NULL,
    "fromX"      INTEGER     NOT NULL,
    "fromY"      INTEGER     NOT NULL,
    "toX"        INTEGER     NOT NULL,
    "toY"        INTEGER     NOT NULL,
    "status"     TEXT        NOT NULL DEFAULT 'SCOUTING',
    "departsAt"  TIMESTAMPTZ NOT NULL,
    "arrivesAt"  TIMESTAMPTZ NOT NULL,
    "resolvedAt" TIMESTAMPTZ,
    "result"     JSONB,
    "createdAt"  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScoutMission_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ScoutMission_status_arrivesAt_idx" ON "ScoutMission"("status", "arrivesAt");
CREATE INDEX IF NOT EXISTS "ScoutMission_playerId_idx" ON "ScoutMission"("playerId");

ALTER TABLE "ScoutMission"
  ADD CONSTRAINT "ScoutMission_playerId_fkey"
  FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ScoutMission"
  ADD CONSTRAINT "ScoutMission_worldId_fkey"
  FOREIGN KEY ("worldId") REFERENCES "World"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "ExploredTile" (
    "playerId"   UUID        NOT NULL,
    "worldId"    UUID        NOT NULL,
    "x"          INTEGER     NOT NULL,
    "y"          INTEGER     NOT NULL,
    "exploredAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExploredTile_pkey" PRIMARY KEY ("playerId", "worldId", "x", "y")
);

CREATE INDEX IF NOT EXISTS "ExploredTile_playerId_worldId_idx" ON "ExploredTile"("playerId", "worldId");

ALTER TABLE "ExploredTile"
  ADD CONSTRAINT "ExploredTile_playerId_fkey"
  FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ExploredTile"
  ADD CONSTRAINT "ExploredTile_worldId_fkey"
  FOREIGN KEY ("worldId") REFERENCES "World"("id") ON DELETE CASCADE ON UPDATE CASCADE;
