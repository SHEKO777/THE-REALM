import { describe, expect, it } from "vitest";
import {
  ARMY_FILE_GAP_PX,
  ARMY_FIGURE_PX,
  ARMY_LIMBS_PER_SOLDIER,
  ARMY_TIERS,
  MAX_ARMY_ANIMATED_LIMBS,
  MAX_ARMY_ANIMATION_CALCULATIONS,
  MAX_ARMY_SOLDIERS,
  MAX_FORMATION_HEIGHT_PX,
  MARKER_FIT_SCREEN_FACTOR,
  MAX_FORMATION_WIDTH_PX,
  SCOUT_FIGURE_PX,
  approachAngle,
  armyTierForTroops,
  armyTierIds,
  battleTimeline,
  fightPose,
  layoutFormation,
  markerHitRadiusPx,
  markerScreenFactor,
  screenSpaceScale,
  shortestAngleDelta,
  walkPhase,
  walkPose,
} from "./unitArt";

/**
 * Phase 27 — army visual tiers and articulation math.
 * The exact boundary set is contractual: exactly five bounded tiers.
 */

describe("army visual tiers", () => {
  it("has exactly five tiers with the contractual range table", () => {
    expect(ARMY_TIERS).toHaveLength(5);
    expect(armyTierIds()).toEqual([1, 2, 3, 4, 5]);
    expect(ARMY_TIERS.map((t) => [t.minTroops, t.maxTroops])).toEqual([
      [1, 100],
      [101, 1_000],
      [1_001, 10_000],
      [10_001, 100_000],
      [100_001, null],
    ]);
  });

  it("maps every exact boundary to the right tier", () => {
    const boundaries: [number, number][] = [
      [1, 1],
      [100, 1],
      [101, 2],
      [1_000, 2],
      [1_001, 3],
      [10_000, 3],
      [10_001, 4],
      [100_000, 4],
      [100_001, 5],
    ];
    for (const [troops, tier] of boundaries) {
      expect(armyTierForTroops(troops).id, `troops=${troops}`).toBe(tier);
    }
  });

  it("handles missing, zero, negative, fractional and non-finite counts safely", () => {
    for (const bad of [undefined, null, 0, -1, -999, Number.NaN, -Infinity, "nope", {}]) {
      expect(armyTierForTroops(bad).id).toBe(1);
    }
    expect(armyTierForTroops(Infinity).id).toBe(5);
    expect(armyTierForTroops(100.9).id).toBe(1); // floors to 100, still Tier 1
    expect(armyTierForTroops(101.9).id).toBe(2); // floors to 101, Tier 2
  });

  it("never throws on Symbol, BigInt or hostile coercion, and caps safely", () => {
    const hostile = {
      valueOf() {
        throw new Error("valueOf exploded");
      },
      toString() {
        throw new Error("toString exploded");
      },
    };
    const hostileProxy = new Proxy(
      {},
      {
        get() {
          throw new Error("proxy exploded");
        },
        getPrototypeOf() {
          throw new Error("proxy exploded");
        },
      },
    );
    // Symbol() throws inside Number(); the mapper must degrade, not crash.
    for (const bad of [Symbol("troops"), hostile, hostileProxy]) {
      expect(armyTierForTroops(bad).id).toBe(1);
    }
    // BigInt is a legitimate serialized count and must map by magnitude.
    expect(armyTierForTroops(50n).id).toBe(1);
    expect(armyTierForTroops(101n).id).toBe(2);
    expect(armyTierForTroops(100_001n).id).toBe(5);
    expect(armyTierForTroops(10n ** 100n).id).toBe(5);
    // Numeric strings keep working exactly like the previous behaviour.
    expect(armyTierForTroops("101").id).toBe(2);
    expect(layoutFormation(Symbol("troops"), 0).soldierCount).toBe(4);
  });
});

