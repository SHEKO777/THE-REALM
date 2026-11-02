import {
  BASE_CAPS,
  CAP_SCALE_PER_LEVEL,
  LEVEL_PROD_BONUS_PER_LEVEL,
  PRODUCTION_BUILDING,
  type ResourceId,
} from "./config.js";
import { getBuildingDef } from "../buildings/config.js";
import { archetypeModifiers } from "../rulers/archetypes.js";

export type CapModifiers = { caps?: number; storageMult?: number };

// Phase 16: production is 100% building-driven. `buildingLevels` is the summed
// level of the producing building across every tile the ruler owns. Zero
// buildings means zero income for that resource — no free passive rates.
export function productionRateFor(
  type: ResourceId,
  buildingLevels: number,
  rulerLevel: number,
  archetypeId: string,
): number {
  if (!Number.isFinite(buildingLevels) || buildingLevels <= 0) return 0;
  const def = getBuildingDef(PRODUCTION_BUILDING[type]);
  const mods = archetypeModifiers(archetypeId);
  const mult = mods.productionMult * (type === "gold" ? mods.goldMult : 1);
  const levelScale = 1 + LEVEL_PROD_BONUS_PER_LEVEL * Math.max(0, rulerLevel - 1);
  return def.basePerHourPerLevel * buildingLevels * levelScale * mult;
}

export function capFor(rulerLevel: number, type: ResourceId, mods: CapModifiers = {}): number {
  const storageMult = mods.storageMult ?? 1;
  return (
    BASE_CAPS[type] *
    (1 + CAP_SCALE_PER_LEVEL * Math.max(0, rulerLevel - 1) + (mods.caps ?? 0)) *
    storageMult
  );
}

// Pure accrual with injected elapsed time (fake-clock friendly).
// Returns rounded-to-6dp values for NUMERIC(20,6) persistence.
export function accrue(
  stored: number,
  ratePerHour: number,
  elapsedMs: number,
  cap: number,
): { amount: number; credited: number; lostToCap: number } {
  const elapsedHours = Math.max(0, elapsedMs) / 3_600_000;
  const gain = ratePerHour * elapsedHours;
  const raw = stored + gain;
  const amount = Math.min(cap, raw);
  const round6 = (n: number) => Math.round(n * 1_000_000) / 1_000_000;
  return { amount: round6(amount), credited: round6(amount - stored), lostToCap: round6(raw - amount) };
}
