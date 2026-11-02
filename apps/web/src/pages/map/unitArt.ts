/**
 * Phase 27 — bounded army visual tiers, formation layout and walk-cycle math.
 *
 * Pure presentation logic. Nothing in this module reads or changes gameplay
 * state: the caller passes the authoritative troop count and receives only a
 * representative, hard-capped visual formation. The actual count, combat
 * strength, route, timing and visibility all remain server-owned.
 *
 * Exactly five tiers exist. Every tier is capped in the number of visible
 * soldiers, in screen-space width/height, and in the per-frame limb
 * calculations, so a 100,001+ host can never grow without bound.
 */

export type ArmyTierId = 1 | 2 | 3 | 4 | 5;

export type ArmyTier = {
  id: ArmyTierId;
  label: string;
  minTroops: number;
  /** Inclusive; null = no upper bound (Tier 5). */
  maxTroops: number | null;
  columns: number;
  rows: number;
  soldierScale: number;
  /** A standard bearer is part of the visible formation. */
  standard: boolean;
  banner: "none" | "small" | "large";
};

/** Five tiers only — do not add a sixth. */
export const ARMY_TIERS: readonly ArmyTier[] = Object.freeze([
  { id: 1, label: "Band", minTroops: 1, maxTroops: 100, columns: 2, rows: 2, soldierScale: 1, standard: false, banner: "none" },
  { id: 2, label: "Company", minTroops: 101, maxTroops: 1_000, columns: 3, rows: 3, soldierScale: 0.98, standard: false, banner: "none" },
  { id: 3, label: "Host", minTroops: 1_001, maxTroops: 10_000, columns: 4, rows: 3, soldierScale: 0.96, standard: true, banner: "small" },
  { id: 4, label: "Army", minTroops: 10_001, maxTroops: 100_000, columns: 5, rows: 4, soldierScale: 0.94, standard: true, banner: "large" },
  { id: 5, label: "Great host", minTroops: 100_001, maxTroops: null, columns: 7, rows: 4, soldierScale: 0.92, standard: true, banner: "large" },
] as const);

/** Screen-space spacing (before the viewport scale is applied). */
export const ARMY_FILE_GAP_PX = 8.5;
export const ARMY_RANK_GAP_PX = 8;
export const ARMY_FIGURE_HALF_WIDTH_PX = 8.5;
export const ARMY_FIGURE_TOP_PX = 24;
export const ARMY_STANDARD_TOP_PX = 36;
export const ARMY_FIGURE_BOTTOM_PX = 3;

/** Strict visual caps for every tier, in screen pixels. */
export const MAX_FORMATION_WIDTH_PX = 88;
export const MAX_FORMATION_HEIGHT_PX = 84;

/** Worst case = the widest/largest tier; used by tests and QA hooks. */
export const MAX_ARMY_SOLDIERS = ARMY_TIERS.reduce(
  (max, tier) => Math.max(max, tier.columns * tier.rows),
  0,
);
export const ARMY_LIMBS_PER_SOLDIER = 4;
export const MAX_ARMY_ANIMATED_LIMBS = MAX_ARMY_SOLDIERS * ARMY_LIMBS_PER_SOLDIER;
export const MAX_ARMY_ANIMATION_CALCULATIONS = MAX_ARMY_ANIMATED_LIMBS;

const TAU = Math.PI * 2;
export const WALK_CYCLE_MS = 820;

/**
 * Coerce an untrusted display value to a number without ever throwing.
 *
 * `Number(Symbol())` and objects with a throwing `valueOf`/`toString`/
 * `Symbol.toPrimitive` (or a hostile Proxy) raise. The tier mapper is called
 * with whatever the payload contains, so coercion failure must degrade to the
 * smallest formation instead of crashing the map. BigInt is accepted; a
 * value beyond the double range becomes Infinity (Tier 5) naturally.
 */