describe("bounded formations", () => {
  it("never exceeds the soldier cap, screen-space caps or limb-calc cap", () => {
    const headings = [0, Math.PI / 6, Math.PI / 4, Math.PI / 2, 2.4, Math.PI];
    for (const tier of ARMY_TIERS) {
      const probe = tier.maxTroops ?? 1_000_000;
      for (const heading of headings) {
        const formation = layoutFormation(probe, heading);
        expect(formation.tier.id).toBe(tier.id);
        expect(formation.soldierCount).toBeLessThanOrEqual(MAX_ARMY_SOLDIERS);
        expect(formation.widthPx).toBeLessThanOrEqual(MAX_FORMATION_WIDTH_PX + 0.001);
        expect(formation.heightPx).toBeLessThanOrEqual(MAX_FORMATION_HEIGHT_PX + 0.001);
        expect(formation.widthPx).toBeGreaterThan(0);
        expect(formation.heightPx).toBeGreaterThan(0);
        for (const slot of formation.slots) {
          expect(Number.isFinite(slot.xPx)).toBe(true);
          expect(Number.isFinite(slot.yPx)).toBe(true);
        }
        expect(formation.soldierCount * ARMY_LIMBS_PER_SOLDIER).toBeLessThanOrEqual(MAX_ARMY_ANIMATED_LIMBS);
        expect(formation.soldierCount * ARMY_LIMBS_PER_SOLDIER).toBeLessThanOrEqual(MAX_ARMY_ANIMATION_CALCULATIONS);
      }
    }
  });

  it("grows visibly but stays bounded from tier 1 to tier 5", () => {
    const counts = [50, 500, 5_000, 50_000, 500_000].map((n) => layoutFormation(n, 0));
    expect(counts.map((f) => f.soldierCount)).toEqual([4, 9, 12, 20, 28]);
    for (let i = 1; i < counts.length; i++) {
      const previous = counts[i - 1]!;
      const current = counts[i]!;
      expect(current.soldierCount).toBeGreaterThan(previous.soldierCount);
      expect(current.widthPx * current.heightPx).toBeGreaterThanOrEqual(previous.widthPx * previous.heightPx * 0.9);
    }
  });

  it("rotates ranks with the travel heading while keeping every offset bounded", () => {
    const east = layoutFormation(500_000, 0);
    const south = layoutFormation(500_000, Math.PI / 2);
    // A rank is perpendicular to travel: moving east spreads vertically;
    // moving south spreads horizontally.
    const spread = (f: typeof east) => {
      const xs = f.slots.map((s) => s.xPx);
      const ys = f.slots.map((s) => s.yPx);
      return { x: Math.max(...xs) - Math.min(...xs), y: Math.max(...ys) - Math.min(...ys) };
    };
    expect(spread(east).y).toBeGreaterThan(spread(east).x);
    expect(spread(south).x).toBeGreaterThan(spread(south).y);
  });

  it("keeps every soldier's phase offset in range and distinct within a tier", () => {
    const formation = layoutFormation(500_000, 0);
    const phases = formation.slots.map((s) => s.phaseOffset);
    expect(new Set(phases).size).toBe(formation.soldierCount);
    for (const phase of phases) {
      expect(phase).toBeGreaterThanOrEqual(0);
      expect(phase).toBeLessThan(1);
    }
    // Adjacent files/ranks are not all in lockstep.
    expect(new Set(phases.map((p) => p.toFixed(2))).size).toBeGreaterThan(1);
  });

  it("uses a fixed file gap independent of the actual troop count", () => {
    const small = layoutFormation(1, 0);
    const huge = layoutFormation(1_000_000_000, 0);
    expect(small.tier.id).toBe(1);
    expect(huge.tier.id).toBe(5);
    expect(small.soldierCount).toBe(4);
    expect(huge.soldierCount).toBe(28);
    expect(huge.widthPx).toBeLessThanOrEqual(MAX_FORMATION_WIDTH_PX);
    expect(ARMY_FILE_GAP_PX).toBeGreaterThan(0);
  });
});

