-- Phase 24: caravan trade settlement. ADDITIVE ONLY.
--
-- `Trade` gains nullable caravan-settlement columns (castle, per-side
-- resources, confirmations, caravan links, expiry, settlement stamp). Existing
-- rows keep working: NULL castle + legacy statuses behave exactly as before.
-- No existing column is altered; no row is touched.

ALTER TABLE "Trade" ADD COLUMN IF NOT EXISTS "castleId" UUID;
ALTER TABLE "Trade" ADD COLUMN IF NOT EXISTS "offerResources" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "Trade" ADD COLUMN IF NOT EXISTS "requestResources" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "Trade" ADD COLUMN IF NOT EXISTS "proposerConfirm" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Trade" ADD COLUMN IF NOT EXISTS "partnerConfirm" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Trade" ADD COLUMN IF NOT EXISTS "proposerCaravanId" TEXT;
ALTER TABLE "Trade" ADD COLUMN IF NOT EXISTS "partnerCaravanId" TEXT;
ALTER TABLE "Trade" ADD COLUMN IF NOT EXISTS "expiresAt" TIMESTAMPTZ;
ALTER TABLE "Trade" ADD COLUMN IF NOT EXISTS "settledAt" TIMESTAMPTZ;

ALTER TABLE "Trade"
  ADD CONSTRAINT "Trade_castleId_fkey"
  FOREIGN KEY ("castleId") REFERENCES "TradeCastle"("id") ON DELETE SET NULL ON UPDATE CASCADE;