function safeTroopNumber(count: unknown): number {
  if (typeof count === "number") return count;
  try {
    return Number(count);
  } catch {
    return Number.NaN;
  }
}

/**
 * Map an authoritative troop count to exactly one visual tier.
 *
 * Invalid input (missing, zero, negative, NaN, -Infinity, Symbol, hostile
 * coercion) safely maps to the smallest formation. +Infinity maps to the
 * largest, bounded formation. This function only chooses art; it never changes
 * the supplied count.
 */
export function armyTierForTroops(count: unknown): ArmyTier {
  const numeric = safeTroopNumber(count);
  if (numeric === Infinity) return ARMY_TIERS[4]!;
  if (!Number.isFinite(numeric) || numeric <= 0) return ARMY_TIERS[0]!;
  const n = Math.floor(numeric);
  if (n <= 100) return ARMY_TIERS[0]!;
  if (n <= 1_000) return ARMY_TIERS[1]!;
  if (n <= 10_000) return ARMY_TIERS[2]!;
  if (n <= 100_000) return ARMY_TIERS[3]!;
  return ARMY_TIERS[4]!;
}

export type FormationSlot = {
  /** Stable index in the unrotated formation (used for phase offsets). */
  index: number;
  row: number;
  column: number;
  /** Unrotated offset in screen pixels: +x = right, +y = down. */
  lateral: number;
  depth: number;
  /** 0..1 walk-cycle offset so soldiers never march in perfect lockstep. */
  phaseOffset: number;
  variant: number;
  standard: boolean;
};

export type LaidOutSlot = FormationSlot & {
  /** Rotated, capped offset in screen pixels. */
  xPx: number;
  yPx: number;
};

export type ArmyFormation = {
  tier: ArmyTier;
  slots: LaidOutSlot[];
  soldierCount: number;
  widthPx: number;
  heightPx: number;
};

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

function normalizePhase(phase: number): number {
  if (!Number.isFinite(phase)) return 0;
  const p = phase - Math.floor(phase);
  return p < 0 ? p + 1 : p;
}

function phaseOffsetFor(index: number, row: number): number {
  const i = Number.isFinite(index) ? Math.max(0, Math.floor(index)) : 0;
  const r = Number.isFinite(row) ? Math.max(0, Math.floor(row)) : 0;
  return round4(normalizePhase(i * 0.173 + r * 0.061));
}

/**
 * Build the representative formation for a troop count.
 *
 * `heading` is the map-space travel angle in radians (0 = +x/right). Slot
 * positions are rotated into that heading so ranks stay perpendicular to the
 * march, then uniformly scaled down if the rotated footprint would exceed the
 * strict visual caps. Individual soldiers stay upright.
 */
