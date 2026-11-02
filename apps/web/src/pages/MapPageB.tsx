import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Plus, Minus, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { GameShell } from "@/components/layout/GameShell";
import { ErrorState } from "@/components/ui/States";
import { useSocketEvents, type BattleEvent } from "@/features/realtime/socket";
import {
  getWorldB,
  portalRing,
  SCALE,
  SEA_COLOR,
  COAST_INK,
  VOID_IMG,
  WORLD_W,
  WORLD_H,
  WORLD_MIN_Y,
  WORLD_MAX_Y,
  WORLD_SPAN_H,
  type RegionPath,
} from "./map/worldB";
import {
  buildRegionStates,
  crownAssignments,
  crownSwatches,
  discoveredRegionSet,
  drawableMarches,
  fillForRegion,
  fogRegionKeys,
  gridWorldBanner,
  movingMarchMarkers,
  mySpawnOf,
  nearestUnitHit,
  overpaint,
  regionsWithBuildings,
  rulerSwatches,
  scoutMapMarker,
  spawnOutlineKeys,
  stationaryArmyMarkers,
  viewportFogPath,
  visibleRouteRuns,
  withLayerFlag,
  DEFAULT_LAYERS,
  MY_CROWN_COLOR,
  type LayerFlags,
  type LayerKey,
  type MarchRowView,
  type RegionStateMap,
  type UnitHitTarget,
} from "./map/regionWorld";
import { markerHitRadiusPx, markerScreenFactor } from "./map/unitArt";
import { BuildingLayer, CrownLayer, capitalCrowns } from "./map/mapIcons";
import { FogLayer } from "./map/MapUnitLayers";
import { MapMarchLayer } from "./map/MapMarchLayer";
import { MapUnitMotionOverlay } from "./map/MapUnitMotionOverlay";
import { FrontierPanel } from "./map/FrontierPanel";
import { MapLayerPanel } from "./map/MapLayerPanel";
import { geometryFromPath, type RegionGeometry } from "./map/regionGeometry";
import { RegionInfoPanel } from "./map/RegionInfoPanel";
import { UnitPanel, type SelectedUnit, type UnitActions } from "./map/UnitPanel";
import type { BattleFx } from "./map/MapBattleVignette";
import type { ApiError } from "./map/regionWorldApi";
import {
  useArmyDetail,
  useCancelMarch,
  useCancelScout,
  useConstructBuilding,
  useLaunchMarch,
  useLaunchScout,
  useRecallScoutIdle,
  useRegionAttacks,
  useRegionMap,
  useRegionScout,
  useRegionWorldRefresh,
  useReturnArmy,
  useSelectedRegion,
  useSpawns,
  useUpgradeBuilding,
  useWorldMeta,
} from "./map/useRegionWorld";

/**
 * Version B — the reference-traced world map (Phase 8; refined in Phase 9,
 * region count restored to 4,000 in Phase 10; expanded in Phase 12).
 *
 * Geometry comes from `map/worldB.ts` (getWorldB, memoized per session):
 * Phase 10: 4,000 Voronoi regions clipped exactly to the auto-traced land —
 * the SAME world, coastline and Void as before, simply divided into more
 * cells (1,500 in Phase 9). Phase 12: the three short radial directions
 * (north+NE, south bay, west notch) were extended toward the reference
 * radius with new authored coast (region-4000+, ids continuing), the
 * southern islet + rocks now sit in a lagoon (stroke ring on `holes`), and
 * the playable Y bounds became WORLD_MIN_Y..WORLD_MAX_Y. The Void and four
 * inland lakes are keyed out as holes. The interaction model is the proven
 * Phase 7 one from MapPage
 * (Version A): live-fit viewBox, per-axis pan clamp, zoom between fit and
 * ZOOM_MAX, drag-threshold selection, Void inert, sea clears, minimap
 * navigation. World space is the rectangular 0..WORLD_W x 0..WORLD_H rect.
 *
 * Phase 9 visuals: sea-coloured backdrop with two slowly drifting wave
 * layers (transform-only CSS animation, prefers-reduced-motion aware), the
 * unwanted white/pink dots removed at the data source, and the Void
 * redesigned as a black hole (near-black core, indigo rim, dim rotating
 * accretion ring, counter-rotating warp streaks) clipped to the traced Void
 * hole so it can never cover or intercept presses on land.
 */

type Pt = { x: number; y: number };

const CX = WORLD_W / 2; // 1939
const CY = (WORLD_MIN_Y + WORLD_MAX_Y) / 2; // 1145 (map center, Phase 12 bounds)
const WORLD_MIN_X = 0;
const WORLD_MAX_X = WORLD_W;
/** Phase 12: Y bounds come from worldB (extended for the new outer coast):
 *  WORLD_MIN_Y = -580, WORLD_MAX_Y = 2870. X is unchanged. */

/** Zoom base: visible height in world units = K / zoom (ratios are what
 *  matter; at ZOOM_MAX a typical ~52-unit region fills about half of the
 *  view height). */
const K = WORLD_W;
const ZOOM_MAX = 40;
const ZOOM_STEP = 1.5;
/** Fog cell mosaic is only painted once regions are large on screen. Below
 *  this zoom/fit ratio the opaque land silhouette is used instead; measured
 *  at 1200x760 the culled mosaic is display-rate at 5.39x and still ~50 ms
 *  p95 at 3.59x, while the silhouette is display-rate at every far zoom. */
const FOG_DETAIL_MIN_ZOOM_RATIO = 4.5;
/** World margin kept around the map on fit (world units). */
const FIT_MARGIN = 110;
const DRAG_THRESHOLD_PX = 6;

// --- Void black-hole decoration (Phase 9) ---------------------------------
// The Void is drawn INSIDE the traced Void hole (world.holes[0]) and clipped
// to it, so it can never cover or intercept presses on land outside the real
// boundary. Radial zones in world units (img radii x SCALE): masonry rim
// from the traced edge inward to 256 (img 128), dark stone band 216..256
// (img 108..128), near-black core 0..216 (img 108) with a dim indigo rim,
// a slow accretion ring and counter-rotating warp streaks.
const VOID_CX = VOID_IMG.cx * SCALE; // 1928
const VOID_CY = VOID_IMG.cy * SCALE; // 1146
const VOID_CORE_R = VOID_IMG.r[1] * SCALE; // 216
const VOID_MASONRY_INNER_R = VOID_IMG.r[2] * SCALE; // 256
/** Accretion-ring radii (world units), well inside the core zone. */
const ACCRETION_R1 = 150;
const ACCRETION_R2 = 186;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Clamp the pan center per axis so the visible rectangle can reach every
 * world coordinate while the world can never be lost off-screen:
 *
 *   window smaller than the world -> each axis edge can reach 0/WORLD_*
 *   exactly (all four edges reachable);
 *   window larger than the world (fit) -> the world stays fully inside it.
 */
function clampPan(p: Pt, visW: number, visH: number): Pt {
  const loX = Math.min(WORLD_MIN_X + visW / 2, WORLD_MAX_X - visW / 2);
  const hiX = Math.max(WORLD_MIN_X + visW / 2, WORLD_MAX_X - visW / 2);
  const loY = Math.min(WORLD_MIN_Y + visH / 2, WORLD_MAX_Y - visH / 2);
  const hiY = Math.max(WORLD_MIN_Y + visH / 2, WORLD_MAX_Y - visH / 2);
  return { x: clamp(p.x, loX, hiX), y: clamp(p.y, loY, hiY) };
}

const ringPath = (ring: number[]): string => {
  let d = "";
  for (let i = 0; i < ring.length; i += 2) d += (i ? "L" : "M") + ring[i] + " " + ring[i + 1];
  return d + "Z";
};

const linePath = (pts: number[]): string => {
  let d = "";
  for (let i = 0; i < pts.length; i += 2) d += (i ? "L" : "M") + pts[i] + " " + pts[i + 1];
  return d;
};

/** Radial mortar joints of the two masonry bands, as two single paths.
 *  The light joints run out to r=340 (img 170) so they always reach the
 *  traced hole edge (which wobbles 300..346) — clipped there exactly. */
function voidJoints(): { dark: string; light: string } {
  let dark = "";
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2 + 0.06;
    const c = Math.cos(a);
    const s = Math.sin(a);
    dark += `M${VOID_CX + c * (110 * SCALE)} ${VOID_CY + s * (110 * SCALE)}L${VOID_CX + c * (126 * SCALE)} ${VOID_CY + s * (126 * SCALE)}`;
  }
  let light = "";
  for (let i = 0; i < 64; i++) {
    const a = (i / 64) * Math.PI * 2 + 0.03;
    const c = Math.cos(a);
    const s = Math.sin(a);
    light += `M${VOID_CX + c * (131 * SCALE)} ${VOID_CY + s * (131 * SCALE)}L${VOID_CX + c * (170 * SCALE)} ${VOID_CY + s * (170 * SCALE)}`;
  }
  return { dark, light };
}

/** Counter-rotating warp streaks: 8 faint spiral arcs as ONE path (cheap,
 *  static geometry; only the parent group's transform animates). */
