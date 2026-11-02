import { describe, expect, it } from "vitest";
import {
  ARMY_FIGURE_PX,
  MARKER_FIT_SCREEN_FACTOR,
  MARKER_ZOOM_EXPONENT,
  SCOUT_FIGURE_PX,
  markerHitRadiusPx,
  markerScreenFactor,
  screenSpaceScale,
} from "./unitArt";

/**
 * Army/scout marker zoom regression (real-browser measurements, 1040x664 map
 * container): a region is 32 world units - ~5.8 CSS px at fit and ~219 px at
 * zoom 40. The stationary army rendered 24.42x33.86 px at zoom 40 (33.86 px of
 * height at markerScale 1) and the scout 29.29x38.50 px.
 *
 * The old logarithmic factor only fell to 0.42 at fit, so a 38x map zoom-out
 * changed a marker by 2.4x: its WORLD footprint inflated from 4.9 to 78.6
 * units (16x), i.e. 2.4 regions tall. That is the inflation a player sees as
 * "the marker grows when I zoom out", so these tests pin the replacement rule.
 */
const FIT = 1.056675749318801; // real fit zoom for a 1040x664 container
const MAX = 40;
const K = 3878; // MapPageB zoom base (WORLD_W)
const VIEWPORT_H = 664;
const REGION_WORLD_UNITS = 32;
const ARMY_MAX_H_PX = 33.86;
const SCOUT_MAX_H_PX = 38.5;

/** World units per CSS pixel at a zoom level (the page's `unitsPerPx`). */
const unitsPerPx = (zoom: number) => K / zoom / VIEWPORT_H;
const armyHeightPx = (zoom: number) => ARMY_MAX_H_PX * markerScreenFactor(zoom, FIT, MAX);
const scoutHeightPx = (zoom: number) => SCOUT_MAX_H_PX * markerScreenFactor(zoom, FIT, MAX);

describe("army/scout markers follow the map zoom", () => {
  const ZOOMS = [MAX, 27.28, 18.19, 12.12, 8.08, 5.39, 3.59, 2.39, 1.59, FIT];

  it("never grows while the map zooms out, for both markers", () => {
    let prevArmy = Infinity;
    let prevScout = Infinity;
    for (const z of ZOOMS) {
      const army = armyHeightPx(z);
      const scout = scoutHeightPx(z);
      expect(army).toBeLessThanOrEqual(prevArmy + 1e-9);
      expect(scout).toBeLessThanOrEqual(prevScout + 1e-9);
      prevArmy = army;
      prevScout = scout;
    }
    // Unchanged at maximum zoom, floored at fit.
    expect(armyHeightPx(MAX)).toBeCloseTo(ARMY_MAX_H_PX, 6);
    expect(armyHeightPx(FIT)).toBeCloseTo(ARMY_MAX_H_PX * MARKER_FIT_SCREEN_FACTOR, 6);
    expect(scoutHeightPx(FIT)).toBeCloseTo(SCOUT_MAX_H_PX * MARKER_FIT_SCREEN_FACTOR, 6);
  });

  it("keeps the marker's world footprint bounded by the map, not the screen", () => {
    const worldHeight = (zoom: number) => armyHeightPx(zoom) * unitsPerPx(zoom);
    const fitWorld = worldHeight(FIT);
    const maxWorld = worldHeight(MAX);
    // About one region tall at fit (was ~2.4 with the old 0.42 floor).
    expect(fitWorld / REGION_WORLD_UNITS).toBeLessThan(1.4);
    // The footprint grows ~8x instead of ~16x over the whole zoom range.
    expect(fitWorld / maxWorld).toBeLessThan(9);
    // Zooming out shrinks the marker, it never inflates it.
    expect(fitWorld).toBeGreaterThan(maxWorld);
  });

  it("is monotonic in zoom, with a bounded floor and ceiling", () => {
    for (let z = FIT; z <= MAX * 1.2; z += 0.5) {
      const f = markerScreenFactor(z, FIT, MAX);
      expect(f).toBeGreaterThanOrEqual(MARKER_FIT_SCREEN_FACTOR - 1e-12);
      expect(f).toBeLessThanOrEqual(1 + 1e-12);
      expect(markerScreenFactor(z * 1.5, FIT, MAX)).toBeGreaterThanOrEqual(f - 1e-12);
    }
    expect(MARKER_ZOOM_EXPONENT).toBeGreaterThan(0);
    expect(MARKER_ZOOM_EXPONENT).toBeLessThan(1);
    expect(MARKER_FIT_SCREEN_FACTOR).toBeLessThan(0.42); // stricter than the old floor
  });

  it("keeps degenerate viewports and invalid input safe", () => {
    expect(markerScreenFactor(5, 5, 5)).toBe(1); // no zoom range to follow
    expect(markerScreenFactor(5, 5, 0)).toBe(1);
    expect(markerScreenFactor(Number.NaN, FIT, MAX)).toBeGreaterThan(0);
    expect(markerScreenFactor(1, Number.NaN, MAX)).toBeGreaterThan(0);
    expect(Number.isFinite(markerScreenFactor(1, FIT, Number.POSITIVE_INFINITY))).toBe(true);
    expect(markerScreenFactor(FIT / 2, FIT, MAX)).toBeCloseTo(MARKER_FIT_SCREEN_FACTOR, 12);
  });

  it("drives the figure and the hit target from the same bounded factor", () => {
    for (const zoom of ZOOMS) {
      const f = markerScreenFactor(zoom, FIT, MAX);
      const upp = unitsPerPx(zoom);
      // Rendered CSS size = world scale / units-per-pixel.
      expect(screenSpaceScale(upp, ARMY_FIGURE_PX * f) / upp).toBeCloseTo(ARMY_FIGURE_PX * f, 9);
      expect(screenSpaceScale(upp, SCOUT_FIGURE_PX * f) / upp).toBeCloseTo(SCOUT_FIGURE_PX * f, 9);
      // Selection stays possible at the smallest marker.
      expect(markerHitRadiusPx(26, f)).toBeGreaterThanOrEqual(16);
    }
    expect(markerHitRadiusPx(26, MARKER_FIT_SCREEN_FACTOR)).toBe(16);
  });
});
