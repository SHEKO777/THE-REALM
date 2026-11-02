import { describe, expect, it } from "vitest";
import {
  centrality,
  difficultyAt,
  difficultyBand,
  distanceFromCenter,
  DIFFICULTY_BANDS,
} from "../src/game/difficulty.js";

const SIZE = 128;

describe("centerward difficulty gradient", () => {
  it("names four bands from rim to heart", () => {
    expect([...DIFFICULTY_BANDS]).toEqual(["OUTER", "MID", "INNER", "CORE"]);
    expect(difficultyBand(SIZE, 0, 0)).toBe("OUTER");
    expect(difficultyBand(SIZE, 63, 63)).toBe("CORE");
  });

  it("is monotonic walking from the rim to the centre", () => {
    const order = (b: string) => DIFFICULTY_BANDS.indexOf(b as (typeof DIFFICULTY_BANDS)[number]);
    let prev = -1;
    for (let d = 63; d >= 0; d--) {
      const b = difficultyBand(SIZE, 63, 63 - d);
      expect(order(b)).toBeGreaterThanOrEqual(prev);
      prev = order(b);
    }
  });

  it("mounts enemies and rewards together toward the heart", () => {
    const outer = difficultyAt(SIZE, 5, 100);
    const core = difficultyAt(SIZE, 63, 63);
    expect(core.enemyPowerMult).toBeGreaterThan(outer.enemyPowerMult);
    expect(core.rewardMult).toBeGreaterThan(outer.rewardMult);
    expect(core.risk).toBeGreaterThan(outer.risk);
    // Outer stays gentle, core genuinely dangerous.
    expect(outer.enemyPowerMult).toBeLessThan(1);
    expect(core.enemyPowerMult).toBeGreaterThan(2);
  });

  it("centres and distances behave at the edges", () => {
    expect(centrality(SIZE, 0, 0)).toBeCloseTo(0, 10);
    expect(centrality(SIZE, 63, 63)).toBeGreaterThan(0.95);
    expect(distanceFromCenter(SIZE, 0, 0)).toBeGreaterThan(distanceFromCenter(SIZE, 60, 60));
  });
});
