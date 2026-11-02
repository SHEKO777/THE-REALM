-- Phase 25 — per-player region fog of war, persisted frontier scout and
-- region-aware scouting missions. ADDITIVE ONLY.
--
--  * `RegionDiscovery`    — one row per (player, world, regionKey) the ruler has
--                           server-confirmed knowledge of. Absence = fog.
--  * `RegionScout`        — the single mounted scout a ruler owns; position is
--                           the last confirmed region (HQ region when idle).
--  * `RegionScoutMission` — persisted route + authoritative timestamps for a
--                           frontier scouting mission (MOVING -> DISCOVERING ->
--                           COMPLETE | CANCELLED).
--
-- No existing table, row or column is modified; the legacy grid `ExploredTile`
-- and `ScoutMission` tables are untouched and unrelated.

-- 1. RegionDiscovery --------------------------------------------------------
CREATE TABLE IF NOT EXISTS "RegionDiscovery" (
    "playerId"     UUID NOT NULL,
    "worldId"      UUID NOT NULL,
    "regionKey"    TEXT NOT NULL,
    "discoveredAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RegionDiscovery_pkey" PRIMARY KEY ("playerId", "worldId", "regionKey")
);

CREATE INDEX IF NOT EXISTS "RegionDiscovery_playerId_worldId_idx"
  ON "RegionDiscovery"("playerId", "worldId");

ALTER TABLE "RegionDiscovery" ADD CONSTRAINT "RegionDiscovery_playerId_fkey"
  FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RegionDiscovery" ADD CONSTRAINT "RegionDiscovery_worldId_fkey"
  FOREIGN KEY ("worldId") REFERENCES "World"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 2. RegionScout ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "RegionScout" (
    "id"        UUID NOT NULL,
    "playerId"  UUID NOT NULL,
    "worldId"   UUID NOT NULL,
    "regionKey" TEXT NOT NULL,
    "status"    TEXT NOT NULL DEFAULT 'IDLE',
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RegionScout_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "RegionScout_playerId_key"
  ON "RegionScout"("playerId");

ALTER TABLE "RegionScout" ADD CONSTRAINT "RegionScout_playerId_fkey"
  FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RegionScout" ADD CONSTRAINT "RegionScout_worldId_fkey"
  FOREIGN KEY ("worldId") REFERENCES "World"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 3. RegionScoutMission -----------------------------------------------------
CREATE TABLE IF NOT EXISTS "RegionScoutMission" (
    "id"              UUID NOT NULL,
    "playerId"        UUID NOT NULL,
    "worldId"         UUID NOT NULL,
    "scoutId"         UUID NOT NULL,
    "originRegionKey" TEXT NOT NULL,
    "targetRegionKey" TEXT NOT NULL,
    "route"           JSONB NOT NULL,
    "routeIndex"      INTEGER NOT NULL DEFAULT 0,
    "status"          TEXT NOT NULL DEFAULT 'MOVING',
    "departsAt"       TIMESTAMPTZ NOT NULL,
    "arrivesAt"       TIMESTAMPTZ NOT NULL,
    "discoveryEndsAt" TIMESTAMPTZ NOT NULL,
    "completedAt"     TIMESTAMPTZ,
    "cancelledAt"     TIMESTAMPTZ,
    "createdAt"       TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt"       TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RegionScoutMission_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "RegionScoutMission_status_discoveryEndsAt_idx"
  ON "RegionScoutMission"("status", "discoveryEndsAt");
CREATE INDEX IF NOT EXISTS "RegionScoutMission_playerId_status_idx"
  ON "RegionScoutMission"("playerId", "status");
CREATE INDEX IF NOT EXISTS "RegionScoutMission_scoutId_idx"
  ON "RegionScoutMission"("scoutId");

ALTER TABLE "RegionScoutMission" ADD CONSTRAINT "RegionScoutMission_playerId_fkey"
  FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RegionScoutMission" ADD CONSTRAINT "RegionScoutMission_worldId_fkey"
  FOREIGN KEY ("worldId") REFERENCES "World"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RegionScoutMission" ADD CONSTRAINT "RegionScoutMission_scoutId_fkey"
  FOREIGN KEY ("scoutId") REFERENCES "RegionScout"("id") ON DELETE CASCADE ON UPDATE CASCADE;
