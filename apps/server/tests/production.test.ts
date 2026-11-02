import { describe, expect, it } from "vitest";
import { BASE_CAPS, PRODUCTION_BUILDING, STARTING_BALANCES } from "../src/game/economy/config.js";
import { accrue, capFor, productionRateFor } from "../src/game/economy/production.js";
import { getBuildingDef } from "../src/game/buildings/config.js";

describe("production math (pure, fake-clock friendly)", () => {
  it("accrues hourly and floors display via 6dp persistence", () => {
    const r = accrue(0, 60, 8 * 3_600_000, 5000);
    expect(r.amount).toBeCloseTo(480, 6);
    expect(r.lostToCap).toBe(0);
  });

  it("clamps at cap and reports lostToCap", () => {
    const r = accrue(4900, 60, 8 * 3_600_000, 5000);
    expect(r.amount).toBe(5000);
    expect(r.credited).toBe(100);
    expect(r.lostToCap).toBeCloseTo(380, 6);
  });

  it("treats zero/negative elapsed as zero gain", () => {
    expect(accrue(100, 60, 0, 5000).credited).toBe(0);
    expect(accrue(100, 60, -5000, 5000).credited).toBe(0);
  });

  it("Phase 16: no free passive production — zero buildings means zero income", () => {
    for (const type of ["gold", "wood", "stone", "food", "gems"] as const) {
      expect(productionRateFor(type, 0, 50, "warden")).toBe(0);
      expect(productionRateFor(type, -3, 50, "warden")).toBe(0);
      expect(productionRateFor(type, Number.NaN, 50, "warden")).toBe(0);
    }
    // ...and there is no base rate table to fall back on.
    expect(PRODUCTION_BUILDING.gems).toBe("gem_mine");
  });

  it("starting purse is deliberately limited", () => {
    expect(STARTING_BALANCES).toEqual({ gold: 400, wood: 200, stone: 200, food: 300, gems: 5 });
    expect(STARTING_BALANCES.gold).toBeLessThan(BASE_CAPS.gold);
  });

  it("income equals building base rate x summed levels", () => {
    const farm = getBuildingDef("farm");
    expect(productionRateFor("food", 1, 1, "warden")).toBeCloseTo(farm.basePerHourPerLevel, 6);
    expect(productionRateFor("food", 4, 1, "warden")).toBeCloseTo(farm.basePerHourPerLevel * 4, 6);
    const mine = getBuildingDef("mine");
    expect(productionRateFor("gold", 2, 1, "warden")).toBeCloseTo(mine.basePerHourPerLevel * 2, 6);
    // Each resource reads its own building: a mine never produces wood.
    const sawmill = getBuildingDef("sawmill");
    expect(productionRateFor("wood", 2, 1, "warden")).toBeCloseTo(sawmill.basePerHourPerLevel * 2, 6);
  });

  it("archetype multipliers apply to production, gold gets both", () => {
    // Warlord: productionMult 0.8, goldMult 1.
    expect(productionRateFor("food", 3, 1, "warlord")).toBeCloseTo(productionRateFor("food", 3, 1, "warden") * 0.8, 6);
    expect(productionRateFor("gold", 3, 1, "warlord")).toBeCloseTo(productionRateFor("gold", 3, 1, "warden") * 0.8, 6);
    // Steward: productionMult 1.35 AND goldMult 1.25 -> gold is 1.6875x.
    expect(productionRateFor("food", 3, 1, "steward")).toBeCloseTo(productionRateFor("food", 3, 1, "warden") * 1.35, 6);
    expect(productionRateFor("gold", 3, 1, "steward")).toBeCloseTo(
      productionRateFor("gold", 3, 1, "warden") * 1.35 * 1.25,
      6,
    );
    // Ranger: production untouched, gold +10%.
    expect(productionRateFor("food", 3, 1, "ranger")).toBeCloseTo(productionRateFor("food", 3, 1, "warden"), 6);
    expect(productionRateFor("gold", 3, 1, "ranger")).toBeCloseTo(productionRateFor("gold", 3, 1, "warden") * 1.1, 6);
  });

  it("level scales rate +2%/level and cap +10%/level", () => {
    expect(productionRateFor("gold", 3, 5, "warden")).toBeCloseTo(productionRateFor("gold", 3, 1, "warden") * 1.08, 6);
    expect(capFor(5, "gold")).toBeCloseTo(5000 * 1.4, 6);
    expect(capFor(1, "gold")).toBe(BASE_CAPS.gold);
  });

  it("warehouse-style cap modifiers multiply, they do not add", () => {
    expect(capFor(1, "gold", { caps: 0.2, storageMult: 1.5 })).toBeCloseTo(5000 * 1.2 * 1.5, 6);
  });
});
