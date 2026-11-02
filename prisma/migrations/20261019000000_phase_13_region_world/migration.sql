-- Phase 13 (Map) — Version B region world core. ADDITIVE ONLY.
--
--  * `World.kind`       — "grid" (legacy tile world) | "region" (Version B); existing
--                          rows default to "grid".
--  * `Tile.regionKey`   — the map's public region id ("region-N") in region worlds;
--                          NULL on every legacy grid tile (Postgres NULLs are distinct).
--  * `TileEdge`         — region adjacency: one row per unique neighbour pair
--                          (canonical a<b by region index), seeded from the map geometry.
--  * `KingdomSpawn`     — the ten approved starting areas (frozen geometry); reserved
--                          exactly once by a conditional CAS at registration.
--  * `KingdomSpawnTile` — the six frozen regions per spawn; `tileId` is globally unique
--                          (the database-level no-overlap guarantee).
--  * `Player.worldId` / `Player.spawnId` — per-ruler world + spawn links; NULL = legacy.
--  * `Attack.worldId`   — the world a march belongs to; existing rows are backfilled to
--                          `main`, new marches always set it.
--
-- No existing row's meaning changes; nothing is deleted.

-- 1. World.kind -------------------------------------------------------------
ALTER TABLE "World" ADD COLUMN IF NOT EXISTS "kind" TEXT NOT NULL DEFAULT 'grid';

-- 2. Tile.regionKey + unique(worldId, regionKey) ----------------------------
ALTER TABLE "Tile" ADD COLUMN IF NOT EXISTS "regionKey" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "Tile_worldId_regionKey_key" ON "Tile"("worldId", "regionKey");

-- 3. TileEdge ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "TileEdge" (
    "id"      UUID NOT NULL,
    "worldId" UUID NOT NULL,
    "aTileId" UUID NOT NULL,
    "bTileId" UUID NOT NULL,

    CONSTRAINT "TileEdge_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "TileEdge_aTileId_bTileId_key" ON "TileEdge"("aTileId", "bTileId");
CREATE INDEX IF NOT EXISTS "TileEdge_bTileId_idx" ON "TileEdge"("bTileId");
CREATE INDEX IF NOT EXISTS "TileEdge_worldId_idx" ON "TileEdge"("worldId");

ALTER TABLE "TileEdge" ADD CONSTRAINT "TileEdge_worldId_fkey"
  FOREIGN KEY ("worldId") REFERENCES "World"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TileEdge" ADD CONSTRAINT "TileEdge_aTileId_fkey"
  FOREIGN KEY ("aTileId") REFERENCES "Tile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TileEdge" ADD CONSTRAINT "TileEdge_bTileId_fkey"
  FOREIGN KEY ("bTileId") REFERENCES "Tile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 4. KingdomSpawn -----------------------------------------------------------
CREATE TABLE IF NOT EXISTS "KingdomSpawn" (
    "id"                 UUID NOT NULL,
    "worldId"            UUID NOT NULL,
    "spawnIndex"         INTEGER NOT NULL,
    "name"               TEXT NOT NULL,
    "centerX"            DOUBLE PRECISION NOT NULL,
    "centerY"            DOUBLE PRECISION NOT NULL,
    "radius"             DOUBLE PRECISION NOT NULL,
    "castleTileId"       UUID NOT NULL,
    "reservedByPlayerId" UUID,
    "reservedAt"         TIMESTAMPTZ,
    "createdAt"          TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KingdomSpawn_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "KingdomSpawn_worldId_spawnIndex_key" ON "KingdomSpawn"("worldId", "spawnIndex");
CREATE UNIQUE INDEX IF NOT EXISTS "KingdomSpawn_castleTileId_key" ON "KingdomSpawn"("castleTileId");
CREATE UNIQUE INDEX IF NOT EXISTS "KingdomSpawn_reservedByPlayerId_key" ON "KingdomSpawn"("reservedByPlayerId");

ALTER TABLE "KingdomSpawn" ADD CONSTRAINT "KingdomSpawn_worldId_fkey"
  FOREIGN KEY ("worldId") REFERENCES "World"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "KingdomSpawn" ADD CONSTRAINT "KingdomSpawn_castleTileId_fkey"
  FOREIGN KEY ("castleTileId") REFERENCES "Tile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "KingdomSpawn" ADD CONSTRAINT "KingdomSpawn_reservedByPlayerId_fkey"
  FOREIGN KEY ("reservedByPlayerId") REFERENCES "Player"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 5. KingdomSpawnTile -------------------------------------------------------
CREATE TABLE IF NOT EXISTS "KingdomSpawnTile" (
    "spawnId" UUID NOT NULL,
    "tileId"  UUID NOT NULL,
    "ord"     INTEGER NOT NULL,

    CONSTRAINT "KingdomSpawnTile_pkey" PRIMARY KEY ("spawnId", "tileId")
);

CREATE UNIQUE INDEX IF NOT EXISTS "KingdomSpawnTile_tileId_key" ON "KingdomSpawnTile"("tileId");

ALTER TABLE "KingdomSpawnTile" ADD CONSTRAINT "KingdomSpawnTile_spawnId_fkey"
  FOREIGN KEY ("spawnId") REFERENCES "KingdomSpawn"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "KingdomSpawnTile" ADD CONSTRAINT "KingdomSpawnTile_tileId_fkey"
  FOREIGN KEY ("tileId") REFERENCES "Tile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 6. Player.worldId / Player.spawnId ----------------------------------------
ALTER TABLE "Player" ADD COLUMN IF NOT EXISTS "worldId" UUID;
ALTER TABLE "Player" ADD COLUMN IF NOT EXISTS "spawnId" UUID;

CREATE UNIQUE INDEX IF NOT EXISTS "Player_spawnId_key" ON "Player"("spawnId");

ALTER TABLE "Player" ADD CONSTRAINT "Player_worldId_fkey"
  FOREIGN KEY ("worldId") REFERENCES "World"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Player" ADD CONSTRAINT "Player_spawnId_fkey"
  FOREIGN KEY ("spawnId") REFERENCES "KingdomSpawn"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 7. Attack.worldId + backfill (idempotent) ---------------------------------
ALTER TABLE "Attack" ADD COLUMN IF NOT EXISTS "worldId" UUID;

ALTER TABLE "Attack" ADD CONSTRAINT "Attack_worldId_fkey"
  FOREIGN KEY ("worldId") REFERENCES "World"("id") ON DELETE SET NULL ON UPDATE CASCADE;

UPDATE "Attack"
SET "worldId" = (SELECT id FROM "World" WHERE name = 'main')
WHERE "worldId" IS NULL
  AND EXISTS (SELECT 1 FROM "World" WHERE name = 'main');
