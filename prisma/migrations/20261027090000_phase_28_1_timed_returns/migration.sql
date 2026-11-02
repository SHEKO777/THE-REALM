-- Phase 28.1 - timed, authoritative scout returns. ADDITIVE ONLY.
--
-- A recalled scout keeps travelling over the real region graph instead of
-- teleporting. `startFraction` records how much of the persisted return route
-- the scout had already covered when the return began (0..1). Fresh missions
-- default to 0.
--
-- No existing table, row or column is removed or rewritten. Existing missions
-- behave exactly as before (their fraction is 0).

ALTER TABLE "RegionScoutMission"
  ADD COLUMN IF NOT EXISTS "startFraction" DOUBLE PRECISION NOT NULL DEFAULT 0;
