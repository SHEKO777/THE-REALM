import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import type { RegionScoutView } from "@the-realm/shared";
import {
  movingMarchMarkers,
  scoutMapMarker,
  visibleRouteRuns,
  type MarchRowView,
  type ScoutMapMarker,
  type StationaryArmyMarker,
} from "./regionWorld";
import { FogLayer, MovingArmyLayer, ScoutLayer, StationaryArmyLayer } from "./MapUnitLayers";
import { BattleVignetteLayer, type BattleFx } from "./MapBattleVignette";

/**
 * Phase 27 — dedicated requestAnimationFrame unit overlay.
 *
 * Why a separate SVG instead of the main map SVG:
 *  - the 7,482-region base map stays completely static while units move;
 *  - only this light overlay reconciles at animation cadence;
 *  - it is pointer-transparent, so region selection / pan / zoom still work;
 *  - it reuses the SAME viewBox, so world positions stay aligned on every
 *    pan, zoom and resize;
 *  - the overlay paints its own copy of the fully opaque fog ABOVE its units.
 *    That preserves the Phase 26 guarantee even though the overlay sits above
 *    the main map: a hidden region can never reveal a route, scout or army.
 *
 * Every position is derived from server timestamps/routes (`scoutMapMarker`,
 * `movingMarchMarkers`). The client clock only asks "what time is it"; it never
 * advances movement or discovery.
 */

const FRAME_INTERVAL_MS = 32; // ~30fps: smooth at normal zoom, low overhead
const REDUCED_MOTION_INTERVAL_MS = 500;

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(mq.matches);
    sync();
    mq.addEventListener?.("change", sync);
    return () => mq.removeEventListener?.("change", sync);
  }, []);
  return reduced;
}

/**
 * Re-render this overlay only while something is actually moving. The loop is
 * RAF-driven and fully cancelled on unmount / when the last unit stops. When
 * reduced motion is requested the clock drops to 2 Hz and the figures hold an
 * idle stance while the correct position/status is still shown.
 *
 * The wall clock is stored as a snapshot, not read during arbitrary renders:
 * a render that has not ticked must see the same `now`, so pan/zoom/selection
 * cannot accidentally advance units. A layout effect refreshes the snapshot
 * before paint when the clock starts after an idle period, so a newly visible
 * march is never drawn once at its stale origin.
 */
