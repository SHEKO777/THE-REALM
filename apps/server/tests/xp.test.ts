import { describe, expect, it } from "vitest";
import { MAX_LEVEL } from "../src/game/progression/levels.js";
import {
  applyXpGain,
  levelForTotalXp,
  totalXpForLevel,
  xpForNextLevel,
} from "../src/game/progression/xp.js";

describe("xp curve (amendment 1: current-level semantics)", () => {
  it("matches approved table values", () => {
    expect(xpForNextLevel(1)).toBe(100);
    expect(xpForNextLevel(2)).toBe(282);
    expect(xpForNextLevel(3)).toBe(519);
    expect(xpForNextLevel(5)).toBe(1118);
  });

  it("carries remainder across level-ups: L1 +120 -> L2 20/282", () => {
    expect(applyXpGain(1, 0, 120)).toEqual({ level: 2, xp: 20 });
  });

  it("carries across multiple levels", () => {
    // L1 0 +500: 500-100=400 -> L2; 400-282=118 -> L3 with 118 (< 519).
    expect(applyXpGain(1, 0, 500)).toEqual({ level: 3, xp: 118 });
  });

  it("caps at MAX_LEVEL", () => {
    const r = applyXpGain(MAX_LEVEL, 0, 1_000_000);
    expect(r.level).toBe(MAX_LEVEL);
    expect(r.xp).toBeLessThan(xpForNextLevel(MAX_LEVEL));
  });

  it("totalXp/levelForTotalXp helpers stay consistent (tests only)", () => {
    expect(totalXpForLevel(2)).toBe(100);
    expect(levelForTotalXp(99)).toBe(1);
    expect(levelForTotalXp(100)).toBe(2);
  });
});