export function layoutFormation(count: unknown, heading = 0): ArmyFormation {
  const tier = armyTierForTroops(count);
  const h = Number.isFinite(heading) ? heading : 0;
  const cos = Math.cos(h);
  const sin = Math.sin(h);

  const raw: (FormationSlot & { x: number; y: number })[] = [];
  for (let row = 0; row < tier.rows; row++) {
    for (let column = 0; column < tier.columns; column++) {
      const index = row * tier.columns + column;
      const lateral = (column - (tier.columns - 1) / 2) * ARMY_FILE_GAP_PX;
      // Front rank (row 0) is ahead along the heading; back ranks trail it.
      const depth = ((tier.rows - 1) / 2 - row) * ARMY_RANK_GAP_PX;
      // Perpendicular (right of travel) + forward.
      raw.push({
        index,
        row,
        column,
        lateral,
        depth,
        phaseOffset: phaseOffsetFor(index, row),
        variant: (index * 7 + row * 3) % 3,
        standard: tier.standard && row === 0 && column === tier.columns - 1,
        x: lateral * -sin + depth * cos,
        y: lateral * cos + depth * sin,
      });
    }
  }

  const xs = raw.map((s) => s.x);
  const ys = raw.map((s) => s.y);
  const rawW = Math.max(...xs) - Math.min(...xs);
  const rawH = Math.max(...ys) - Math.min(...ys);
  const halfW = ARMY_FIGURE_HALF_WIDTH_PX;
  const hasStandard = raw.some((s) => s.standard);
  const top = hasStandard ? ARMY_STANDARD_TOP_PX : ARMY_FIGURE_TOP_PX;
  const bottom = ARMY_FIGURE_BOTTOM_PX;

  const roomW = Math.max(1, MAX_FORMATION_WIDTH_PX - halfW * 2);
  const roomH = Math.max(1, MAX_FORMATION_HEIGHT_PX - top - bottom);
  const scale = Math.min(
    1,
    rawW > 0.001 ? roomW / rawW : 1,
    rawH > 0.001 ? roomH / rawH : 1,
  );

  const slots: LaidOutSlot[] = raw
    .map((s) => ({ ...s, xPx: s.x * scale, yPx: s.y * scale }))
    // Painter's order for upright figures: higher on screen first.
    .sort((a, b) => a.yPx - b.yPx || a.xPx - b.xPx || a.index - b.index);

  const widthPx = Math.min(MAX_FORMATION_WIDTH_PX, rawW * scale + halfW * 2);
  const heightPx = Math.min(MAX_FORMATION_HEIGHT_PX, rawH * scale + top + bottom);

  return { tier, slots, soldierCount: slots.length, widthPx, heightPx };
}

/** Convenience: exactly five tiers, in ascending order. */
export function armyTierIds(): ArmyTierId[] {
  return ARMY_TIERS.map((t) => t.id);
}

export type WalkPose = {
  phase: number;
  legFront: number;
  legBack: number;
  armFront: number;
  armBack: number;
  bodyBob: number;
  headTilt: number;
  cloakSway: number;
  stride: number;
};

const IDLE_POSE: WalkPose = {
  phase: 0,
  legFront: -2,
  legBack: 2,
  armFront: 1.5,
  armBack: -1.5,
  bodyBob: 0,
  headTilt: 0,
  cloakSway: 0,
  stride: 0,
};

/**
 * Articulated walk cycle. Legs alternate; the front arm swings opposite the
 * front leg (contralateral gait); body/head/cloak add restrained secondary
 * motion. Idle returns a fixed standing pose, never a frozen mid-stride frame.
 */
export function walkPose(phase: number, walking: boolean): WalkPose {
  const p = normalizePhase(phase);
  if (!walking) return { ...IDLE_POSE };
  const wave = Math.sin(TAU * p);
  return {
    phase: p,
    legFront: 30 * wave,
    legBack: -30 * wave,
    armFront: -24 * wave,
    armBack: 24 * wave,
    bodyBob: -0.9 * Math.abs(wave),
    headTilt: 2.2 * wave,
    cloakSway: -5 * Math.sin(TAU * p + 0.45),
    stride: Math.abs(wave),
  };
}

/** Wall-clock walk phase in 0..1, with an optional per-soldier offset. */
export function walkPhase(nowMs: number, offsetCycles = 0, cycleMs = WALK_CYCLE_MS): number {
  const now = Number.isFinite(nowMs) ? nowMs : 0;
  const offset = Number.isFinite(offsetCycles) ? offsetCycles : 0;
  const cycle = Number.isFinite(cycleMs) && cycleMs >= 200 ? cycleMs : WALK_CYCLE_MS;
  return normalizePhase(now / cycle + offset);
}

/** Shortest signed difference between two angles, in (-pi, pi]. */
export function shortestAngleDelta(from: number, to: number): number {
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 0;
  const delta = normalizePhase((to - from) / TAU) * TAU;
  return delta > Math.PI ? delta - TAU : delta;
}

/** Canonical (-pi, pi] angle. */
function normalizeAngle(rad: number): number {
  if (!Number.isFinite(rad)) return 0;
  let a = rad % TAU;
  if (a <= -Math.PI) a += TAU;
  if (a > Math.PI) a -= TAU;
  return a;
}