describe("articulated walk cycle", () => {
  it("alternates legs and contralateral arms through a full cycle", () => {
    const quarter = walkPose(0.25, true);
    const threeQuarter = walkPose(0.75, true);
    expect(quarter.legFront).toBeCloseTo(30);
    expect(quarter.legBack).toBeCloseTo(-30);
    expect(quarter.armFront).toBeCloseTo(-24);
    expect(quarter.armBack).toBeCloseTo(24);
    expect(threeQuarter.legFront).toBeCloseTo(-30);
    expect(threeQuarter.legBack).toBeCloseTo(30);
    expect(threeQuarter.armFront).toBeCloseTo(24);
    expect(threeQuarter.armBack).toBeCloseTo(-24);
    // Limbs cross the neutral pose during the cycle (real articulation).
    expect(Math.sign(walkPose(0.1, true).legFront)).not.toBe(Math.sign(threeQuarter.legFront));
  });

  it("adds restrained secondary body/head/cloak motion", () => {
    const pose = walkPose(0.25, true);
    expect(Math.abs(pose.bodyBob)).toBeGreaterThan(0);
    expect(Math.abs(pose.headTilt)).toBeGreaterThan(0);
    expect(Math.abs(pose.cloakSway)).toBeGreaterThan(0);
    expect(Math.abs(pose.bodyBob)).toBeLessThan(2);
    expect(Math.abs(pose.headTilt)).toBeLessThan(4);
    expect(Math.abs(pose.cloakSway)).toBeLessThan(8);
  });

  it("returns a fixed idle stance, never a mid-stride freeze", () => {
    const idleA = walkPose(0.25, false);
    const idleB = walkPose(0.75, false);
    expect(idleA).toEqual(idleB);
    expect(idleA.stride).toBe(0);
    expect(idleA.legFront).toBe(-2);
    expect(idleA.legBack).toBe(2);
  });

  it("normalizes phases and survives invalid animation inputs", () => {
    expect(walkPhase(0)).toBeCloseTo(0);
    expect(walkPhase(205, 0, 820)).toBeCloseTo(0.25);
    expect(walkPhase(205, 0.5, 820)).toBeCloseTo(0.75);
    expect(walkPhase(Number.NaN)).toBe(0);
    expect(walkPhase(0, Number.NaN)).toBe(0);
    expect(walkPose(Number.NaN, true).legFront).toBe(0);
    expect(Number.isFinite(walkPose(-2.25, true).legFront)).toBe(true);
  });

  it("interpolates headings smoothly without wrap-around jumps", () => {
    expect(shortestAngleDelta(Math.PI - 0.1, -Math.PI + 0.1)).toBeCloseTo(0.2, 5);
    const tiny = approachAngle(0.1, 0.2, 0);
    expect(tiny).toBeCloseTo(0.1);
    const almost = approachAngle(3.0, -3.0, 500, 10);
    expect(Math.abs(shortestAngleDelta(almost, -3.0))).toBeLessThan(0.1);
    expect(Number.isFinite(approachAngle(Number.NaN, 1, 16))).toBe(true);
    expect(shortestAngleDelta(Number.NaN, 1)).toBe(0);
  });
});

describe("Phase 30 map-relative marker zoom scaling", () => {
  const FIT = 1.056675749318801;
  const MAX = 40;

  it("is 1 at max zoom and shrinks monotonically to the fit floor", () => {
    expect(markerScreenFactor(MAX, FIT, MAX)).toBe(1);
    // Never above 1, even if a caller passes a zoom beyond ZOOM_MAX.
    expect(markerScreenFactor(200, FIT, MAX)).toBe(1);
    expect(markerScreenFactor(FIT, FIT, MAX)).toBeCloseTo(MARKER_FIT_SCREEN_FACTOR, 10);
    expect(markerScreenFactor(0.5, FIT, MAX)).toBeCloseTo(MARKER_FIT_SCREEN_FACTOR, 10);

    // Every real page zoom step is monotonic and bounded.
    const zooms = [FIT, 1.2, 1.59, 2.39, 3.59, 5.39, 8.08, 12.12, 18.19, 27.28, MAX, MAX + 1];
    let prev = 0;
    for (const z of zooms) {
      const f = markerScreenFactor(z, FIT, MAX);
      expect(f).toBeGreaterThanOrEqual(prev - 1e-12);
      expect(f).toBeGreaterThanOrEqual(MARKER_FIT_SCREEN_FACTOR - 1e-12);
      expect(f).toBeLessThanOrEqual(1 + 1e-12);
      prev = f;
    }

    // The fit marker is visibly smaller than the max-zoom marker: 42%.
    const fitArmy = ARMY_FIGURE_PX * markerScreenFactor(FIT, FIT, MAX);
    const maxArmy = ARMY_FIGURE_PX * markerScreenFactor(MAX, FIT, MAX);
    expect(fitArmy / maxArmy).toBeCloseTo(MARKER_FIT_SCREEN_FACTOR, 10);
  });

  it("never divides by zero on a degenerate viewport or invalid numbers", () => {
    expect(markerScreenFactor(Number.NaN, FIT, MAX)).toBeGreaterThan(0);
    expect(markerScreenFactor(1, Number.NaN, MAX)).toBeGreaterThan(0);
    expect(markerScreenFactor(5, 5, 5)).toBe(1);
    expect(markerScreenFactor(5, 5, 0)).toBe(1);
  });

  it("floors the click radius while following the visual marker down", () => {
    expect(markerHitRadiusPx(26, 1)).toBeCloseTo(26, 6);
    expect(markerHitRadiusPx(26, 0.42)).toBeCloseTo(16, 6); // 10.92 -> 16 floor
    expect(markerHitRadiusPx(24, 0.5)).toBeCloseTo(16, 6); // 12 -> 16 floor
    expect(markerHitRadiusPx(26, 0.8)).toBeCloseTo(20.8, 6);
    expect(markerHitRadiusPx(26, Number.NaN)).toBe(26);
  });
});

