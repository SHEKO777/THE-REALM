-- Phase 18: hero model. ADDITIVE ONLY.
--
-- Safety notes
--  * One new table, `Hero`. No column is added, dropped, retyped or
--    re-defaulted anywhere else, so no existing table is rewritten and no
--    existing row can be lost.
--  * `@@unique([playerId, heroKey])` is the duplicate-proofing: the starting
--    hero key is unique per player, so signup retries and backfills can never
--    create a second starter.
--  * Applied with plain SQL + ledger row (see checklist): `migrate dev` is
--    unusable in this environment because the pre-existing phase_17 migration
--    file drifted after it was applied (documented; untouched by this change).

CREATE TABLE IF NOT EXISTS "Hero" (
    "id"        UUID        NOT NULL,
    "playerId"  UUID        NOT NULL,
    "heroKey"   TEXT        NOT NULL,
    "name"      TEXT        NOT NULL,
    "title"     TEXT,
    "nationId"  TEXT        NOT NULL,
    "rarity"    TEXT        NOT NULL DEFAULT 'common',
    "level"     INTEGER     NOT NULL DEFAULT 1,
    "xp"        INTEGER     NOT NULL DEFAULT 0,
    "attack"    INTEGER     NOT NULL,
    "defense"   INTEGER     NOT NULL,
    "vitality"  INTEGER     NOT NULL,
    "abilities" JSONB       NOT NULL DEFAULT '[]',
    "isStarter" BOOLEAN     NOT NULL DEFAULT false,
    "status"    TEXT        NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Hero_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "Hero_playerId_heroKey_key" ON "Hero"("playerId", "heroKey");
CREATE INDEX IF NOT EXISTS "Hero_playerId_idx" ON "Hero"("playerId");

ALTER TABLE "Hero"
  ADD CONSTRAINT "Hero_playerId_fkey"
  FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;