/**
 * Phase 28 — the one screen-space sizing rule used by every map unit.
 *
 * `unitsPerPx` is the live world-units-per-CSS-pixel of the current viewBox.
 * Multiplying it by the figure's intended pixel size yields a world-space
 * scale that renders at (almost exactly) that many CSS pixels at ANY zoom.
 * A non-finite/zero view scale falls back to 1 so a unit can never disappear
 * or become a world-sized monster during a resize frame.
 */
export function screenSpaceScale(unitsPerPx: number, figurePx: number): number {
  const upp = Number.isFinite(unitsPerPx) && unitsPerPx > 0 ? unitsPerPx : 1;
  const px = Number.isFinite(figurePx) && figurePx > 0 ? figurePx : 1;
  return upp * px;
}

/**
 * Map-relative marker scaling (army/scout marker zoom fix).
 *
 * `screenSpaceScale` alone keeps a marker at a constant CSS size at every
 * zoom. That is correct for battle effects, but for units it means the
 * marker's WORLD footprint grows without bound as the map zooms out: at fit
 * the stationary army occupied 78.6 world units of height over a ~32-unit
 * region, and the scout 88.9. They looked like giant overlays floating
 *
 * A map object instead keeps a bounded world-ish size and is allowed to get
 * smaller on screen when the camera pulls back. This factor is 1 at maximum
 * zoom (so the working-zoom figures stay exactly as before) and falls
 * monotonically with the map as a power law of the zoom: a 38x zoom-out now
 * shrinks the figure ~4.5x, where the old logarithmic rule changed it only
 * ~2.4x. Measured with that old rule the stationary army was 4.9 world units
 * tall at zoom 40 and 78.6 at fit - 16x its own size, i.e. 2.4 regions tall
 * over the whole map. The fit-zoom marker is now ~1.3 regions tall.
 * The factor is shared by every marker layer, its screen offsets and the hit
 * test, so no nested element (figure, ring, label, icon) can scale
 * independently.
 */
export const MARKER_FIT_SCREEN_FACTOR = 0.22;
/** Screen-size response to the map zoom. Below 1 so markers grow slower than
 *  the map (they stay compact tokens), but steep enough that zooming out
 *  visibly shrinks them instead of leaving a screen-sized overlay. */
export const MARKER_ZOOM_EXPONENT = 0.45;

export function markerScreenFactor(zoom: number, fitZoom: number, maxZoom: number): number {
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const max = Number.isFinite(maxZoom) && maxZoom > 0 ? maxZoom : z;
  const fit = Number.isFinite(fitZoom) && fitZoom > 0 ? Math.min(fitZoom, max) : 0;
  // A degenerate viewport (fit == max) has no zoom range to follow: keep the
  // working-zoom size instead of shrinking every marker.
  if (max <= fit * 1.000_001) return 1;
  // At or below fit zoom (the zoom-out limit) the figure keeps its smallest
  // legible size.
  if (z <= fit) return MARKER_FIT_SCREEN_FACTOR;
  const ratio = Math.min(1, Math.max(0, z / max));
  const scaled = Math.pow(ratio, MARKER_ZOOM_EXPONENT);
  return Math.min(1, Math.max(MARKER_FIT_SCREEN_FACTOR, scaled));
}

/**
 * Click/hover radius in CSS pixels for a unit marker. It follows the visual
 * marker down at far zoom but never falls below 16 px, so a marker that is
 * small on screen is still comfortably selectable.
 */
export function markerHitRadiusPx(basePx: number, markerScale: number): number {
  const base = Number.isFinite(basePx) && basePx > 0 ? basePx : 26;
  const scale = Number.isFinite(markerScale) && markerScale > 0 ? markerScale : 1;
  return Math.max(16, base * scale);
}

