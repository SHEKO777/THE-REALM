import { Coins, Compass, Crown, Gem, Pickaxe, Swords, TreePine, Warehouse, Wheat, type LucideIcon } from "lucide-react";
import type { RegionMapView } from "@the-realm/shared";
import { MY_CROWN_COLOR, type CrownAssignment, type RegionBuildings, crownAssignments } from "./regionWorld";
import { regionContainsPoint, type RegionGeometry } from "./regionGeometry";
import { screenSpaceScale } from "./unitArt";

/**
 * Map building icons + kingdom crowns (this task).
 *
 * Data policy: everything here renders ONLY what the server's regionmap
 * listed. A region with no buildings draws nothing; a building type this UI
 * does not know is skipped (never replaced by a generic icon). Crowns are
 * drawn only on the server's `isCapital` regions, at the interior anchor of
 * that exact region id — never at approximate coordinates.
 *
 * Interaction policy: icons are pointer-transparent at the layer level but
 * each chip is a hover target (`<title>`) and carries `data-region-key`, so a
 * press on a chip still bubbles to the map's pointer handlers (drag keeps
 * working) and a click resolves to the region selection — see onPointerUp in
 * MapPageB. Zoom controls live outside the SVG and are never covered.
 */

// ---------------------------------------------------------------------------
// Building icon family (one consistent lucide line style)
// ---------------------------------------------------------------------------

export type BuildingIconSpec = { label: string; Icon: LucideIcon };

/** Building type (server enum) -> icon + display name. Exactly the eight
 *  constructible types; add an entry here when the server adds a type. */
export const BUILDING_ICON_SPECS: Record<string, BuildingIconSpec> = {
  farm: { label: "Farm", Icon: Wheat },
  sawmill: { label: "Sawmill", Icon: TreePine },
  quarry: { label: "Quarry", Icon: Pickaxe },
  mine: { label: "Gold Mine", Icon: Coins },
  gem_mine: { label: "Gem Mine", Icon: Gem },
  warehouse: { label: "Warehouse", Icon: Warehouse },
  barracks: { label: "Barracks", Icon: Swords },
  // Phase 25: the persisted frontier-scout headquarters (one per ruler).
  scout_hq: { label: "Scout HQ", Icon: Compass },
};

/** Icon spec for a server building type, or null when unsupported. */
export function buildingIconSpec(type: string): BuildingIconSpec | null {
  return Object.prototype.hasOwnProperty.call(BUILDING_ICON_SPECS, type) ? BUILDING_ICON_SPECS[type]! : null;
}

export type Pt = { x: number; y: number };
export type MapDetail = "compact" | "medium" | "full";

/** Detail grows with the zoom ratio (zoom / fitZoom): at the fit view a
 *  region is a few screen pixels wide, so icons simplify to one chip; zooming
 *  in reveals the rest of the cluster and the level numerals. */
export function mapDetailFor(zoomRatio: number): MapDetail {
  if (!Number.isFinite(zoomRatio)) return "compact";
  if (zoomRatio >= 2.4) return "full";
  if (zoomRatio >= 1.35) return "medium";
  return "compact";
}

export const BUILDING_LAYOUT = {
  iconPx: { compact: 12, medium: 15, full: 18 } as Record<MapDetail, number>,
  maxVisible: { compact: 1, medium: 3, full: 6 } as Record<MapDetail, number>,
  /** Gap between chip centres, as a multiple of the chip size. */
  spacing: 1.18,
  /** Whole cluster sits this far below the region anchor (px) so a capital
   *  crown at the anchor never overlaps its buildings. */
  centroidOffsetPx: 0.78,
  /** A chip is never shrunk below this many screen pixels. */
  minIconPx: 6,
  /** At low zoom a chip may use at most this share of the region footprint. */
  maxFootprintShare: 0.62,
} as const;

export type BuildingChip = {
  type: string;
  label: string;
  level: number;
  /** Chip centre in WORLD units. */
  x: number;
  y: number;
  /** Chip edge length in WORLD units. */
  size: number;
  showLevel: boolean;
};

export type BuildingClusterLayout = {
  regionKey: string;
  chips: BuildingChip[];
  /** How many constructed buildings are not drawn at this zoom (0 = all). */
  overflow: number;
  /** Overflow chip centre + size (world units), null when nothing is hidden. */
  overflowChip: { x: number; y: number; size: number } | null;
};

