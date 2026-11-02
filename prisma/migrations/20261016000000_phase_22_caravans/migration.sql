-- Phase 22: unified caravans + crafting jobs. ADDITIVE ONLY.
--
--  * New `Caravan` table: persistent cargo, route, escort snapshot, mission
--    linkage, and conditional state transitions (exactly-once semantics).
--  * New `CraftingJob` table: materials ride a caravan to the smith; the job
--    starts on delivery, completes on duration, pays out once on collection.
-- No existing table is touched.

CREATE TABLE IF NOT EXISTS "Caravan" (
    "id"            UUID        NOT NULL,
    "ownerId"       UUID        NOT NULL,
    "kind"          TEXT        NOT NULL DEFAULT 'TRADE',
    "status"        TEXT        NOT NULL DEFAULT 'PREPARING',
    "fromX"         INTEGER     NOT NULL,
    "fromY"         INTEGER     NOT NULL,
    "toX"           INTEGER     NOT NULL,
    "toY"           INTEGER     NOT NULL,
    "route"         JSONB,
    "routeCost"     DOUBLE PRECISION NOT NULL DEFAULT 0,
    "departsAt"     TIMESTAMPTZ NOT NULL,
    "arrivesAt"     TIMESTAMPTZ NOT NULL,
    "cargoGold"     INTEGER     NOT NULL DEFAULT 0,
    "cargoResource" JSONB       NOT NULL DEFAULT '{}',
    "cargoItems"    JSONB       NOT NULL DEFAULT '[]',
    "escortPower"   INTEGER     NOT NULL DEFAULT 0,
    "escortedBy"    TEXT,
    "missionType"   TEXT,
    "missionId"     TEXT,
    "returnOfId"    TEXT,
    "resolvedAt"    TIMESTAMPTZ,
    "result"        JSONB,
    "createdAt"     TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Caravan_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "Caravan_status_arrivesAt_idx" ON "Caravan"("status", "arrivesAt");
CREATE INDEX IF NOT EXISTS "Caravan_ownerId_idx" ON "Caravan"("ownerId");

ALTER TABLE "Caravan"
  ADD CONSTRAINT "Caravan_ownerId_fkey"
  FOREIGN KEY ("ownerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "CraftingJob" (
    "id"           UUID        NOT NULL,
    "playerId"     UUID        NOT NULL,
    "recipeId"     TEXT        NOT NULL,
    "blacksmithId" TEXT,
    "status"       TEXT        NOT NULL DEFAULT 'AWAITING_DELIVERY',
    "materials"    JSONB       NOT NULL DEFAULT '{}',
    "caravanId"    TEXT,
    "completesAt"  TIMESTAMPTZ,
    "collectedAt"  TIMESTAMPTZ,
    "createdAt"    TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CraftingJob_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "CraftingJob_playerId_status_idx" ON "CraftingJob"("playerId", "status");
CREATE INDEX IF NOT EXISTS "CraftingJob_status_completesAt_idx" ON "CraftingJob"("status", "completesAt");

ALTER TABLE "CraftingJob"
  ADD CONSTRAINT "CraftingJob_playerId_fkey"
  FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;