/** Screen-space figure multipliers for the unit kinds (relative tiers remain
 *  applied on top through ArmyTier.soldierScale). These are the sizes at
 *  maximum zoom; `markerScreenFactor` scales them down with the map. */
export const SCOUT_FIGURE_PX = 1.35;
export const ARMY_FIGURE_PX = 1.14;

/** A deterministic combat beat, derived only from the authoritative event's
 *  client receive time. The page removes the vignette at `durationMs`. */
export type BattleTimeline = {
  phase: "approach" | "clash" | "aftermath" | "done";
  /** 0..1, clamped. */
  t: number;
  /** 0..1 within the clash window (0 outside it). */
  clash: number;
  /** 0..1 approach progress (1 once clash starts). */
  approach: number;
  /** 0..1 aftermath progress (0 before it starts). */
  aftermath: number;
  opacity: number;
  done: boolean;
};

export function battleTimeline(startedAt: number, now: number, durationMs = 2600): BattleTimeline {
  const duration = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 2600;
  const start = Number.isFinite(startedAt) ? startedAt : 0;
  const at = Number.isFinite(now) ? now : start;
  const t = Math.min(1, Math.max(0, (at - start) / duration));
  const approachEnd = 0.28;
  const clashEnd = 0.72;
  const phase: BattleTimeline["phase"] =
    t >= 1 ? "done" : t < approachEnd ? "approach" : t < clashEnd ? "clash" : "aftermath";
  const approach = Math.min(1, t / approachEnd);
  const clash = t < approachEnd || t >= clashEnd ? 0 : (t - approachEnd) / (clashEnd - approachEnd);
  const aftermath = t < clashEnd ? 0 : Math.min(1, (t - clashEnd) / (1 - clashEnd));
  // A short, clean fade during the final fifth of the aftermath.
  const opacity = phase === "done" ? 0 : t > 0.92 ? Math.max(0, (1 - t) / 0.08) : 1;
  return { phase, t, clash, approach, aftermath, opacity, done: phase === "done" };
}

/**
 * Close-quarters combat pose. Unlike `walkPose` the weapon arm makes big,
 * alternating strikes and the shield arm braces; feet stay planted. The pose is
 * presentational only and never changes battle outcomes.
 */
export function fightPose(nowMs: number, offsetCycles = 0, intensity = 1): WalkPose {
  const phase = walkPhase(nowMs, offsetCycles, 360);
  const wave = Math.sin(TAU * phase);
  const brace = Math.cos(TAU * phase);
  const k = Number.isFinite(intensity) ? Math.min(1, Math.max(0, intensity)) : 1;
  // `+ 0` normalizes the IEEE-754 negative zero produced when a term is
  // multiplied by intensity 0, so an exact neutral pose is { 0 } and not { -0 }.
  return {
    phase,
    legFront: 7 * k + 0,
    legBack: -7 * k + 0,
    armFront: (-42 - 34 * (0.5 + 0.5 * wave)) * k + 0,
    armBack: (-10 + 16 * brace) * k + 0,
    bodyBob: -0.7 * k * Math.abs(wave) + 0,
    headTilt: 3 * wave * k + 0,
    cloakSway: -6 * wave * k + 0,
    stride: Math.abs(wave) * k + 0,
  };
}

/** Frame-rate independent exponential angle approach (smooth turns). */
export function approachAngle(
  current: number,
  target: number,
  dtMs: number,
  responsePerSec = 10,
): number {
  if (!Number.isFinite(current) || !Number.isFinite(target)) return Number.isFinite(current) ? current : 0;
  const dt = Number.isFinite(dtMs) ? Math.max(0, dtMs) : 0;
  const rate = Number.isFinite(responsePerSec) && responsePerSec > 0 ? responsePerSec : 10;
  const alpha = 1 - Math.exp((-rate * dt) / 1000);
  const next = current + shortestAngleDelta(current, target) * alpha;
  return normalizeAngle(next);
}
