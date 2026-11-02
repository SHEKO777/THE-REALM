-- Phase 16: realm overhaul (World / Economy / Military / Rulers).
-- Additive only: no drops of data-bearing tables, no resets. The single
-- DROP INDEX below replaces a composite unique key with a strictly wider one
-- (existing rows keep their uniqueness under the new key).

-- 1) Ruler archetypes. `Player.classId` now stores an archetype id.
--    Legacy class -> archetype remap is idempotent (guarded by WHERE).
ALTER TABLE "Player" ADD COLUMN IF NOT EXISTS "startRegionIndex" INTEGER;

UPDATE "Player" SET "classId" = 'warden'  WHERE "classId" IN ('knight', 'cleric');
UPDATE "Player" SET "classId" = 'ranger'  WHERE "classId" IN ('archer', 'assassin');
UPDATE "Player" SET "classId" = 'warlord' WHERE "classId" IN ('mage', 'barbarian');
UPDATE "Player" SET "classId" = 'steward' WHERE "classId" = 'merchant';

-- 2) Mercenary contract ledger (gold hiring; contract foundation only).
-- CreateTable
CREATE TABLE IF NOT EXISTS "MercenaryContract" (
    "id" UUID NOT NULL,
    "playerId" UUID NOT NULL,
    "unitType" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "hireCost" INTEGER NOT NULL,
    "hiredAt" TIMESTAMPTZ NOT NULL,
    "expiresAt" TIMESTAMPTZ NOT NULL,
    "disbandedAt" TIMESTAMPTZ,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MercenaryContract_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MercenaryContract_playerId_status_idx" ON "MercenaryContract"("playerId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MercenaryContract_status_expiresAt_idx" ON "MercenaryContract"("status", "expiresAt");

-- 3) Idempotency ledger for one-off data migrations (world expansion, etc).
-- CreateTable
CREATE TABLE IF NOT EXISTS "DataMigration" (
    "name" TEXT NOT NULL,
    "appliedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "details" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "DataMigration_pkey" PRIMARY KEY ("name")
);

-- 4) Mercenary units share the army ledger, keyed apart from raised units.
-- DropIndex
DROP INDEX IF EXISTS "ArmyUnit_armyId_type_key";

-- AlterTable
ALTER TABLE "ArmyUnit" ADD COLUMN IF NOT EXISTS "contractExpiresAt" TIMESTAMPTZ;
ALTER TABLE "ArmyUnit" ADD COLUMN IF NOT EXISTS "isMercenary" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ArmyUnit_armyId_type_isMercenary_key" ON "ArmyUnit"("armyId", "type", "isMercenary");

-- 5) Route-aware marches on attacks.
-- AlterTable
ALTER TABLE "Attack" ADD COLUMN IF NOT EXISTS "distanceTiles" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Attack" ADD COLUMN IF NOT EXISTS "kind" TEXT NOT NULL DEFAULT 'ATTACK';
ALTER TABLE "Attack" ADD COLUMN IF NOT EXISTS "path" JSONB;
ALTER TABLE "Attack" ADD COLUMN IF NOT EXISTS "routeCost" DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE "Attack" ADD COLUMN IF NOT EXISTS "speed" DOUBLE PRECISION NOT NULL DEFAULT 1;

-- AddForeignKey
ALTER TABLE "MercenaryContract" ADD CONSTRAINT "MercenaryContract_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;