/**
 * Compact non-overlapping arrangement for one region's constructed buildings.
 * Dedupes by type (the server has one row per tile+type; a duplicate payload
 * can never paint two identical icons) and orders deterministically by level
 * then type. Chips form centred rows with a fixed ≥ spacing gap.
 *
 * When `geometry` (the exact rendered polygon) is supplied, the chip size is
 * capped by the region's current screen footprint and layouts are accepted
 * only while their centres stay inside that same region (strict pass: most of
 * each chip is inside too). Layouts that would spill into neighbours are
 * reduced to fewer chips; the final fallback is one chip at the interior
 * anchor, which `regionGeometry.ts` guarantees is inside the polygon.
 */
export function layoutBuildingCluster(
  regionKey: string,
  buildings: { type: string; level: number }[],
  anchor: Pt,
  unitsPerPx: number,
  detail: MapDetail,
  geometry?: RegionGeometry,
): BuildingClusterLayout | null {
  // Keep the highest level per type, known types only, stable order.
  const byType = new Map<string, number>();
  for (const b of buildings) {
    if (!buildingIconSpec(b.type)) continue;
    const lvl = Number.isFinite(b.level) && b.level > 0 ? Math.floor(b.level) : 1;
    byType.set(b.type, Math.max(byType.get(b.type) ?? 0, lvl));
  }
  const ordered = [...byType.entries()]
    .map(([type, level]) => ({ type, level, label: buildingIconSpec(type)!.label }))
    .sort((a, b) => b.level - a.level || a.type.localeCompare(b.type));
  if (ordered.length === 0) return null;

  const baseSizePx = BUILDING_LAYOUT.iconPx[detail];
  let sizePx = baseSizePx;
  if (geometry && Number.isFinite(unitsPerPx) && unitsPerPx > 0) {
    const widthPx = (geometry.bbox.maxX - geometry.bbox.minX) / unitsPerPx;
    const heightPx = (geometry.bbox.maxY - geometry.bbox.minY) / unitsPerPx;
    const footprintPx = Math.min(widthPx, heightPx);
    if (Number.isFinite(footprintPx) && footprintPx > 0) {
      sizePx = Math.max(
        BUILDING_LAYOUT.minIconPx,
        Math.min(baseSizePx, footprintPx * BUILDING_LAYOUT.maxFootprintShare),
      );
    }
  }
  const size = sizePx * unitsPerPx; // world units
  const gap = size * BUILDING_LAYOUT.spacing;
  const visible = ordered.slice(0, BUILDING_LAYOUT.maxVisible[detail]);
  const hidden = ordered.length - visible.length;
  const showLevel = detail === "full" && sizePx >= 16;
  const offset = BUILDING_LAYOUT.centroidOffsetPx * sizePx * unitsPerPx;
  const yBases = geometry ? [anchor.y + offset, anchor.y, anchor.y - offset] : [anchor.y + offset];

  const positions = (slots: number, cols: number, baseY: number): Pt[] => {
    const rows = Math.ceil(slots / cols);
    return Array.from({ length: slots }, (_, i) => {
      const row = Math.floor(i / cols);
      const col = i % cols;
      const inRow = Math.min(cols, slots - row * cols);
      const rowW = (inRow - 1) * gap;
      return {
        x: anchor.x - rowW / 2 + col * gap,
        y: baseY + (row - (rows - 1) / 2) * gap,
      };
    });
  };

  const fits = (pts: Pt[], strict: boolean): boolean => {
    if (!geometry) return true;
    const inset = strict ? size * 0.36 : 0; // 72% of the chip body inside
    const offsets: [number, number][] = [
      [0, 0],
      [-inset, -inset],
      [inset, -inset],
      [-inset, inset],
      [inset, inset],
    ];
    return pts.every((p) =>
      offsets.every(([dx, dy]) => regionContainsPoint(geometry.rings, p.x + dx, p.y + dy)),
    );
  };

  const make = (slots: number, cols: number, baseY: number): BuildingClusterLayout => {
    const pts = positions(slots, cols, baseY);
    const visCount = Math.min(visible.length, slots);
    const showOverflow = hidden > 0 && slots > visible.length;
    const chips: BuildingChip[] = visible.slice(0, visCount).map((b, i) => ({
      type: b.type,
      label: b.label,
      level: b.level,
      ...pts[i]!,
      size,
      showLevel,
    }));
    const overflowChip = showOverflow ? { ...pts[slots - 1]!, size } : null;
    return {
      regionKey,
      chips,
      overflow: ordered.length - visCount,
      overflowChip,
    };
  };

  const maxSlots = visible.length + (hidden > 0 ? 1 : 0);
  for (const strict of [true, false]) {
    for (let slots = maxSlots; slots >= 1; slots--) {
      if (slots > visible.length && hidden === 0) continue;
      const maxCols = Math.min(slots, detail === "full" ? 3 : slots);
      for (let cols = maxCols; cols >= 1; cols--) {
        for (const baseY of yBases) {
          if (fits(positions(slots, cols, baseY), strict)) return make(slots, cols, baseY);
        }
      }
    }
  }
  // `anchor` is guaranteed inside the region; never skip a constructed building
  // just because the region is too small for the preferred cluster.
  return make(1, 1, anchor.y);
}