function voidSpiralPath(): string {
  let d = "";
  for (let k = 0; k < 8; k++) {
    const a0 = (k / 8) * Math.PI * 2;
    const steps = 24;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const a = a0 + t * 2.2; // ~126 degrees inward sweep
      const r = 55 + t * 150; // r 55 -> 205
      const x = VOID_CX + r * Math.cos(a);
      const y = VOID_CY + r * Math.sin(a);
      d += `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
    }
  }
  return d;
}

/**
 * The static region paths of the main map. Memoized so pan/zoom never
 * re-render them (the viewBox alone changes). Each path can carry several
 * cycles (outer ring + holes), hence evenodd. The selection highlight is a
 * separate path rendered ABOVE the decoration layer, so no opaque decoration
 * can hide it — see the map SVG below.
 */
const RegionLayer = memo(function RegionLayer({
  regions,
  hiddenSig,
}: {
  regions: RegionPath[];
  /** "|"-joined ids currently under fog. A string (not a Set) keeps the
   *  memo comparison stable across the 20 s map poll: the whole 7,482-path
   *  layer re-renders only when the discovered set actually changes. */
  hiddenSig: string;
}) {
  const hiddenIds = hiddenSig ? new Set(hiddenSig.split("|")) : null;
  return (
    <>
      {regions.map((r) => {
        const hidden = hiddenIds?.has(r.id) ?? false;
        return (
          <path
            key={r.id}
            id={r.id}
            d={r.d}
            fillRule="evenodd"
            fill={fillForRegion(r, hiddenIds)}
            // Hidden paths publish no paint (see fillForRegion). The opaque
            // fog covers them; `pointer-events: all` keeps the exact polygon
            // as the press target, so the frontier panel still opens.
            stroke={hidden ? "none" : "var(--color-ink-950)"}
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
            pointerEvents={hidden ? "all" : undefined}
          />
        );
      })}
    </>
  );
});

/** Minimap: the real irregular coastline silhouette + Void + exact viewport
    indicator, with click/drag navigation. Isolated from the main map. */

// --- Map Phase 13C overlays (server-authoritative data, sparse) --------------
// Each layer renders ONLY the regions/rows the server reported, so the 7,482
// base region paths below stay untouched (memoized since Phase 8) and these
// layers re-render cheaply on every refetch. All are pointer-transparent: the
// base region under them keeps handling selection by its real region id.

/** Owned region overpaint (capital crowns are drawn by CrownLayer, gated by
 *  the same `capitals` toggle). */
const OwnershipLayer = memo(function OwnershipLayer({
  fills,
}: {
  fills: { id: string; d: string; fill: string }[];
}) {
  return (
    <g pointerEvents="none" data-testid="ownership-layer">
      {fills.map((f) => (
        <path key={`own-${f.id}`} d={f.d} fillRule="evenodd" fill={f.fill} stroke="none" />
      ))}
    </g>
  );
});

/** The ten approved starting areas, drawn from the server's OWN region ids
 *  (SpawnView.regionKeys) — outlines exactly follow real region boundaries. */
const SpawnLayer = memo(function SpawnLayer({
  areas,
}: {
  areas: { index: number; d: string; reservedBy: string | null }[];
}) {
  return (
    <g pointerEvents="none" data-testid="spawn-layer">
      {areas.map((a) => (
        <path
          key={`spawn-${a.index}`}
          d={a.d}
          fill="none"
          stroke={a.reservedBy ? "var(--color-gold-400)" : "#4f8ea3"}
          strokeOpacity={a.reservedBy ? 0.8 : 0.5}
          strokeWidth={a.reservedBy ? 2 : 1.2}
          strokeDasharray="7 5"
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </g>
  );
});

/** March routes live in MapMarchLayer (Phase 28.1) so their screen-space
 *  endpoint sizes can be rendered and tested directly. Routes still come ONLY
 *  from server-supplied paths; a null route draws no line between endpoints,
 *  and Phase 25 clips geometry to segments whose BOTH endpoints are discovered. */

/** Armies standing on regions are drawn by the Phase 28 RAF overlay
 *  (`StationaryArmyLayer`), which keeps them the same screen size at every
 *  zoom. The old static world-scaled dot (the green circle above a crown) was
 *  removed with this layer. */

function Minimap({
  landPath,
  pan,
  viewW,
  viewH,
  onNavigate,
}: {
  landPath: string;
  pan: Pt;
  viewW: number;
  viewH: number;
  onNavigate: (p: Pt) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const draggingRef = useRef(false);

  // Map client coords -> world coords through the SVG screen matrix, so the
  // navigation point stays exact under any letterboxing (aspect mismatch).
  const navigate = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return;
    const ctm = svg.getScreenCTM();
    if (!ctm) return;
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const loc = pt.matrixTransform(ctm.inverse());
    onNavigate({ x: loc.x, y: loc.y });
  };

  return (
    <div className="absolute bottom-3 left-3 z-20 h-32 w-52 rounded-lg border border-ink-600 bg-ink-950 p-1 select-none touch-none">
      <svg
        ref={svgRef}
        viewBox={`0 ${WORLD_MIN_Y} ${WORLD_W} ${WORLD_SPAN_H}`}
        preserveAspectRatio="xMidYMid meet"
        className="h-full w-full cursor-pointer"
        aria-label="Minimap"
        onPointerDown={(e: ReactPointerEvent<SVGSVGElement>) => {
          if (e.button !== 0) return;
          e.stopPropagation();
          draggingRef.current = true;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            /* synthetic pointer events have no active pointer to capture */
          }
          navigate(e.clientX, e.clientY);
        }}
        onPointerMove={(e: ReactPointerEvent<SVGSVGElement>) => {
          if (!draggingRef.current) return;
          e.stopPropagation();
          navigate(e.clientX, e.clientY);
        }}
        onPointerUp={(e: ReactPointerEvent<SVGSVGElement>) => {
          draggingRef.current = false;
          e.stopPropagation();
        }}
        onPointerCancel={() => {
          draggingRef.current = false;
        }}
        onLostPointerCapture={() => {
          draggingRef.current = false;
        }}
      >
        {/* Real silhouette: mainland + islands, Void + lakes punched out. */}
        <path
          d={landPath}
          fillRule="evenodd"
          fill="var(--color-parchment-700)"
          stroke="var(--color-ink-950)"
          strokeWidth={1.2}
          vectorEffect="non-scaling-stroke"
          pointerEvents="none"
        />
        <path
          d={ringPath(portalRing(VOID_CX, VOID_CY, VOID_IMG.r[4] * SCALE, 90))}
          fill="var(--color-ink-950)"
          stroke="var(--color-ink-950)"
          strokeWidth={1.2}
          vectorEffect="non-scaling-stroke"
          pointerEvents="none"
        />
        {/* Viewport indicator: the exact visible rectangle of the main map. */}
        <rect
          x={pan.x - viewW / 2}
          y={pan.y - viewH / 2}
          width={viewW}
          height={viewH}
          fill="var(--color-gold-400)"
          fillOpacity={0.08}
          stroke="var(--color-gold-400)"
          strokeWidth={1.2}
          vectorEffect="non-scaling-stroke"
          pointerEvents="none"
        />
      </svg>
    </div>
  );
}

export function MapPageB() {
  // Generated once per mount (memoized at module level) — stable across
  // renders, selections, zoom and pan.
  const world = useMemo(() => getWorldB(), []);
  const [selected, setSelected] = useState<string | null>(null);
  /** Phase 28: the ruler's own field unit selected by a map click or by the
   *  region panel's "Inspect" links. Only server-backed units become this. */
  const [selectedUnit, setSelectedUnit] = useState<SelectedUnit | null>(null);
  /** Phase 28: short-lived combat vignettes driven by `battle:resolved`. */
  const [battles, setBattles] = useState<BattleFx[]>([]);
  const battleTimers = useRef(new Map<string, number>());
  // null = "use the fit scale"; any number = the user's chosen zoom.
  const [userZoom, setUserZoom] = useState<number | null>(null);
  const [pan, setPan] = useState<Pt>({ x: CX, y: CY });
  const [size, setSize] = useState({ w: 0, h: 0 });
  const containerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    x: number;
    y: number;
    pan: Pt;
    moved: boolean;
    target: EventTarget | null;
  } | null>(null);

  const selectedRegion = useMemo(
    () => (selected ? world.regions.find((r) => r.id === selected) ?? null : null),
    [world, selected],
  );

  // --- Map Phase 13C: server-authoritative region-world data ----------------
  // The map's geometry is local (unchanged since Phase 8/12); EVERY gameplay
  // fact drawn on top of it — ownership, capitals, spawns, armies, marches —
  // comes from the region-world endpoints below. A grid-world ruler gets the
  // data hooks disabled and an explicit banner (never a silent grid fallback).
  const metaQ = useWorldMeta();
  const isRegionWorld = metaQ.data?.kind === "region";
  const spawnsQ = useSpawns(!!isRegionWorld);
  const mapQ = useRegionMap(!!isRegionWorld);
  const attacksQ = useRegionAttacks(!!isRegionWorld);
  const scoutQ = useRegionScout(!!isRegionWorld);
  /** Server-confirmed discovery set: the single authority for fog + units. */
  const discoveredKeys = useMemo(() => discoveredRegionSet(mapQ.data), [mapQ.data]);
  const isVisible = useCallback((regionKey: string) => discoveredKeys.has(regionKey), [discoveredKeys]);
  const selectedIsDiscovered = !!selected && discoveredKeys.has(selected);
  const sel = useSelectedRegion(selected, !!isRegionWorld && selectedIsDiscovered);
  const constructMut = useConstructBuilding(selected);
  const upgradeMut = useUpgradeBuilding(selected);
  const launchMut = useLaunchMarch();
  const launchScoutMut = useLaunchScout();
  const cancelScoutMut = useCancelScout();
  const recallScoutMut = useRecallScoutIdle();
  const returnArmyMut = useReturnArmy();
  const cancelMarchMut = useCancelMarch();
  const refreshWorld = useRegionWorldRefresh();
  const armyDetailQ = useArmyDetail(
    !!isRegionWorld && selectedUnit?.kind === "army" && selectedUnit.mode === "stationary",
  );

  // Phase 28: combat vignettes are presentation only. They are keyed to the
  // authoritative event, capped at three, deduplicated by attack id and removed
  // on a hard timer, so a poll or a re-render can never duplicate a battle.
  useEffect(
    () => () => {
      for (const timer of battleTimers.current.values()) window.clearTimeout(timer);
      battleTimers.current.clear();
    },
    [],
  );

  // Phase 27: moving-unit interpolation lives in the dedicated RAF overlay
  // (MapUnitMotionOverlay). The main map no longer runs a one-second tick and
  // its static geometry is never re-rendered by unit animation.

  // A scout mission finishing (or being recalled) reveals / changes land:
  // refetch the authorized map instead of trusting the mission payload.
  const hadScoutMission = useRef(false);
  useEffect(() => {
    const active = !!scoutQ.data?.mission;
    if (hadScoutMission.current && !active) refreshWorld();
    hadScoutMission.current = active;
  }, [scoutQ.data?.mission, refreshWorld]);

  // --- Map layers (this task): INDEPENDENT presentation toggles ------------
  // Each flag only decides whether one already-computed drawing is rendered.
  // Toggling never changes ownership, spawns, selection or any server state.
  const [layers, setLayers] = useState<LayerFlags>(DEFAULT_LAYERS);
  const [layersOpen, setLayersOpen] = useState(true);
  const toggleLayer = useCallback(
    (key: LayerKey) => setLayers((flags) => withLayerFlag(flags, key, !flags[key])),
    [],
  );

  /** Region id -> local geometry (interior anchors for markers, paths for overlays). */
  const regionById = useMemo(() => {
    const m = new Map<string, RegionPath>();
    for (const r of world.regions) m.set(r.id, r);
    return m;
  }, [world]);
  const anchorOf = useCallback(
    (regionKey: string) => {
      const r = regionById.get(regionKey);
      return r ? { x: r.cx, y: r.cy } : null;
    },
    [regionById],
  );

  /** Server region rows -> per-region render state (mine / rival / capital). */
  const states = useMemo<RegionStateMap>(() => (mapQ.data ? buildRegionStates(mapQ.data) : new Map()), [mapQ.data]);
  /** Ownership overpaint — only regions the SERVER listed, split by the
   *  independent mine/others layer flags. */
  const ownership = useMemo(() => {
    const fills: { id: string; d: string; fill: string }[] = [];
    for (const [key, st] of states) {
      const region = regionById.get(key);
      if (!region) continue; // server id outside this geometry: skip, never invent a shape
      const visible = st.isMine ? layers.mine : layers.others;
      if (visible) fills.push({ id: key, d: region.d, fill: overpaint(region.color, st.tint, st.isMine ? 0.7 : 0.5) });
    }
    return { fills };
  }, [states, regionById, layers.mine, layers.others]);

  /** Region id -> interior anchor, straight from the approved local geometry
   *  (each point is verified inside its rendered polygon — see regionGeometry). */
  const anchors = useMemo(() => {
    const m = new Map<string, Pt>();
    for (const r of world.regions) m.set(r.id, { x: r.cx, y: r.cy });
    return m;
  }, [world]);

  const onBattle = useCallback(
    (p: BattleEvent) => {
      // Ownership/garrisons/marches changed: refetch the authoritative map
      // instead of trusting the payload.
      refreshWorld();
      if (p.kind === "MOVE") return;
      if (typeof p.attackerWins !== "boolean" || !p.toRegion || !p.attackId) return;
      // Only enriched region-world events carry authoritative strengths; grid
      // events keep their old shape and get no map vignette.
      if (typeof p.attackerTroops !== "number" || typeof p.defenderTroops !== "number") return;
      // A hidden battle must never be staged, even under the opaque fog.
      if (!isVisible(p.toRegion)) return;
      const anchor = anchorOf(p.toRegion);
      if (!anchor) return;
      if (battleTimers.current.has(p.attackId)) return;
      const fx: BattleFx = {
        attackId: p.attackId,
        x: anchor.x,
        y: anchor.y,
        startedAt: Date.now(),
        attackerWins: p.attackerWins,
        conquered: !!p.conquered,
        attackerTroops: Math.max(0, p.attackerTroops),
        defenderTroops: Math.max(0, p.defenderTroops),
        attackerPlayerId: p.attackerPlayerId ?? null,
        defenderPlayerId: p.defenderPlayerId ?? null,
        fromRegion: p.fromRegion ?? null,
        toRegion: p.toRegion,
      };
      setBattles((prev) => [...prev.filter((b) => b.attackId !== fx.attackId), fx].slice(-3));
      const timer = window.setTimeout(() => {
        setBattles((prev) => prev.filter((b) => b.attackId !== fx.attackId));
        battleTimers.current.delete(fx.attackId);
      }, 2800);
      battleTimers.current.set(fx.attackId, timer);
    },
    [refreshWorld, isVisible, anchorOf],
  );
  useSocketEvents({ onBattle, onReconnect: () => refreshWorld() });

  /** Constructed buildings EXACTLY as the server's regionmap listed them.
   *  Empty regions never appear here, so they can never draw an icon. */
  const buildingClusters = useMemo(() => regionsWithBuildings(mapQ.data), [mapQ.data]);

  /** Exact rendered polygon (rings + interior anchor) for regions that own at
   *  least one building. Only those regions need polygon containment checks. */
  const buildingGeometries = useMemo(() => {
    const m = new Map<string, RegionGeometry>();
    for (const cluster of buildingClusters) {
      const region = regionById.get(cluster.regionKey);
      if (region) m.set(cluster.regionKey, geometryFromPath(region.d));
    }
    return m;
  }, [buildingClusters, regionById]);

  /** Crown colours for the kingdoms active on this map — deterministic from
   *  the stable player ids, distinct among the active set, stable on refresh. */
  const crownAssignmentsByOwner = useMemo(() => {
    const ownerIds = [...states.values()].map((s) => s.ownerId).filter((id): id is string => !!id);
    return crownAssignments(ownerIds);
  }, [states]);

  /** Crown marks on the server's capital regions (real region ids, real
   *  interior anchors). Gated by the existing independent `capitals` toggle. */
  const crowns = useMemo(
    () => (layers.capitals ? capitalCrowns(mapQ.data, anchors, crownAssignmentsByOwner) : []),
    [mapQ.data, anchors, crownAssignmentsByOwner, layers.capitals],
  );

  /** Legend rows for the crown colours actually assigned in this view. */
  const crownLegend = useMemo(
    () => crownSwatches(crownAssignmentsByOwner, mapQ.data ?? null),
    [crownAssignmentsByOwner, mapQ.data],
  );

  /** Rulers owning regions on this map with their exact render tints — the
   *  legend names who is who from server data, never invented colours. */
  const rulers = useMemo(() => rulerSwatches(states, mapQ.data ?? null), [states, mapQ.data]);

  /** The ten approved starting areas — outlines follow the server's OWN
   *  region ids (SpawnView.regionKeys), filtered to this geometry AND to land
   *  this ruler has discovered. A hidden spawn region is never outlined. */
  const knownIds = useMemo(() => new Set(regionById.keys()), [regionById]);
  const spawnAreas = useMemo(
    () =>
      spawnOutlineKeys(spawnsQ.data?.spawns ?? [], knownIds)
        .map(({ spawn, keys }) => ({
          index: spawn.index,
          reservedBy: spawn.reservedBy?.displayName ?? null,
          keys: keys.filter(isVisible),
        }))
        .filter((a) => a.keys.length > 0)
        .map((a) => ({
          index: a.index,
          reservedBy: a.reservedBy,
          d: a.keys.map((k) => regionById.get(k)?.d ?? "").join(""),
        }))
        .filter((a) => a.d.length > 0),
    [spawnsQ.data, knownIds, regionById, isVisible],
  );
  const mySpawn = useMemo(
    () => mySpawnOf(spawnsQ.data?.spawns ?? [], mapQ.data?.myPlayerId ?? null),
    [spawnsQ.data, mapQ.data],
  );

  /** Active marches (MARCHING with both real endpoints), projected to the
   *  UI-safe view once. Every drawing below reuses this exact list. */
  const drawableMarchRows = useMemo(() => drawableMarches(attacksQ.data ?? []), [attacksQ.data]);

  /** March routes — clipped to segments whose BOTH endpoints are discovered.
   *  A route that dips into fog simply has no line there. */
  const marchOverlays = useMemo(
    () =>
      drawableMarchRows.flatMap((m: MarchRowView) => {
        const from = m.fromRegion && isVisible(m.fromRegion) ? anchorOf(m.fromRegion) : null;
        const to = m.toRegion && isVisible(m.toRegion) ? anchorOf(m.toRegion) : null;
        const routes = visibleRouteRuns(m.route, isVisible, anchorOf);
        if (!from && !to && routes.length === 0) return [];
        return [{ id: m.id, outgoing: m.outgoing, routes, from, to }];
      }),
    [drawableMarchRows, anchorOf, isVisible],
  );

  /** Owner colours for rival units (same deterministic crowns as the map). */
  const unitColors = useMemo(() => {
    const m = new Map<string, string>();
    for (const [id, a] of crownAssignmentsByOwner) {
      m.set(id, id === mapQ.data?.myPlayerId ? MY_CROWN_COLOR : a.color);
    }
    return m;
  }, [crownAssignmentsByOwner, mapQ.data]);

  /** Fog: every known region the server did NOT confirm as discovered. */
  const fogKeys = useMemo(() => fogRegionKeys(mapQ.data, knownIds), [mapQ.data, knownIds]);
  /** Stable signature of the fogged ids: equal across polls, changes only on a
   *  real reveal, so the memoized base geometry does not re-render every 20 s. */
  const fogSig = useMemo(() => fogKeys.join("|"), [fogKeys]);

  // Static derived geometry — computed once. Phase 12: `coastRing` is the
  // mainRing with the expansion sectors replaced by the authored outer
  // coast (the lagoon rides in `holes` like the lakes).
  const coastPath = useMemo(
    () =>
      [world.coastRing, ...world.islands, ...world.holes].map(ringPath).join(""),
    [world],
  );
  const landPath = useMemo(
    () => [world.coastRing, ...world.islands, ...world.holes].map(ringPath).join(""),
    [world],
  );
  /** Far-zoom fog: the land silhouette with every discovered region cut out.
   *  Same 21 KB silhouette the minimap uses (vs the 1.7 MB cell mosaic), so a
   *  zoomed-out pan/zoom repaint no longer re-rasterises 7,476 subpaths.
   *  Discovered cutouts restore the real terrain there; `FogLayer` paints
   *  this with fillRule="evenodd". */
  const fogSilhouettePath = useMemo(() => {
    if (fogKeys.length === 0) return "";
    let d = landPath;
    for (const key of discoveredKeys) {
      const r = regionById.get(key);
      if (r) d += r.d;
    }
    return d;
  }, [fogKeys, discoveredKeys, regionById, landPath]);
  const joints = useMemo(() => voidJoints(), []);
  const voidHolePath = useMemo(() => ringPath(world.holes[0]), [world]);
  const voidMasonryInner = useMemo(
    () => ringPath(portalRing(VOID_CX, VOID_CY, VOID_MASONRY_INNER_R, 240)),
    [],
  );
  const voidCoreDisc = useMemo(
    () => ringPath(portalRing(VOID_CX, VOID_CY, VOID_CORE_R, 240)),
    [],
  );
  const voidSpiral = useMemo(() => voidSpiralPath(), []);
  const accretion1 = useMemo(
    () => ringPath(portalRing(VOID_CX, VOID_CY, ACCRETION_R1, 180)),
    [],
  );
  const accretion2 = useMemo(
    () => ringPath(portalRing(VOID_CX, VOID_CY, ACCRETION_R2, 200)),
    [],
  );

  // Track the real container size so the viewBox aspect always matches it
  // (the svg fills the container exactly; no letterboxing at any size). A
  // layout effect runs before the first paint, so the fit view is already
  // correct on the very first frame; ResizeObserver + window resize cover
  // every later change (including the fit recalculation after resizing).
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      setSize({ w: r.width, h: r.height });
    };
    update();
    window.addEventListener("resize", update);
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      window.removeEventListener("resize", update);
      ro.disconnect();
    };
  }, []);

  // Phase 9 (Phase 4/6): pause the ambient sea/Void animations whenever the
  // map is not on screen (off-screen container or hidden tab). Pure
  // class-toggled CSS — no per-frame JS, no geometry recalculation.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let onScreen = true;
    const sync = () => {
      el.classList.toggle("p9-anim-paused", !onScreen || document.hidden);
    };
    const io = new IntersectionObserver(([e]) => {
      onScreen = e.isIntersecting;
      sync();
    });
    io.observe(el);
    document.addEventListener("visibilitychange", sync);
    sync();
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  // --- View transform -------------------------------------------------
  // fitZoom: whole world + margin for the live viewport (never hardcoded,
  // bound by the tighter axis); it is also the zoom-out limit. userZoom: the
  // user's requested scale, kept distinct from the fit. Invalid (0x0 or
  // transient) sizes fall back to aspect 1 and the guarded spans below, so
  // the transform can never produce NaN/Infinity.
  const validSize = size.w > 0 && size.h > 0;
  const aspect = validSize ? size.w / size.h : 1;
  const fitSpanW = WORLD_W + 2 * FIT_MARGIN;
  const fitSpanH = WORLD_SPAN_H + 2 * FIT_MARGIN;
  const fitZoom = Math.min((K * aspect) / fitSpanW, K / fitSpanH);
  const requestedZoom = userZoom ?? fitZoom;
  const zoom = clamp(Number.isFinite(requestedZoom) ? requestedZoom : fitZoom, fitZoom, ZOOM_MAX);
  const rawViewH = K / zoom;
  const rawViewW = rawViewH * aspect;
  const viewH = Number.isFinite(rawViewH) && rawViewH > 0 ? rawViewH : fitSpanH;
  const viewW = Number.isFinite(rawViewW) && rawViewW > 0 ? rawViewW : fitSpanW;
  const panC = clampPan(pan, viewW, viewH);
  const unitsPerPx = validSize ? viewH / size.h : 1;
  // Phase 30 marker zoom fix: markers belong to the map. One bounded,
  // monotonic factor drives every unit layer, its screen offsets and the hit
  // test. It is 1 at ZOOM_MAX (working-zoom appearance unchanged) and shrinks
  // to MARKER_FIT_SCREEN_FACTOR at fit, so zooming out never inflates a unit.
  const markerScale = markerScreenFactor(zoom, fitZoom, ZOOM_MAX);
  const myPlayerId = mapQ.data?.myPlayerId ?? null;

  /** Phase 28: standing garrisons, drawn in the screen-space RAF overlay.
   *  While this ruler's host is marching it is represented by the moving
   *  marker instead, so the origin is not drawn twice. */
  const stationaryArmyRows = useMemo(() => {
    const rows = mapQ.data?.armies ?? [];
    const ownHostAway = drawableMarchRows.some((m) => m.outgoing);
    return rows.filter((a) => !(ownHostAway && a.playerId === myPlayerId));
  }, [mapQ.data, drawableMarchRows, myPlayerId]);
  const stationaryArmies = useMemo(
    () => stationaryArmyMarkers(stationaryArmyRows, anchors, isVisible, unitsPerPx, myPlayerId, undefined, markerScale),
    [stationaryArmyRows, anchors, isVisible, unitsPerPx, myPlayerId, markerScale],
  );

  /** The selected stationary row is looked up live so a stale selection can
   *  never mutate a unit that has already moved or resolved. */
  const selectedArmyRow = useMemo(() => {
    if (selectedUnit?.kind !== "army" || selectedUnit.mode !== "stationary") return null;
    return mapQ.data?.armies.find((a) => a.id === selectedUnit.id) ?? null;
  }, [selectedUnit, mapQ.data]);
  const selectedOverlayId = selectedUnit
    ? selectedUnit.kind === "scout"
      ? "scout"
      : selectedUnit.id
    : null;

  /** The ruler's own capital region, straight from the authorized region map. */
  const capitalRegionKey = useMemo(() => {
    if (!myPlayerId) return null;
    return mapQ.data?.regions.find((r) => r.isCapital && r.ownerId === myPlayerId)?.regionKey ?? null;
  }, [mapQ.data, myPlayerId]);

  const unitActions: UnitActions = {
    recallScout: {
      isPending: recallScoutMut.isPending,
      error: (recallScoutMut.error as ApiError | null) ?? null,
      success: recallScoutMut.isSuccess,
      mutate: (destination) => recallScoutMut.mutate(destination),
    },
    cancelScout: {
      isPending: cancelScoutMut.isPending,
      error: (cancelScoutMut.error as ApiError | null) ?? null,
      success: cancelScoutMut.isSuccess,
      mutate: (destination) => {
        const missionId = scoutQ.data?.mission?.id;
        if (missionId) cancelScoutMut.mutate({ missionId, destination });
      },
    },
    returnArmy: {
      isPending: returnArmyMut.isPending,
      error: (returnArmyMut.error as ApiError | null) ?? null,
      success: returnArmyMut.isSuccess,
      mutate: () => {
        if (!selectedArmyRow) return;
        // Phase 28.1: the server derives the capital, route and timing. The
        // army id is a stale-click check, never a destination.
        returnArmyMut.mutate(selectedArmyRow.id);
      },
    },
    cancelMarch: {
      isPending: cancelMarchMut.isPending,
      error: (cancelMarchMut.error as ApiError | null) ?? null,
      success: cancelMarchMut.isSuccess,
      mutate: () => {
        if (selectedUnit?.kind !== "army" || selectedUnit.mode !== "marching") return;
        cancelMarchMut.mutate(selectedUnit.id);
      },
    },
  };

  /** Selecting a different unit starts from a clean action state, so a stale
   *  success/error from the previous unit can never be shown for the new one. */
  const selectOwnUnit = useCallback(
    (unit: SelectedUnit) => {
      recallScoutMut.reset();
      cancelScoutMut.reset();
      returnArmyMut.reset();
      cancelMarchMut.reset();
      setSelectedUnit(unit);
    },
    [recallScoutMut, cancelScoutMut, returnArmyMut, cancelMarchMut],
  );

  /** Region panel -> unit panel links. The scout is discoverable from its
   *  current (or survey) region even when it is parked inside its HQ, where
   *  the map intentionally draws the building instead of a field figure. */
  const inspectUnits = useMemo(() => {
    if (!selected || !isRegionWorld) return null;
    const scout = scoutQ.data;
    const mission = scout?.mission ?? null;
    const scoutRegionKeys = new Set<string>();
    if (scout?.scout) {
      if (mission?.status === "MOVING") {
        scoutRegionKeys.add(mission.originRegionKey);
        scoutRegionKeys.add(mission.targetRegionKey);
      } else if (mission?.status === "RETURNING") {
        // The field unit is on the return route; its destination is explicit
        // (Scout camp or the previous region), never assumed to be the HQ.
        scoutRegionKeys.add(mission.route[0] ?? scout.scout.regionKey);
        scoutRegionKeys.add(mission.targetRegionKey);
      } else if (mission?.status === "DISCOVERING") {
        scoutRegionKeys.add(mission.targetRegionKey);
      } else {
        scoutRegionKeys.add(scout.scout.regionKey);
      }
    }
    const armies = [
      ...stationaryArmyRows
        .filter((a) => a.playerId === myPlayerId && a.regionKey === selected)
        .map((a) => ({
          id: a.id,
          mode: "stationary" as const,
          strength: a.strength,
        })),
      ...drawableMarchRows
        .filter((m) => m.outgoing && (m.fromRegion === selected || m.toRegion === selected))
        .map((m) => ({
          id: m.id,
          mode: "marching" as const,
          strength: Object.values(m.units).reduce(
            (sum, n) => sum + (Number.isFinite(n) && n > 0 ? n : 0),
            0,
          ),
        })),
    ];
    if (!scoutRegionKeys.has(selected) && armies.length === 0) return null;
    return {
      scout: scoutRegionKeys.has(selected),
      armies,
      onSelectScout: () => selectOwnUnit({ kind: "scout" }),
      onSelectArmy: (id: string, mode: "stationary" | "marching") =>
        selectOwnUnit({ kind: "army", id, mode }),
    };
  }, [
    selected,
    isRegionWorld,
    scoutQ.data,
    stationaryArmyRows,
    myPlayerId,
    drawableMarchRows,
    selectOwnUnit,
  ]);

  const atInitial =
    (userZoom === null || Math.abs(zoom - fitZoom) < 0.01) &&
    Math.hypot(panC.x - CX, panC.y - CY) < 0.01;

  // Final viewBox guard: only finite numbers with positive spans reach the
  // DOM; otherwise fall back to the centered fit rectangle.
  const vbX = panC.x - viewW / 2;
  const vbY = panC.y - viewH / 2;
  const viewBox =
    Number.isFinite(vbX) && Number.isFinite(vbY) && viewW > 0 && viewH > 0
      ? `${vbX} ${vbY} ${viewW} ${viewH}`
      : `${CX - fitSpanW / 2} ${CY - fitSpanH / 2} ${fitSpanW} ${fitSpanH}`;

  /** Fog LOD (profiled): far zoom paints one opaque land silhouette (22 KB);
   *  close zoom restores the exact cell mosaic, culled to the viewport so the
   *  30 fps unit overlay never re-rasterises the whole 1.7 MB world path. */
  const fogDetail = zoom / fitZoom >= FOG_DETAIL_MIN_ZOOM_RATIO;
  const fogPath = useMemo(() => {
    if (!fogDetail) return fogSilhouettePath;
    const x = Number.isFinite(vbX) ? vbX : CX - fitSpanW / 2;
    const y = Number.isFinite(vbY) ? vbY : CY - fitSpanH / 2;
    const w = viewW > 0 ? viewW : fitSpanW;
    const h = viewH > 0 ? viewH : fitSpanH;
    return viewportFogPath(fogKeys, regionById, {
      minX: x,
      minY: y,
      maxX: x + w,
      maxY: y + h,
    });
  }, [fogDetail, fogSilhouettePath, fogKeys, regionById, vbX, vbY, viewW, viewH, fitSpanW, fitSpanH]);

  const zoomBy = (factor: number) =>
    setUserZoom((z) => clamp(Math.round((z ?? fitZoom) * factor * 100) / 100, fitZoom, ZOOM_MAX));
  const resetView = () => {
    setUserZoom(null);
    setPan({ x: CX, y: CY });
  };

  const onNavigate = useCallback((p: Pt) => setPan(p), []);

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    // Record the press position and target now: with pointer capture
    // active, later events are retargeted to the container and the true
    // press target would otherwise be lost.
    dragRef.current = {
      x: e.clientX,
      y: e.clientY,
      pan: panC,
      moved: false,
      target: e.target,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic pointer events have no active pointer to capture */
    }
  };
  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    // Safety: pointerup may have been missed (e.g. capture lost).
    if (e.buttons === 0) {
      dragRef.current = null;
      return;
    }
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      drag.moved = true;
    }
    setPan({ x: drag.pan.x - dx * unitsPerPx, y: drag.pan.y - dy * unitsPerPx });
  };
  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* the pointer may already have been released */
    }
    if (drag.moved) return; // a pan must never change the selection
    // Phase 28: own units are hit-tested FIRST in world space (the overlay is
    // pointer-transparent, so the browser cannot target them). Phase 30: the
    // radius follows the same bounded marker factor as the visible figure, but
    // is floored at 16 CSS px so a far-zoom marker stays selectable. A unit
    // press selects the unit only and never triggers the region action.
    const worldPt = (() => {
      const el = containerRef.current;
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      if (!(rect.width > 0) || !(rect.height > 0)) return null;
      return {
        x: vbX + ((e.clientX - rect.left) / rect.width) * viewW,
        y: vbY + ((e.clientY - rect.top) / rect.height) * viewH,
      };
    })();
    if (worldPt) {
      const now = Date.now();
      const targets: UnitHitTarget[] = [];
      if (layers.scouts) {
        const marker = scoutMapMarker(scoutQ.data, anchors, now, isVisible);
        if (marker?.visible) {
          targets.push({
            kind: "scout",
            id: "scout",
            mode: "scout",
            regionKey: marker.regionKey,
            x: marker.x,
            y: marker.y,
          });
        }
      }
      if (layers.armies) {
        for (const a of stationaryArmies) {
          if (!a.mine) continue;
          targets.push({
            kind: "army",
            id: a.id,
            mode: "stationary",
            regionKey: a.regionKey,
            x: a.x,
            y: a.y,
          });
        }
        for (const m of movingMarchMarkers(drawableMarchRows, anchors, now, isVisible, unitsPerPx, markerScale)) {
          if (!m.outgoing) continue;
          targets.push({
            kind: "army",
            id: m.id,
            mode: "marching",
            regionKey: m.toRegion,
            x: m.x,
            y: m.y,
          });
        }
      }
      const hit = nearestUnitHit(
        targets,
        worldPt.x,
        worldPt.y,
        unitsPerPx * markerHitRadiusPx(26, markerScale),
      );
      if (hit) {
        setSelected(null);
        selectOwnUnit(
          hit.kind === "scout"
            ? { kind: "scout" }
            : { kind: "army", id: hit.id, mode: hit.mode === "marching" ? "marching" : "stationary" },
        );
        return;
      }
    }
    // Below-threshold movement = a click: act on what was pressed. The
    // region under the press gets selected; the Void is inert (neither
    // selects nor clears); sea/empty map clears the selection. Building chips
    // and crowns carry `data-region-key`, so pressing one selects its region
    // exactly like pressing the base path (and dragging still pans).
    const el = drag.target instanceof Element ? drag.target : null;
    const regionEl = el?.closest?.("[data-region-key]") ?? null;
    const id = regionEl?.getAttribute("data-region-key") || el?.id || "";
    if (id.startsWith("region-")) {
      setSelectedUnit(null);
      setSelected(id);
      return;
    }
    if (el?.closest("[data-void]")) return;
    setSelectedUnit(null);
    setSelected(null);
  };
  const endDrag = () => {
    dragRef.current = null;
  };

  // Dev/QA read-only state hook (never shipped: import.meta.env.DEV).
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    (window as Window & { __mapB?: unknown }).__mapB = {
      metrics: world.metrics,
      count: world.regions.length,
      selected,
      zoom,
      fitZoom,
      markerScale,
      pan: panC,
      size,
      viewBox,
      voidCenter: { x: VOID_CX, y: VOID_CY },
      worldSize: { w: WORLD_W, h: WORLD_H },
      worldBounds: { minY: WORLD_MIN_Y, maxY: WORLD_MAX_Y, spanH: WORLD_SPAN_H },
      // Map Phase 13C: server-authoritative region-world state (region keys
      // only — no synthetic coordinates are ever exposed here either).
      worldKind: metaQ.data?.kind ?? null,
      myPlayerId: mapQ.data?.myPlayerId ?? null,
      ownedRegions: states.size,
      capitals: crowns.length,
      spawns: spawnAreas.length,
      mySpawn: mySpawn?.index ?? null,
      marches: marchOverlays.length,
      armies: stationaryArmies.length,
      // Phase 28: selection + authoritative combat vignettes (read-only).
      selectedUnit: selectedUnit ? (selectedUnit.kind === "scout" ? "scout" : `${selectedUnit.mode}:${selectedUnit.id}`) : null,
      battleFx: battles.length,
      stationaries: stationaryArmies.map((a) => ({
        id: a.id,
        regionKey: a.regionKey,
        mine: a.mine,
        x: a.x,
        y: a.y,
      })),
      // Phase 25/27 (dev-only read hooks): fog + server-clock units.
      discovered: discoveredKeys.size,
      fogRegions: fogKeys.length,
      // Fog LOD actually painted: far silhouette vs close culled mosaic.
      fogDetail,
      fogPathChars: fogPath.length,
      scoutStatus: scoutQ.data?.mission?.status ?? scoutQ.data?.scout?.status ?? null,
      scoutRegion: scoutQ.data?.mission?.targetRegionKey ?? scoutQ.data?.scout?.regionKey ?? null,
      scoutMission: scoutQ.data?.mission
        ? {
            status: scoutQ.data.mission.status,
            route: scoutQ.data.mission.route,
            routeIndex: scoutQ.data.mission.routeIndex,
            startFraction: scoutQ.data.mission.startFraction,
            departsAt: scoutQ.data.mission.departsAt,
            arrivesAt: scoutQ.data.mission.arrivesAt,
            targetRegionKey: scoutQ.data.mission.targetRegionKey,
          }
        : null,
      scoutAtHq:
        !!scoutQ.data?.scout &&
        scoutQ.data?.hq?.regionKey === scoutQ.data.scout.regionKey &&
        !scoutQ.data?.mission,
      movingArmies: drawableMarchRows.length,
      // This task: constructed-building chips + crown colours actually drawn
      // (dev-only read hook for browser verification).
      buildings: buildingClusters.reduce((n, r) => n + r.buildings.length, 0),
      buildingRegions: buildingClusters.length,
      crownColors: Object.fromEntries(
        [...crownAssignmentsByOwner.entries()].map(([id, a]) => [
          id,
          id === mapQ.data?.myPlayerId ? MY_CROWN_COLOR : a.color,
        ]),
      ),
      // This task: which visual layers are currently shown (presentation only).
      layers: { ...layers },
    };
  });

  const deco = world.decorations;

  return (
    <GameShell bleed>
      <div className="relative h-full w-full">
        {/* Map viewport: pan surface + svg. Fills the whole area. All
            selection is decided by the pointer handlers below — no click
            handlers exist on the map (pointer capture retargets them). */}
        <div
          ref={containerRef}
          className="absolute inset-0 cursor-grab touch-none select-none active:cursor-grabbing"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={endDrag}
          onLostPointerCapture={endDrag}
        >
          {/* Sea layer (Phase 9): a dedicated viewport-synced SVG BELOW the
              map — deep-teal base + depth vignette + two slowly drifting
              wave layers (transform-only CSS animation). Kept out of the
              map SVG so the animation never repaints the region map
              (measured: in-map animation = ~29fps, dedicated layer = 60fps).
              Presses on it clear the selection (no region/void id). */}
          <svg
            viewBox={viewBox}
            preserveAspectRatio="xMidYMid slice"
            className="absolute inset-0 block h-full w-full"
            aria-hidden="true"
          >
            <defs>
              {/* World clip: the drifting wave layers never paint outside
                  the unchanged 0..WORLD_W x 0..WORLD_H world rect. */}
              <clipPath id="b-world-clip">
                <rect x={0} y={WORLD_MIN_Y} width={WORLD_W} height={WORLD_SPAN_H} />
              </clipPath>
              {/* Sea depth vignette (static): slightly lighter near the
                  centre, darker toward the world edges. */}
              <radialGradient
                id="b-sea-depth"
                gradientUnits="userSpaceOnUse"
                cx={CX}
                cy={CY}
                r={2900}
              >
                <stop offset="0%" stopColor="#14505c" />
                <stop offset="55%" stopColor={SEA_COLOR} />
                <stop offset="100%" stopColor="#082630" />
              </radialGradient>
              {/* Sea wave layer A (tile = drift step, so the loop is exact). */}
              <pattern id="b-sea-waves" patternUnits="userSpaceOnUse" width={180} height={44}>
                <path
                  d="M0 12 Q45 5 90 12 T180 12"
                  fill="none"
                  stroke="#2e6f7b"
                  strokeWidth={3}
                  opacity={0.5}
                />
                <path
                  d="M0 34 Q45 27 90 34 T180 34"
                  fill="none"
                  stroke="#2e6f7b"
                  strokeWidth={3}
                  opacity={0.38}
                />
              </pattern>
              {/* Sea wave layer B: longer, fainter ripples drifting the
                  other way (depth without noise). */}
              <pattern id="b-sea-waves-b" patternUnits="userSpaceOnUse" width={260} height={60}>
                <path
                  d="M0 18 Q65 10 130 18 T260 18"
                  fill="none"
                  stroke="#357887"
                  strokeWidth={3}
                  opacity={0.38}
                />
                <path
                  d="M0 48 Q65 40 130 48 T260 48"
                  fill="none"
                  stroke="#357887"
                  strokeWidth={2.5}
                  opacity={0.3}
                />
              </pattern>
            </defs>
            {/* Recall fix: the base sea fills the ENTIRE current viewBox, not
                just the world rect. At wide/extreme zoom-out the world rect is
                narrower than the viewport, and the old world-sized rects left
                large transparent (black) bars either side. */}
            <rect
              x={vbX}
              y={vbY}
              width={viewW}
              height={viewH}
              fill={SEA_COLOR}
            />
            <rect
              x={vbX}
              y={vbY}
              width={viewW}
              height={viewH}
              fill="url(#b-sea-depth)"
            />
            <g clipPath="url(#b-world-clip)">
              <g className="p9-drift-a">
                <rect
                  x={-180}
                  y={WORLD_MIN_Y - 44}
                  width={WORLD_W + 180}
                  height={WORLD_SPAN_H + 44}
                  fill="url(#b-sea-waves)"
                />
              </g>
              <g className="p9-drift-b">
                <rect
                  x={0}
                  y={WORLD_MIN_Y - 60}
                  width={WORLD_W + 260}
                  height={WORLD_SPAN_H + 60}
                  fill="url(#b-sea-waves-b)"
                />
              </g>
            </g>
          </svg>
          <svg
            viewBox={viewBox}
            preserveAspectRatio="xMidYMid slice"
            className="absolute inset-0 block h-full w-full"
            aria-label="World map"
          >
            {/* Phase 9 animation: transform/opacity keyframes only, on 5
                elements total (2 sea layers + 3 Void pieces). Static when
                prefers-reduced-motion is set; paused off-screen/hidden via
                the .p9-anim-paused class (IntersectionObserver + tab
                visibility — see the effect above).
                PERFORMANCE (Phase 9 measured): animating ANY element inside
                the main map SVG forces a full-map repaint every frame
                (~29fps here), while the same animation in a dedicated
                light-content SVG runs at 60fps. Therefore the animated sea
                and Void pieces live in two dedicated viewport-synced
                overlay SVGs (below / above the map) — the map SVG itself
                stays fully static at idle. */}
            <style>{`
              .p9-drift-a { transform-box: view-box; animation: p9-drift-a 90s linear infinite; }
              .p9-drift-b { transform-box: view-box; animation: p9-drift-b 130s linear infinite; }
              .p9-void-spin { transform-box: view-box; transform-origin: ${VOID_CX}px ${VOID_CY}px; animation: p9-spin 80s linear infinite; }
              .p9-void-spin-rev { transform-box: view-box; transform-origin: ${VOID_CX}px ${VOID_CY}px; animation: p9-spin 150s linear infinite reverse; }
              .p9-void-breathe { animation: p9-breathe 7s ease-in-out infinite alternate; }
              @keyframes p9-drift-a { from { transform: translate(0px, 0px); } to { transform: translate(180px, 44px); } }
              @keyframes p9-drift-b { from { transform: translate(0px, 0px); } to { transform: translate(-260px, 60px); } }
              @keyframes p9-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
              @keyframes p9-breathe { from { opacity: 0.42; } to { opacity: 0.62; } }
              .p9-anim-paused .p9-drift-a, .p9-anim-paused .p9-drift-b,
              .p9-anim-paused .p9-void-spin, .p9-anim-paused .p9-void-spin-rev,
              .p9-anim-paused .p9-void-breathe { animation-play-state: paused; }
              @media (prefers-reduced-motion: reduce) {
                .p9-drift-a, .p9-drift-b, .p9-void-spin, .p9-void-spin-rev, .p9-void-breathe { animation: none; }
              }
            `}</style>
            <defs>
              {/* Void clip: the static black-hole base is confined to the
                  traced Void hole — its real boundary (overhangs are
                  impossible; presses on the base stay inert via data-void). */}
              <clipPath id="b-void-clip">
                <path d={voidHolePath} />
              </clipPath>
              {/* Void core: near-black centre rising to a deep-indigo rim. */}
              <radialGradient
                id="b-void-core"
                gradientUnits="userSpaceOnUse"
                cx={VOID_CX}
                cy={VOID_CY}
                r={VOID_CORE_R}
              >
                <stop offset="0%" stopColor="#000000" />
                <stop offset="55%" stopColor="#010106" />
                <stop offset="80%" stopColor="#05041a" />
                <stop offset="100%" stopColor="#0d0826" />
              </radialGradient>
            </defs>

            <RegionLayer regions={world.regions} hiddenSig={fogSig} />

            {/* Map Phase 13C: server-authoritative overpaint, drawn straight
                over the base mosaic (the 7,482 traced region paths below are
                untouched — same geometry, same fills; ownership is a tint).
                Pointer-transparent: the base region keeps handling selection. */}
            <OwnershipLayer fills={ownership.fills} />
            {/* Kingdom crowns — one per server capital, centred on the real
                capital region, each kingdom in its own stable colour (mine
                gold with a white halo). Layer toggle: `capitals`. */}
            {layers.capitals && <CrownLayer crowns={crowns} zoomRatio={zoom / fitZoom} unitsPerPx={unitsPerPx} />}
            {/* The ten approved starting areas, outlined from the server's own
                region ids (spawns API). Dashed, pointer-transparent. Layer
                toggle: `spawns` — hiding it changes nothing but the drawing. */}
            {layers.spawns && <SpawnLayer areas={spawnAreas} />}
            {/* Constructed-building icons — ONLY regions the server listed
                with buildings; compact chips simplify at low zoom. Layer
                toggle: `buildings` (independent of the other six). */}
            {layers.buildings && (
              <BuildingLayer
                clusters={buildingClusters}
                geometries={buildingGeometries}
                unitsPerPx={unitsPerPx}
                zoomRatio={zoom / fitZoom}
              />
            )}

            {/* Central Void base (Phase 6, static layers): near-black core,
                deep-indigo rim, preserved dark masonry rim with mortar
                joints, event-horizon edge. Opaque and inert (presses inside
                neither select nor clear); the clip guarantees it can never
                cover land or swallow a press outside its real edge. The
                ANIMATED pieces (accretion ring + warp streaks) render in the
                dedicated void-effects overlay SVG below, above the map. */}
            <g data-void="1" clipPath="url(#b-void-clip)">
              {/* Core fill: whole hole, near-black centre -> indigo rim. */}
              <path d={voidHolePath} fill="url(#b-void-core)" />
              {/* Reference cracks, dimmed to warped light (not white). */}
              {deco.cracks.map((c, i) => (
                <path
                  key={`ck${i}`}
                  d={linePath(c)}
                  fill="none"
                  stroke="#443a7d"
                  strokeOpacity={0.6}
                  strokeWidth={2.5}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  pointerEvents="none"
                />
              ))}
              {/* Dark stone band (img 108..128). */}
              <path
                d={`${voidMasonryInner}${voidCoreDisc}`}
                fillRule="evenodd"
                fill="#241f3a"
                stroke="#0d0a1a"
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
                pointerEvents="none"
              />
              {/* Preserved masonry rim: traced hole edge inward to img 128. */}
              <path
                d={`${voidHolePath}${voidMasonryInner}`}
                fillRule="evenodd"
                fill="#373152"
                pointerEvents="none"
              />
              {/* Masonry mortar joints (two single paths, minimal DOM). */}
              <path
                d={joints.dark}
                fill="none"
                stroke="#120e20"
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
                pointerEvents="none"
              />
              <path
                d={joints.light}
                fill="none"
                stroke="#6f6794"
                strokeOpacity={0.45}
                strokeWidth={1.5}
                vectorEffect="non-scaling-stroke"
                pointerEvents="none"
              />
              {/* Event-horizon edge (the coast ink outlines it on top). */}
              <path
                d={voidHolePath}
                fill="none"
                stroke="#050310"
                strokeWidth={6}
                vectorEffect="non-scaling-stroke"
                pointerEvents="none"
              />
            </g>

            {/* Coastlines: heavy ink over region edges, Void outline on top of
                the portal rim; transparent to presses (regions stay clickable). */}
            <path
              d={coastPath}
              fill="none"
              stroke={COAST_INK}
              strokeWidth={2}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              pointerEvents="none"
            />

            {/* Terrain/landmark decorations — pointer-transparent so the
                regions beneath remain selectable everywhere on land. */}
            <g pointerEvents="none">
              {/* Phase 10: the brown dead-tree `branches` lines (stroke
                  #321d16) and the brown `ridge` sawtooth triangles (fill
                  #6a472a) were removed from the render layer — they were the
                  unwanted brown lines/triangles drawn over the regions.
                  Their DATA and all brown-colored REGIONS are untouched; only
                  these two decorative renderers were dropped. The lavender
                  city dot stays. Phase 11: the ringed-islet bullseye was also
                  removed (see the decoration group below). */}
              {/* Phase 9 (Phase 5): the snow patches, white snow dot and
                  pink strip renderers were removed together with their data
                  (see worldB.ts) — the unwanted white/pink dots are gone at
                  the source, not hidden behind an overlay. */}
              {/* Landmark dots (lavender city marker). */}
              {deco.dots.map((d, i) => (
                <circle
                  key={`dt${i}`}
                  cx={d.cx}
                  cy={d.cy}
                  r={d.r}
                  fill={d.fill}
                  stroke="#171717"
                  strokeWidth={1.2}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              {/* Phase 11: the circular bullseye that used to be drawn over
                  the bottom-centre island (four `portalRing` discs +
                  `ISLET_DOT` lavender core, keyed off `ISLET_IMG`) was removed
                  completely, so the island shows its own region subdivisions.
                  The island's traced geometry, its regions and every boundary
                  are untouched — only this decorative graphic is gone. */}
            </g>

            {/* Map Phase 13C: active march routes (gold = yours, blood =
                incoming) and standing armies. March lines render ONLY the
                server's own route; a march with no server route draws no line.
                Phase 25/27: routes and standing garrisons are clipped to
                discovered land. Moving scouts/hosts are painted by the
                dedicated RAF overlay below, still under their own opaque fog.
                Independent layer toggles: `marches` / `armies` / `scouts`. */}
            {layers.marches && <MapMarchLayer marches={marchOverlays} unitsPerPx={unitsPerPx} />}

            {/* Phase 10 selection highlight, drawn AFTER the decoration group
                so no opaque land overlay can hide it (it used to be painted
                inside RegionLayer, beneath the ringed-islet bullseye — the
                bullseye itself was removed in Phase 11 — which made the islet
                look unselectable even though the selection state changed).
                Pointer-transparent: it can never swallow a press.
                Phase 25: a fogged region gets NO ownership/selection tint —
                only the frontier panel may react to pressing it. */}
            {selectedRegion && selectedIsDiscovered && (
              <path
                d={selectedRegion.d}
                fillRule="evenodd"
                fill="var(--color-gold-400)"
                fillOpacity={0.35}
                stroke="var(--color-gold-400)"
                strokeWidth={2.5}
                vectorEffect="non-scaling-stroke"
                pointerEvents="none"
              />
            )}

            {/* Phase 25/27 fog, painted LAST in the static map so it takes
                precedence over every static gameplay layer above (ownership,
                crowns, spawns, buildings, routes, standing armies, selection).
                It is pointer-transparent: the base region path beneath still
                handles a press, which is how a fogged region opens the
                frontier panel. */}
            <FogLayer d={fogPath} count={fogKeys.length} />
          </svg>
          {/* Phase 27: moving units live in a dedicated RAF overlay so the
              7,482 static region paths never re-render at animation cadence.
              It paints its own opaque fog above the units (last child), so
              the overlay being stacked above the main map cannot expose a
              hidden route, scout or army. Pointer-transparent throughout. */}
          {isRegionWorld && (
            <MapUnitMotionOverlay
              enabled={isRegionWorld}
              viewBox={viewBox}
              unitsPerPx={unitsPerPx}
              markerScale={markerScale}
              showScout={layers.scouts}
              showArmies={layers.armies}
              scout={scoutQ.data ?? null}
              marchRows={drawableMarchRows}
              stationaryArmies={stationaryArmies}
              selectedUnitId={selectedOverlayId}
              battles={battles}
              anchors={anchors}
              isVisible={isVisible}
              colors={unitColors}
              fogD={fogPath}
              fogCount={fogKeys.length}
            />
          )}
          {/* Void effects overlay (Phase 9): the ANIMATED black-hole pieces
              (counter-rotating warp streaks + slowly rotating accretion
              ring with breathing brightness) in a dedicated light-content
              SVG ABOVE the map, clipped to the traced Void hole. It is
              pointer-transparent (inertness of the Void is decided by the
              static data-void base in the map SVG beneath), so presses
              outside the hole still reach the regions. */}
          <svg
            viewBox={viewBox}
            preserveAspectRatio="xMidYMid slice"
            className="absolute inset-0 block h-full w-full"
            aria-hidden="true"
            pointerEvents="none"
          >
            <defs>
              <clipPath id="b-void-clip-anim">
                <path d={voidHolePath} />
              </clipPath>
              {/* Asymmetric dim brightness across the accretion ring. */}
              <linearGradient
                id="b-void-ring"
                gradientUnits="userSpaceOnUse"
                x1={VOID_CX - 150}
                y1={VOID_CY - 150}
                x2={VOID_CX + 150}
                y2={VOID_CY + 150}
              >
                <stop offset="0%" stopColor="#6a5ad0" />
                <stop offset="45%" stopColor="#3a2f80" />
                <stop offset="100%" stopColor="#1e1746" />
              </linearGradient>
            </defs>
            <g clipPath="url(#b-void-clip-anim)">
              {/* Inward-flow impression: faint counter-rotating streaks. */}
              <g className="p9-void-spin-rev">
                <path
                  d={voidSpiral}
                  fill="none"
                  stroke="#241a4f"
                  strokeOpacity={0.35}
                  strokeWidth={6}
                  strokeLinecap="round"
                />
              </g>
              {/* Accretion ring: slow rotation + subtle brightness breathing. */}
              <g className="p9-void-spin">
                <path
                  d={accretion2}
                  fill="none"
                  stroke="#4a3c9c"
                  strokeOpacity={0.35}
                  strokeWidth={4}
                  vectorEffect="non-scaling-stroke"
                />
                <path
                  className="p9-void-breathe"
                  d={accretion1}
                  fill="none"
                  stroke="url(#b-void-ring)"
                  strokeOpacity={0.55}
                  strokeWidth={9}
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            </g>
          </svg>
        </div>

        {/* Page title as an overlay — steals no space from the map. */}
        <h1 className="pointer-events-none absolute left-4 top-3 z-10 font-display text-sm text-parchment-500">
          World Map
        </h1>
        <span className="pointer-events-none absolute left-4 top-9 z-10 rounded border border-ink-600 bg-ink-950/70 px-1.5 py-0.5 font-mono text-[10px] text-parchment-500">
          Version B
        </span>

        {/* Map Phase 13C: world-status banners. The SERVER's world meta
            decides what this ruler may do here; a grid ruler gets an explicit
            notice — never a silent fallback, and never region gameplay offered
            to them. (This task: the old grid map was retired, so the banner
            carries no link to it.) */}
        {metaQ.isLoading && (
          <span
            className="absolute left-4 top-16 z-10 rounded border border-ink-600 bg-ink-950/70 px-2 py-1 text-xs text-parchment-500"
            data-testid="world-meta-loading"
          >
            Loading world…
          </span>
        )}
        {metaQ.isError && (
          <div className="absolute left-4 top-16 z-10 w-80">
            <ErrorState message={metaQ.error.message} onRetry={() => void metaQ.refetch()} />
          </div>
        )}
        {metaQ.data && !isRegionWorld && (
          <div
            className="absolute left-4 top-16 z-10 w-80 rounded-md border border-amber-warn/60 bg-ink-900/90 px-3 py-2 text-xs leading-relaxed text-amber-warn"
            data-testid="grid-world-banner"
          >
            {gridWorldBanner().message}
          </div>
        )}
        {/* Map layers (collapsible legend): independent per-layer toggles +
            this ruler's server-assigned starting area (spawn + castle region
            id — coordinates are never shown). Every colour comes from real
            server ownership/spawn data; hiding a layer changes the drawing
            only, never selection, ownership or gameplay. */}
        {isRegionWorld && (
          <MapLayerPanel
            flags={layers}
            onToggle={toggleLayer}
            rulers={rulers}
            crowns={crownLegend}
            mySpawn={mySpawn ? { index: mySpawn.index, castleRegionKey: mySpawn.castleRegionKey } : null}
            open={layersOpen}
            onToggleOpen={() => setLayersOpen((o) => !o)}
          />
        )}

        {/* Zoom controls: siblings of the map viewport, so zooming can never
            select or clear a selection. */}
        <div className="absolute right-3 top-3 z-10 flex flex-col gap-2">
          <Button
            size="sm"
            variant="secondary"
            aria-label="Zoom in"
            disabled={zoom >= ZOOM_MAX - 0.001}
            onClick={() => zoomBy(ZOOM_STEP)}
          >
            <Plus size={14} aria-hidden />
          </Button>
          <Button
            size="sm"
            variant="secondary"
            aria-label="Zoom out"
            disabled={zoom <= fitZoom + 0.001}
            onClick={() => zoomBy(1 / ZOOM_STEP)}
          >
            <Minus size={14} aria-hidden />
          </Button>
          <Button
            size="sm"
            variant="secondary"
            aria-label="Reset zoom"
            disabled={atInitial}
            onClick={resetView}
          >
            <RotateCcw size={14} aria-hidden />
          </Button>
        </div>

        {/* Minimap: bottom-left, isolated from the map viewport. */}
        <Minimap
          landPath={landPath}
          pan={panC}
          viewW={viewW}
          viewH={viewH}
          onNavigate={onNavigate}
        />

        {/* Map Phase 13C → compact (this task): the region selection panel
            (right side, overlays the map so the viewport stays full-bleed).
            `items-start` lets it size to its compact content (max-h full with
            internal scroll) instead of stretching into a full-height rail.
            Region-world rulers only; every field in it is a server view.
            Phase 25: a DISCOVERED region opens the normal panel (whose API
            reads are gated server-side too); a FOGGED region opens ONLY the
            minimal frontier panel, which never receives owner/building/army
            data because the server never sends any. */}
        {isRegionWorld && mapQ.data && (selectedUnit || selected) && (
          <div className="absolute bottom-2 right-14 top-3 z-20 flex max-w-full items-start justify-end">
            {selectedUnit ? (
              <UnitPanel
                unit={selectedUnit}
                scout={scoutQ.data ?? null}
                scoutLoading={scoutQ.isLoading || (scoutQ.isFetching && !scoutQ.data)}
                regionmap={mapQ.data}
                marches={attacksQ.data ?? []}
                armyDetail={armyDetailQ.data ?? null}
                armyDetailLoading={armyDetailQ.isFetching && !armyDetailQ.data}
                armyDetailError={(armyDetailQ.error as ApiError | null) ?? null}
                capitalRegionKey={capitalRegionKey}
                actions={unitActions}
                onClose={() => setSelectedUnit(null)}
              />
            ) : selected && selectedIsDiscovered ? (
              <RegionInfoPanel
                regionKey={selected}
                regionmap={mapQ.data}
                stronghold={sel.stronghold.data ?? null}
                strongholdError={(sel.stronghold.error as ApiError | null) ?? null}
                strongholdLoading={sel.stronghold.isFetching && !sel.stronghold.data}
                buildings={sel.buildings.data ?? null}
                buildingsError={(sel.buildings.error as ApiError | null) ?? null}
                buildingsLoading={sel.buildings.isFetching && !sel.buildings.data}
                inspectUnits={inspectUnits}
                mutations={{
                  construct: {
                    isPending: constructMut.isPending,
                    error: (constructMut.error as ApiError | null) ?? null,
                    mutate: (type) => constructMut.mutate(type),
                  },
                  upgrade: {
                    isPending: upgradeMut.isPending,
                    error: (upgradeMut.error as ApiError | null) ?? null,
                    mutate: (type) => upgradeMut.mutate(type),
                  },
                  launch: {
                    isPending: launchMut.isPending,
                    error: (launchMut.error as ApiError | null) ?? null,
                    mutate: (input) => launchMut.mutate(input),
                  },
                }}
                onClose={() => setSelected(null)}
              />
            ) : selected ? (
              <FrontierPanel
                regionKey={selected}
                scout={scoutQ.data ?? null}
                loading={scoutQ.isLoading || (scoutQ.isFetching && !scoutQ.data)}
                error={(scoutQ.error as ApiError | null) ?? null}
                launch={{
                  isPending: launchScoutMut.isPending,
                  error: (launchScoutMut.error as ApiError | null) ?? null,
                  mutate: (targetRegionKey) => launchScoutMut.mutate(targetRegionKey),
                }}
                cancel={{
                  isPending: cancelScoutMut.isPending,
                  error: (cancelScoutMut.error as ApiError | null) ?? null,
                  mutate: (missionId, destination) => cancelScoutMut.mutate({ missionId, destination }),
                }}
                onClose={() => setSelected(null)}
              />
            ) : null}
          </div>
        )}

        {/* Server-confirmed march order (only after POST /api/attacks
            succeeded — never claimed before the server says so). */}
        {launchMut.isSuccess && launchMut.data && (
          <div
            className="absolute bottom-3 left-1/2 z-20 -translate-x-1/2 rounded-md border border-moss-500 bg-ink-900/95 px-4 py-2 text-center text-xs text-moss-400 shadow-lg"
            data-testid="march-confirmed"
          >
            March ordered (server confirmed)
            {launchMut.data.toRegion && (
              <>
                {" → "}
                <span className="font-mono">{launchMut.data.toRegion}</span>
              </>
            )}
            {" — arrives "}
            {new Date(launchMut.data.arrivesAt).toLocaleString()}
          </div>
        )}
      </div>
    </GameShell>
  );
}