describe("Phase 28 screen-space sizing and combat beats", () => {
  it("renders battle-effect primitives at a constant CSS-pixel size at every zoom", () => {
    // The live viewBox scale at fit / mid / maximum zoom for a 900px viewport.
    const viewport = 900;
    for (const viewH of [2860, 620, 72.5]) {
      const unitsPerPx = viewH / viewport;
      const scout = screenSpaceScale(unitsPerPx, SCOUT_FIGURE_PX);
      const army = screenSpaceScale(unitsPerPx, ARMY_FIGURE_PX);
      expect(scout / unitsPerPx).toBeCloseTo(SCOUT_FIGURE_PX, 6);
      expect(army / unitsPerPx).toBeCloseTo(ARMY_FIGURE_PX, 6);
      // Army tiers still differ by their own relative soldierScale.
      const tierScales = ARMY_TIERS.map((t) => (army * t.soldierScale) / unitsPerPx);
      expect(new Set(tierScales.map((s) => s.toFixed(3))).size).toBe(ARMY_TIERS.length);
    }
    expect(screenSpaceScale(Number.NaN, SCOUT_FIGURE_PX)).toBe(SCOUT_FIGURE_PX);
    expect(screenSpaceScale(0, ARMY_FIGURE_PX)).toBe(ARMY_FIGURE_PX);
  });

  it("drives a bounded approach -> clash -> aftermath -> done timeline", () => {
    const started = 1_000;
    const at = (ms: number) => battleTimeline(started, started + ms);
    expect(at(0).phase).toBe("approach");
    expect(at(0).t).toBe(0);
    expect(at(0.28 * 2600).approach).toBeCloseTo(1);
    expect(at(0.5 * 2600).phase).toBe("clash");
    expect(at(0.5 * 2600).clash).toBeGreaterThan(0);
    expect(at(0.8 * 2600).phase).toBe("aftermath");
    expect(at(0.8 * 2600).aftermath).toBeGreaterThan(0);
    expect(at(2600).phase).toBe("done");
    expect(at(2600).done).toBe(true);
    expect(at(2600).opacity).toBe(0);
    // Clamped for clock skew, never NaN.
    expect(battleTimeline(started, started - 5_000).t).toBe(0);
    expect(battleTimeline(Number.NaN, Number.NaN).t).toBe(0);
  });

  it("keeps a real weapon/swing and brace cycle during combat", () => {
    const zero = fightPose(0);
    const quarter = fightPose(90); // quarter of the 360ms fight cycle
    const threeQuarter = fightPose(270);
    expect(quarter.armFront).toBeLessThan(zero.armFront); // deeper strike
    expect(threeQuarter.armFront).toBeGreaterThan(quarter.armFront); // recovery
    expect(quarter.armFront).toBeLessThan(-40);
    expect(Math.abs(quarter.armBack)).toBeGreaterThan(0); // shield/guard arm moves
    expect(zero.legFront).toBe(7);
    expect(zero.legBack).toBe(-7);
    expect(fightPose(90, 0, 0)).toMatchObject({ armFront: 0, armBack: 0, legFront: 0, legBack: 0 });
    expect(Number.isFinite(fightPose(Number.NaN).armFront)).toBe(true);
  });
});