/** All clusters to draw, ordered by region key for deterministic markup. */
export function buildingClusterLayouts(
  regions: RegionBuildings[],
  geometries: ReadonlyMap<string, RegionGeometry>,
  unitsPerPx: number,
  detail: MapDetail,
): BuildingClusterLayout[] {
  return regions
    .slice()
    .sort((a, b) => a.regionKey.localeCompare(b.regionKey))
    .flatMap((r) => {
      const geometry = geometries.get(r.regionKey);
      if (!geometry) return []; // server id outside this geometry: draw nothing
      const layout = layoutBuildingCluster(
        r.regionKey,
        r.buildings,
        geometry.anchor,
        unitsPerPx,
        detail,
        geometry,
      );
      return layout ? [layout] : [];
    });
}

/** SVG building-icon layer. Rendered only when the `buildings` layer is on. */
export function BuildingLayer({
  clusters,
  geometries,
  unitsPerPx,
  zoomRatio,
}: {
  clusters: RegionBuildings[];
  geometries: ReadonlyMap<string, RegionGeometry>;
  unitsPerPx: number;
  zoomRatio: number;
}) {
  const detail = mapDetailFor(zoomRatio);
  const layouts = buildingClusterLayouts(clusters, geometries, unitsPerPx, detail);
  return (
    <g data-testid="building-layer">
      {layouts.map((l) => (
        <g key={`bcl-${l.regionKey}`}>
          {l.chips.map((chip) => {
            const spec = buildingIconSpec(chip.type)!;
            const pad = chip.size * 0.09;
            const iconSize = chip.size - pad * 2;
            const lx = chip.x - chip.size / 2;
            const ly = chip.y - chip.size / 2;
            return (
              <g
                key={`bic-${l.regionKey}-${chip.type}`}
                data-testid="building-icon"
                data-region-key={l.regionKey}
                data-building={chip.type}
              >
                <title>{`${chip.label} · level ${chip.level}`}</title>
                <rect
                  x={lx}
                  y={ly}
                  width={chip.size}
                  height={chip.size}
                  rx={chip.size * 0.2}
                  fill="#171310"
                  fillOpacity={0.74}
                  stroke="#c9b98f"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                  pointerEvents="all"
                />
                <spec.Icon
                  x={lx + pad}
                  y={ly + pad}
                  width={iconSize}
                  height={iconSize}
                  color="#f3ead6"
                  pointerEvents="none"
                />
                {chip.showLevel && (
                  <text
                    x={lx + chip.size - pad * 0.6}
                    y={ly + chip.size - pad * 0.4}
                    textAnchor="end"
                    fontSize={chip.size * 0.34}
                    fill="#f3ead6"
                    stroke="#171310"
                    strokeWidth={chip.size * 0.08}
                    paintOrder="stroke"
                    pointerEvents="none"
                  >
                    {chip.level}
                  </text>
                )}
              </g>
            );
          })}
          {l.overflowChip && (
            <g data-testid="building-overflow" data-region-key={l.regionKey}>
              <title>{`${l.overflow} more building${l.overflow === 1 ? "" : "s"} — zoom in to see them`}</title>
              <rect
                x={l.overflowChip.x - l.overflowChip.size / 2}
                y={l.overflowChip.y - l.overflowChip.size / 2}
                width={l.overflowChip.size}
                height={l.overflowChip.size}
                rx={l.overflowChip.size * 0.2}
                fill="#171310"
                fillOpacity={0.74}
                stroke="#c9b98f"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
                pointerEvents="all"
              />
              <text
                x={l.overflowChip.x}
                y={l.overflowChip.y + l.overflowChip.size * 0.28}
                textAnchor="middle"
                fontSize={l.overflowChip.size * 0.46}
                fill="#f3ead6"
                pointerEvents="none"
              >
                {`+${l.overflow}`}
              </text>
            </g>
          )}
        </g>
      ))}
    </g>
  );
}