function useMotionClock(active: boolean, reducedMotion: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useLayoutEffect(() => {
    // Before paint, refresh the snapshot so a march that becomes visible
    // after an idle period is never drawn once at a stale position. This is a
    // one-shot clock synchronization, not derived state: there is no render
    // value that can replace the wall clock.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (active) setNow(Date.now());
  }, [active, reducedMotion]);
  useEffect(() => {
    if (!active) return;
    if (reducedMotion) {
      const id = window.setInterval(() => setNow(Date.now()), REDUCED_MOTION_INTERVAL_MS);
      return () => window.clearInterval(id);
    }
    let raf = 0;
    let last = 0;
    const tick = (t: number) => {
      if (t - last >= FRAME_INTERVAL_MS) {
        last = t;
        setNow(Date.now());
      }
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [active, reducedMotion]);
  return now;
}

export const MapUnitMotionOverlay = memo(function MapUnitMotionOverlay({
  enabled,
  viewBox,
  unitsPerPx,
  markerScale = 1,
  showScout,
  showArmies,
  scout,
  marchRows,
  stationaryArmies = [],
  selectedUnitId = null,
  battles = [],
  anchors,
  isVisible,
  colors,
  fogD,
  fogCount,
}: {
  enabled: boolean;
  viewBox: string;
  unitsPerPx: number;
  /** Phase 30: shared bounded map-relative marker factor (1 at max zoom). */
  markerScale?: number;
  showScout: boolean;
  showArmies: boolean;
  scout: RegionScoutView | null;
  marchRows: MarchRowView[];
  /** Phase 28: standing garrisons, already fog-filtered by the page. */
  stationaryArmies?: StationaryArmyMarker[];
  selectedUnitId?: string | null;
  /** Phase 28: authoritative `battle:resolved` vignettes (short-lived). */
  battles?: BattleFx[];
  anchors: ReadonlyMap<string, { x: number; y: number }>;
  isVisible: (regionKey: string) => boolean;
  colors: ReadonlyMap<string, string>;
  fogD: string;
  fogCount: number;
}) {
  const reducedMotion = usePrefersReducedMotion();
  const anchorOf = useCallback(
    (regionKey: string) => anchors.get(regionKey) ?? null,
    [anchors],
  );

  const scoutActive = !!(
    showScout &&
    scout?.mission &&
    (scout.mission.status === "MOVING" ||
      scout.mission.status === "DISCOVERING" ||
      scout.mission.status === "RETURNING")
  );
  const armiesActive = !!(showArmies && marchRows.length > 0);
  const battleActive = !!(showArmies && battles.length > 0);
  const active = !!(enabled && (scoutActive || armiesActive || battleActive));
  // Snapshot clock: the RAF/interval loop above advances it, so every render
  // stays idempotent for a given frame. Positions still come only from server
  // depart/arrive timestamps; battle beats start from the event receive time.
  const now = useMotionClock(active, reducedMotion);

  const scoutMarker = useMemo<ScoutMapMarker | null>(
    () => (enabled && showScout ? scoutMapMarker(scout, anchors, now, isVisible) : null),
    [enabled, showScout, scout, anchors, now, isVisible],
  );
  const marchMarkers = useMemo(
    () =>
      enabled && showArmies
        ? movingMarchMarkers(marchRows, anchors, now, isVisible, unitsPerPx, markerScale)
        : [],
    [enabled, showArmies, marchRows, anchors, now, isVisible, unitsPerPx, markerScale],
  );
  const scoutRouteRuns = useMemo(() => {
    if (!enabled || !showScout) return [];
    const mission = scout?.mission;
    if (!mission || (mission.status !== "MOVING" && mission.status !== "RETURNING")) return [];
    return visibleRouteRuns(mission.route, isVisible, anchorOf);
  }, [enabled, showScout, scout, isVisible, anchorOf]);

  const visibleStationary = showArmies ? stationaryArmies : [];
  const visibleBattles = showArmies ? battles : [];
  const hasContent =
    !!scoutMarker?.visible ||
    marchMarkers.length > 0 ||
    scoutRouteRuns.length > 0 ||
    visibleStationary.length > 0 ||
    visibleBattles.length > 0;
  if (!enabled || !hasContent) return null;

  return (
    <svg
      viewBox={viewBox}
      preserveAspectRatio="xMidYMid slice"
      className="absolute inset-0 block h-full w-full"
      pointerEvents="none"
      aria-hidden="true"
      data-testid="unit-motion-overlay"
      data-moving-armies={marchMarkers.length}
      data-marching-armies={marchMarkers.filter((m) => m.marching).length}
      data-stationary-armies={visibleStationary.length}
      data-battles={visibleBattles.length}
      data-scout-visible={scoutMarker?.visible ? "1" : "0"}
      data-reduced-motion={reducedMotion ? "1" : "0"}
    >
      {showScout && (
        <ScoutLayer
          marker={scoutMarker}
          routeRuns={scoutRouteRuns}
          unitsPerPx={unitsPerPx}
          markerScale={markerScale}
          now={now}
          reducedMotion={reducedMotion}
          selected={selectedUnitId === "scout"}
        />
      )}
      {showArmies && (
        <MovingArmyLayer
          markers={marchMarkers}
          colors={colors}
          unitsPerPx={unitsPerPx}
          markerScale={markerScale}
          now={now}
          reducedMotion={reducedMotion}
          selectedId={selectedUnitId}
        />
      )}
      {showArmies && (
        <BattleVignetteLayer
          battles={visibleBattles}
          colors={colors}
          unitsPerPx={unitsPerPx}
          now={now}
          reducedMotion={reducedMotion}
        />
      )}
      {/* Last among the cross-region layers: opaque fog above every moving
          unit and battle. A marching host can interpolate through hidden
          territory, so it must stay beneath this copy. */}
      <FogLayer d={fogD} count={fogCount} testId="fog-layer-motion" />
      {/* Phase 28.1b: a stationary host is filtered by ITS OWN region before it
          reaches this overlay (`stationaryArmyMarkers(..., isVisible, ...)`), so
          it is visible information even when its fixed 32 CSS-px screen offset
          leaves the tiny capital footprint at fit zoom and lands over a fogged
          neighbour. Painting it after the fog copy keeps the owner's garrison
          visible there; it cannot reveal terrain or a unit from a hidden region
          because those rows never reach `visibleStationary`. */}
      {showArmies && (
        <StationaryArmyLayer
          markers={visibleStationary}
          colors={colors}
          unitsPerPx={unitsPerPx}
          markerScale={markerScale}
          selectedId={selectedUnitId}
        />
      )}
    </svg>
  );
});