// ---------------------------------------------------------------------------
// Kingdom crowns
// ---------------------------------------------------------------------------

export type CrownMark = {
  /** Stable React/SVG key: the capital's real region id. */
  regionKey: string;
  ownerId: string;
  ownerName: string | null;
  x: number;
  y: number;
  color: string;
  variant: number;
  mine: boolean;
};

/**
 * Crowns for the server's capitals, positioned at the interior anchor of each
 * capital region. `assignments` comes from crownAssignments(active ownerIds);
 * a capital whose kingdom somehow has no assignment gets that kingdom's own
 * deterministic single assignment (never a fabricated colour), and its crown
 * is never drawn on any other region.
 */
export function capitalCrowns(
  view: RegionMapView | null | undefined,
  anchors: ReadonlyMap<string, Pt>,
  assignments: ReadonlyMap<string, CrownAssignment>,
): CrownMark[] {
  if (!view) return [];
  return view.regions
    .filter((r) => r.isCapital && !!r.ownerId && anchors.has(r.regionKey))
    .map((r) => {
      const ownerId = r.ownerId!;
      const c = anchors.get(r.regionKey)!;
      const mine = ownerId === view.myPlayerId;
      const assigned = assignments.get(ownerId) ?? crownAssignments([ownerId]).get(ownerId)!;
      return {
        regionKey: r.regionKey,
        ownerId,
        ownerName: view.players.find((p) => p.id === ownerId)?.displayName ?? null,
        x: c.x,
        y: c.y,
        color: mine ? MY_CROWN_COLOR : assigned.color,
        variant: mine ? 0 : assigned.variant,
        mine,
      };
    })
    .sort((a, b) => a.regionKey.localeCompare(b.regionKey));
}

export const CROWN_LAYOUT = {
  sizePx: { compact: 15, medium: 19, full: 24 } as Record<MapDetail, number>,
  mineScale: 1.18,
} as const;

/**
 * Crown layer: one filled crown per server capital, centred in the region.
 *
 * Phase 28.1: the icon is a real CSS-pixel size. `sizePx` is converted through
 * the live world-units-per-pixel scale, so a 15px crown stays 15px at fit,
 * after panning and at maximum zoom instead of growing from 2.5px to 153px.
 * Halo strokes use non-scaling strokes (and the lucide icon's stroke is scaled
 * the same way) so their weight does not depend on zoom either.
 */
export function CrownLayer({
  crowns,
  zoomRatio,
  unitsPerPx,
}: {
  crowns: CrownMark[];
  zoomRatio: number;
  unitsPerPx: number;
}) {
  const detail = mapDetailFor(zoomRatio);
  return (
    <g data-testid="crown-layer">
      {crowns.map((c) => {
        const base = CROWN_LAYOUT.sizePx[detail];
        const size = screenSpaceScale(unitsPerPx, c.mine ? base * CROWN_LAYOUT.mineScale : base);
        const half = size / 2;
        return (
          <g key={`crown-${c.regionKey}`} data-testid="capital-crown" data-region-key={c.regionKey} data-owner={c.ownerId} data-mine={c.mine ? "1" : "0"}>
            <title>{c.ownerName ? `${c.ownerName} — capital` : "Capital"}</title>
            {c.mine && (
              <circle
                cx={c.x}
                cy={c.y}
                r={half * 0.92}
                fill="none"
                stroke="#fbf6e7"
                strokeWidth={2.4}
                vectorEffect="non-scaling-stroke"
                pointerEvents="none"
              />
            )}
            {c.variant > 0 && (
              <circle
                cx={c.x}
                cy={c.y}
                r={half * 1.12}
                fill="none"
                stroke={c.color}
                strokeWidth={1.4}
                strokeDasharray={`${screenSpaceScale(unitsPerPx, 2)} ${screenSpaceScale(unitsPerPx, 2)}`}
                vectorEffect="non-scaling-stroke"
                pointerEvents="none"
              />
            )}
            <rect x={c.x - half} y={c.y - half} width={size} height={size} fill="none" pointerEvents="all" />
            <Crown
              x={c.x - half}
              y={c.y - half}
              width={size}
              height={size}
              color={c.color}
              fill={c.color}
              stroke="#1a1410"
              strokeWidth={1.6}
              pointerEvents="none"
            />
          </g>
        );
      })}
    </g>
  );
}
