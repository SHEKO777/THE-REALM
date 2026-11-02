import type { RegionMapView, RegionScoutView, SpawnView } from "@the-realm/shared";
import type { ApiError, RegionMarchRow } from "./regionWorldApi";
import type { BBox } from "./regionGeometry";
import { screenSpaceScale } from "./unitArt";

/**
 * Map Phase 13C — pure logic between the server's region-world views and the
 * map render layer. No React, no fetch, no rules: every value here DERIVES
 * from a server response (ownership, capital, spawn membership, routes,
 * errors). Unit-tested in regionWorld.test.ts.
 *
 * Two invariants are enforced here and proven by tests:
 *  - a region is addressed ONLY by its real `region-N` key (the synthetic
 *    `x = 100000 + N` coordinates the server stores internally can never
 *    reach the UI through this module);
 *  - a march route line is drawn ONLY from a server-supplied route — when the
 *    route is missing we return null and the map draws nothing between the
 *    endpoints rather than inventing a path.
 */

/** Region ids are server-owned (`region-N`); anything else is refused. */
export const REGION_KEY_RE = /^region-\d{1,6}$/;

/** The synthetic coordinate band the server uses internally (x = 100000 + N).
 *  Never rendered; exposed only so tests and guards can name the hazard. */
export const SYNTHETIC_X_MIN = 100000;

export function isRegionKey(value: string): boolean {
  return REGION_KEY_RE.test(value);
}

export function isSyntheticCoord(x: number): boolean {
  return Number.isInteger(x) && x >= SYNTHETIC_X_MIN;
}

// ---------------------------------------------------------------------------
// Ownership / capital derivation (server rows -> render state)
// ---------------------------------------------------------------------------

export type RegionRenderState = {
  ownerId: string | null;
  isCapital: boolean;
  isMine: boolean;
  /** Heraldic tint for the owner (stable per player id). */
  tint: string;
  /** Constructed buildings EXACTLY as the server listed them (empty = none). */
  buildings: { type: string; level: number }[];
};

/** Heraldic palette for owner tints — muted so the traced mosaic stays the
 *  visual base (ownership is an overpaint, not a redesign). */
export const OWNER_TINTS = [
  "#8a3b3b", // blood
  "#3b5f8a", // steel blue
  "#3b7a4f", // moss
  "#8a6f3b", // brass
  "#6a4b8a", // royal violet
  "#3b7f86", // teal
  "#8a4f6f", // wine
  "#5f5f3b", // olive
] as const;

export function tintFor(playerId: string): string {
  let h = 0;
  for (let i = 0; i < playerId.length; i++) {
    h = (h * 31 + playerId.charCodeAt(i)) >>> 0;
  }
  return OWNER_TINTS[h % OWNER_TINTS.length];
}

/** Blend `tint` over base `#rrggbb` at `alpha` (keeps the region mosaic
 *  visible under the ownership colour). Opaque inputs only (data is ours). */
export function overpaint(base: string, tint: string, alpha: number): string {
  const parse = (hex: string): [number, number, number] | null => {
    const m = /^#([0-9a-fA-F]{6})$/.exec(hex);
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const a = parse(base);
  const b = parse(tint);
  if (!a || !b) return base; // unknown input: never corrupt the map
  const t = Math.min(1, Math.max(0, alpha));
  const mix = (x: number, y: number) => Math.round(x + (y - x) * t);
  const hex = (v: number) => v.toString(16).padStart(2, "0");
  return `#${hex(mix(a[0], b[0]))}${hex(mix(a[1], b[1]))}${hex(mix(a[2], b[2]))}`;
}

export type RegionStateMap = Map<string, RegionRenderState>;

/** Derive per-region render state from the sparse regionmap (only regions
 *  that carry something are listed; everything else stays neutral). My own
 *  regions get the fixed MINE_TINT (legend honesty); rivals keep their stable
 *  heraldic tint. */
export function buildRegionStates(view: RegionMapView): RegionStateMap {
  const states: RegionStateMap = new Map();
  for (const r of view.regions) {
    if (!isRegionKey(r.regionKey)) continue; // refuse anything but real keys
    const isMine = !!r.ownerId && r.ownerId === view.myPlayerId;
    states.set(r.regionKey, {
      ownerId: r.ownerId,
      isCapital: r.isCapital,
      isMine,
      tint: r.ownerId ? (isMine ? MINE_TINT : tintFor(r.ownerId)) : "#5a5a5a",
      // Copy (never alias) the server rows; the panel and the icon layer both
      // render exactly what the server reported, nothing inferred.
      buildings: r.buildings.map((b) => ({ type: b.type, level: b.level })),
    });
  }
  return states;
}

export function ownerName(view: RegionMapView, ownerId: string | null): string | null {
  if (!ownerId) return null;
  return view.players.find((p) => p.id === ownerId)?.displayName ?? null;
}

// ---------------------------------------------------------------------------
// Map layer toggles (presentation ONLY — every flag controls a drawing, never
// server data, ownership, spawn reservations or gameplay)
// ---------------------------------------------------------------------------

/** The eight independently togglable map layers (Phase 25 adds `scouts` to
 *  the original seven; fog itself is a precedence layer, not a toggle). */
export type LayerKey = "spawns" | "mine" | "others" | "capitals" | "buildings" | "armies" | "scouts" | "marches";

export const LAYER_KEYS: readonly LayerKey[] = [
  "spawns",
  "mine",
  "others",
  "capitals",
  "buildings",
  "armies",
  "scouts",
  "marches",
];

export type LayerFlags = Record<LayerKey, boolean>;

/** All layers visible by default (a fresh page load shows everything). */
export const DEFAULT_LAYERS: LayerFlags = {
  spawns: true,
  mine: true,
  others: true,
  capitals: true,
  buildings: true,
  armies: true,
  scouts: true,
  marches: true,
};

/** Flip ONE layer flag. The result is a new object with every other key
 *  byte-identical — toggling a layer can never affect another layer. */
export function withLayerFlag(flags: LayerFlags, key: LayerKey, value: boolean): LayerFlags {
  return { ...flags, [key]: value };
}

/** My territory's fixed tint — the legend swatch and the ownership overpaint
 *  use the SAME value, so the legend is honest. It is deliberately NOT one of
 *  OWNER_TINTS, so no rival's heraldic hash can ever paint their territory in
 *  my colour (rivals stay distinguishable by their stable tintFor colours). */
export const MINE_TINT = "#7fb069";

export type LayerSwatch =
  | { kind: "rect"; color: string }
  | { kind: "dash"; color: string }
  | { kind: "dot"; color: string }
  | { kind: "dual-dot"; color: string; alt: string }
  | { kind: "dual-line"; color: string; alt: string }
  | { kind: "crown"; color: string }
  | { kind: "icon"; color: string };

/** Legend metadata per layer — colors mirror the render layer exactly
 *  (see the overlay components in MapPageB). */
export type LayerMeta = {
  key: LayerKey;
  label: string;
  hint: string;
  swatch: LayerSwatch;
};

export const LAYER_META: readonly LayerMeta[] = [
  {
    key: "spawns",
    label: "Starting areas",
    hint: "The ten approved spawn boundaries (steel dashed, gold when reserved).",
    swatch: { kind: "dash", color: "#4f8ea3" },
  },
  {
    key: "mine",
    label: "My territory",
    hint: "Regions I own, tinted moss green.",
    swatch: { kind: "rect", color: MINE_TINT },
  },
  {
    key: "others",
    label: "Other rulers",
    hint: "Each rival in their own heraldic tint (listed below).",
    swatch: { kind: "rect", color: "#8a3b3b" },
  },
  {
    key: "capitals",
    label: "Capitals (crowns)",
    hint: "One crown per kingdom, each in that kingdom's own colour; yours is haloed.",
    swatch: { kind: "crown", color: "#ffd166" },
  },
  {
    key: "buildings",
    label: "Buildings",
    hint: "Icons of constructed buildings only (server-confirmed; hover for name + level).",
    swatch: { kind: "icon", color: "var(--color-parchment-200)" },
  },
  {
    key: "armies",
    label: "Armies & garrisons",
    hint: "Standing garrisons and marching hosts (moss = mine, blood = rival).",
    swatch: { kind: "dual-dot", color: "var(--color-moss-400)", alt: "var(--color-blood-400)" },
  },
  {
    key: "scouts",
    label: "Frontier scouts",
    hint: "Your mounted scout and the server-confirmed route it is riding.",
    swatch: { kind: "dot", color: "#a9dce8" },
  },
  {
    key: "marches",
    label: "March routes",
    hint: "Route lines + endpoint markers (gold = mine, blood = incoming).",
    swatch: { kind: "dual-line", color: "var(--color-gold-400)", alt: "var(--color-blood-400)" },
  },
];

export type RulerSwatch = { id: string; name: string; tint: string; isMine: boolean };

/**
 * The rulers that actually own regions in the server's regionmap, each with
 * the SAME tint their territory is painted with. Derived purely from server
 * rows (states + regionmap.players); mine is listed first.
 */
export function rulerSwatches(states: RegionStateMap, view: RegionMapView | null): RulerSwatch[] {
  if (!view) return [];
  const byId = new Map<string, RegionRenderState>();
  for (const st of states.values()) {
    if (st.ownerId) byId.set(st.ownerId, st);
  }
  return [...byId.entries()]
    .map(([id, st]) => ({
      id,
      name: view.players.find((p) => p.id === id)?.displayName ?? "Unknown ruler",
      tint: st.isMine ? MINE_TINT : st.tint,
      isMine: st.isMine,
    }))
    .sort((a, b) => Number(b.isMine) - Number(a.isMine) || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------
// Kingdom crowns — one distinct, stable colour per active kingdom
// ---------------------------------------------------------------------------

/** Curated crown palette: deep, saturated hues that stay readable on the
 *  parchment mosaic (every crown also gets the same dark outline). The gold
 *  used for THIS player's own crown is deliberately not in the palette, so
 *  "mine" can never be mistaken for a rival. */
export const CROWN_PALETTE = [
  "#2f6f9f", // azure
  "#7a4fa0", // violet
  "#b03a48", // crimson
  "#2f8f6b", // emerald
  "#a05a2c", // bronze
  "#4f5fa8", // indigo
  "#a14f74", // rose
  "#2f7f86", // teal
  "#6b7f2f", // olive
  "#8f3f2f", // sienna
  "#3f6f3f", // forest
  "#5f5f8f", // heather
] as const;

/** This player's own crown colour (gold + white halo — rendering only). */
export const MY_CROWN_COLOR = "#ffd166";

export type CrownAssignment = { color: string; variant: number };

/** Stable FNV-1a hash over the server's player id (never names/attributes). */
function crownHash(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/**
 * Assign a crown colour to every ACTIVE kingdom. Deterministic and
 * order-independent: ids are deduped and SORTED before assignment, so a
 * browser refresh or a different rendering order can never repaint a kingdom.
 * Distinct among simultaneously active kingdoms: the hash chooses the starting
 * palette slot and linear probing resolves collisions inside the sorted set.
 * If the palette is ever exhausted (>12 active kingdoms), assignment continues
 * with an incremented `variant` — the crown renders a secondary outline then.
 */
export function crownAssignments(playerIds: readonly string[]): Map<string, CrownAssignment> {
  const ids = [...new Set(playerIds.filter((id) => !!id))].sort();
  const out = new Map<string, CrownAssignment>();
  const usedByVariant: Set<number>[] = [];
  for (const id of ids) {
    let variant = 0;
    for (;;) {
      let used = usedByVariant[variant];
      if (!used) {
        used = new Set<number>();
        usedByVariant[variant] = used;
      }
      if (used.size >= CROWN_PALETTE.length) {
        variant++; // palette exhausted: keep going with an extra visual mark
        continue;
      }
      let idx = crownHash(id) % CROWN_PALETTE.length;
      let guard = 0;
      while (used.has(idx) && guard++ < CROWN_PALETTE.length) idx = (idx + 1) % CROWN_PALETTE.length;
      used.add(idx);
      out.set(id, { color: CROWN_PALETTE[idx]!, variant });
      break;
    }
  }
  return out;
}

export type CrownSwatch = { id: string; name: string; color: string; variant: number; isMine: boolean };

/** Legend rows for the crown colours actually assigned on this map. My own
 *  row uses the same gold the CrownLayer paints (never a palette colour). */
export function crownSwatches(assignments: Map<string, CrownAssignment>, view: RegionMapView | null): CrownSwatch[] {
  if (!view) return [];
  return [...assignments.entries()]
    .map(([id, a]) => {
      const isMine = id === view.myPlayerId;
      return {
        id,
        name: view.players.find((p) => p.id === id)?.displayName ?? "Unknown ruler",
        color: isMine ? MY_CROWN_COLOR : a.color,
        variant: isMine ? 0 : a.variant,
        isMine,
      };
    })
    .sort((a, b) => Number(b.isMine) - Number(a.isMine) || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------
// Constructed buildings (server rows only — no availability, no inference)
// ---------------------------------------------------------------------------

export type RegionBuildings = { regionKey: string; buildings: { type: string; level: number }[] };

/** Regions the server reported AS HAVING constructed buildings, unchanged. */
export function regionsWithBuildings(view: RegionMapView | null | undefined): RegionBuildings[] {
  if (!view) return [];
  return view.regions
    .filter((r) => isRegionKey(r.regionKey) && r.buildings.length > 0)
    .map((r) => ({ regionKey: r.regionKey, buildings: r.buildings.map((b) => ({ type: b.type, level: b.level })) }));
}

// ---------------------------------------------------------------------------
// Spawns (the ten approved starting areas, 13A contract)
// ---------------------------------------------------------------------------

/** The spawn reserved for this ruler, or null. Reserved-ness is server CAS
 *  state from registration — never inferred from geometry. */
export function mySpawnOf(spawns: SpawnView[], myPlayerId: string | null): SpawnView | null {
  if (!myPlayerId) return null;
  return spawns.find((s) => s.reservedBy?.playerId === myPlayerId) ?? null;
}

/**
 * Outline keys per spawn, filtered to ids that exist in the local geometry.
 * The outline is drawn from the server's OWN region ids only — a spawn whose
 * keys are unknown (older artifact) simply renders fewer outline paths; we
 * never substitute approximate or decorative shapes.
 */
export function spawnOutlineKeys(spawns: SpawnView[], knownIds: ReadonlySet<string>): { spawn: SpawnView; keys: string[] }[] {
  return spawns.map((spawn) => ({
    spawn,
    keys: spawn.regionKeys.filter((k) => isRegionKey(k) && knownIds.has(k)),
  }));
}

// ---------------------------------------------------------------------------
// Marches (region-keyed launch; the server validates every rule — 13B)
// ---------------------------------------------------------------------------

export type MarchBody = { fromRegion: string; toRegion: string; kind: "ATTACK" | "MOVE"; units: Record<string, number> };

/**
 * Build a POST /api/attacks body from region keys. Throws on anything that is
 * not a real region id or a positive unit count — the client cannot express a
 * coordinate-based or mixed request through this builder at all.
 */
export function marchBody(input: { fromRegion: string; toRegion: string; kind: "ATTACK" | "MOVE"; units: Record<string, number> }): MarchBody {
  const { fromRegion, toRegion, kind, units } = input;
  if (!isRegionKey(fromRegion)) throw new Error("Invalid origin region.");
  if (!isRegionKey(toRegion)) throw new Error("Invalid target region.");
  if (kind !== "ATTACK" && kind !== "MOVE") throw new Error("Invalid march kind.");
  const clean: Record<string, number> = {};
  for (const [type, count] of Object.entries(units)) {
    if (!Number.isInteger(count) || count < 0) throw new Error(`Invalid unit count for ${type}.`);
    if (count > 0) clean[type] = count;
  }
  if (Object.keys(clean).length === 0) throw new Error("Select at least one unit.");
  return { fromRegion, toRegion, kind, units: clean };
}

/** Clamp free-text unit input against the garrison the server reported. */
export function parseUnitCount(text: string, max: number): number {
  const n = Number.parseInt(text, 10);
  if (!Number.isFinite(n) || Number.isNaN(n)) return 0;
  return Math.min(Math.max(0, n), Math.max(0, Math.floor(max)));
}

// ---------------------------------------------------------------------------
// March rows -> UI-safe view (the synthetic-coordinate guard)
// ---------------------------------------------------------------------------

export type MarchRowView = {
  id: string;
  status: string;
  outgoing: boolean;
  kind: string;
  attacker: string;
  defender: string | null;
  /** Phase 25: stable owner ids (present for own marches) for unit colours. */
  attackerPlayerId?: string;
  defenderPlayerId?: string | null;
  fromRegion: string | null;
  toRegion: string | null;
  /** Server route (region ids, inclusive). Null when the server sent none. */
  route: string[] | null;
  /** ArmyComposition (type -> count) as the server serves it. */
  units: Record<string, number>;
  /** Server clock for the unit interpolation (never a client guess). */
  departsAt: string;
  arrivesAt: string;
  resolvedAt: string | null;
  result: unknown;
};

/**
 * Project a /api/attacks row onto the fields the UI may show. Coordinates
 * (fromX/fromY/toX/toY — synthetic in region worlds) are DROPPED here, the
 * single choke point every consumer goes through.
 */
export function formatMarchRow(row: RegionMarchRow): MarchRowView {
  const route = Array.isArray(row.path) && row.path.every((k) => typeof k === "string" && isRegionKey(k)) ? row.path : null;
  return {
    id: row.id,
    status: row.status,
    outgoing: row.outgoing,
    kind: row.kind,
    attacker: row.attacker,
    defender: row.defender,
    attackerPlayerId: row.attackerPlayerId,
    defenderPlayerId: row.defenderPlayerId,
    fromRegion: row.fromRegion ?? null,
    toRegion: row.toRegion ?? null,
    route,
    units: row.units,
    departsAt: row.departsAt,
    arrivesAt: row.arrivesAt,
    resolvedAt: row.resolvedAt,
    result: row.result,
  };
}

/** Marches the map draws: only rows with BOTH real endpoints. */
export function drawableMarches(rows: RegionMarchRow[]): MarchRowView[] {
  return rows
    .filter((r) => r.status === "MARCHING" && !!r.fromRegion && !!r.toRegion && isRegionKey(r.fromRegion) && isRegionKey(r.toRegion))
    .map(formatMarchRow);
}

/**
 * Polyline points for a server route, or null. Null (draw nothing) when the
 * route is missing, empty, or references a region outside the local geometry —
 * we never fall back to a straight line between endpoints.
 */
export function routePoints(
  route: string[] | null,
  centroidOf: (regionKey: string) => { x: number; y: number } | null,
): number[] | null {
  if (!route || route.length < 2) return null;
  const pts: number[] = [];
  for (const key of route) {
    if (!isRegionKey(key)) return null;
    const c = centroidOf(key);
    if (!c) return null;
    pts.push(c.x, c.y);
  }
  return pts.length >= 4 ? pts : null;
}

// ---------------------------------------------------------------------------
// Phase 25 — private fog, moving units and the frontier scout
// ---------------------------------------------------------------------------

/** Fog is a presentation layer; the server already withheld every hidden
 *  region's gameplay row. Unexplored land is painted as one FULLY OPAQUE
 *  neutral charcoal shape - no biome colour, ownership tint, building, crown
 *  or unit can show through it.
 *
 *  Two draw tiers, chosen by the existing close-detail zoom ratio:
 *  - far (default zoomed-out view): one land silhouette plus the discovered
 *    cutouts. The 7,476-cell mosaic was a 1.7 MB path repainted on every
 *    pan/zoom (measured p95 66 ms; pan 283 ms), while the silhouette is 22 KB
 *    and the surrounding work then runs at display cadence.
 *  - close (ratio >= 4.5): the exact cell mosaic, bounds-culled to the
 *    viewport, so the subtle interior borders stay readable where cells are
 *    large on screen without paying for the whole world.
 */
export const FOG_FILL = "#343434";
export const FOG_STROKE = "#4a4a4a";

/** Fill for a base region path. Hidden geometry keeps its exact id and
 *  shape, but publishes no paint at all: the opaque fog covers it, and the
 *  biome colour must not be readable in the DOM. Blanking the 7,476 hidden
 *  fills/strokes also removes them from every pan/zoom repaint (profiled:
 *  this was the remaining bottleneck once the far fog became a silhouette).
 *  The hidden path keeps `pointer-events: all`, so pressing it still opens
 *  the frontier panel exactly like before. Discovery switches the path back
 *  to its real biome colour. */
export function fillForRegion(
  region: { id: string; color: string },
  hiddenIds: ReadonlySet<string> | null,
): string {
  return hiddenIds?.has(region.id) ? "none" : region.color;
}

function regionIndexOf(key: string): number {
  const n = Number.parseInt(key.slice("region-".length), 10);
  return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER;
}

/** The exact discovered set the server confirmed for this ruler. */
export function discoveredRegionSet(view: RegionMapView | null | undefined): Set<string> {
  if (!view) return new Set();
  return new Set(view.discoveredRegionKeys.filter((key) => isRegionKey(key)));
}

/** Local geometry ids still under fog. Empty until the server has answered:
 *  we never guess a discovery state before the authenticated view arrives. */
export function fogRegionKeys(
  view: RegionMapView | null | undefined,
  knownIds: ReadonlySet<string>,
): string[] {
  if (!view) return [];
  const discovered = discoveredRegionSet(view);
  return [...knownIds]
    .filter((key) => isRegionKey(key) && !discovered.has(key))
    .sort((a, b) => regionIndexOf(a) - regionIndexOf(b));
}

/** Minimal geometry a fog cell needs for viewport culling: its rendered path
 *  and the exact bounds of that path's rings. */
export type FogPathRegion = { d: string; bbox: BBox };

/**
 * Full-detail fog for the visible viewport only.
 *
 * At the close-zoom tier the cell mosaic is worth painting (the borders make
 * each unexplored region readable), but the overlay repaints the fog at 30 Hz
 * while units move. Sending all 7,476 cells through Skia on every frame was
 * measured at ~50 ms p95, so only cells whose exact bounds touch the viewport
 * are emitted. `margin` covers the 0.8 px non-scaling fog stroke; the bounds
 * come from the same rounded rings as `d`, so a visible cell can never be
 * omitted. Hidden base paths publish no fill (see `fillForRegion`), so even a
 * culling mistake could only omit fog colour - never reveal terrain or a unit.
 */
export function viewportFogPath(
  fogKeys: readonly string[],
  regionById: ReadonlyMap<string, FogPathRegion>,
  view: { minX: number; minY: number; maxX: number; maxY: number },
  margin = 2,
): string {
  const x0 = view.minX - margin;
  const y0 = view.minY - margin;
  const x1 = view.maxX + margin;
  const y1 = view.maxY + margin;
  let d = "";
  for (const key of fogKeys) {
    const region = regionById.get(key);
    if (!region) continue;
    const b = region.bbox;
    if (b.maxX < x0 || b.minX > x1 || b.maxY < y0 || b.minY > y1) continue;
    d += region.d;
  }
  return d;
}

export type RoutePointOnMap = {
  x: number;
  y: number;
  segmentIndex: number;
  fromRegion: string;
  toRegion: string;
};

/** 0..1 along the server's depart/arrive window, clamped. */
export function routeProgressAt(departsAt: string, arrivesAt: string, now: number): number {
  const start = Date.parse(departsAt);
  const end = Date.parse(arrivesAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 1;
  return Math.min(1, Math.max(0, (now - start) / (end - start)));
}

/**
 * Position on a server route at `progress` (0 = origin, 1 = target). The route
 * is used exactly as supplied; a missing anchor returns null so the caller
 * draws nothing rather than inventing a shortcut.
 */
export function routePointAt(
  route: string[] | null,
  progress: number,
  centroidOf: (regionKey: string) => { x: number; y: number } | null,
): RoutePointOnMap | null {
  if (!route || route.length < 2) return null;
  const points: { x: number; y: number }[] = [];
  for (const key of route) {
    if (!isRegionKey(key)) return null;
    const c = centroidOf(key);
    if (!c) return null;
    points.push(c);
  }
  const edges = route.length - 1;
  const t = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));
  const along = t * edges;
  const segmentIndex = Math.min(edges - 1, Math.max(0, Math.floor(along)));
  const frac = along - segmentIndex;
  const a = points[segmentIndex]!;
  const b = points[segmentIndex + 1]!;
  return {
    x: a.x + (b.x - a.x) * frac,
    y: a.y + (b.y - a.y) * frac,
    segmentIndex,
    fromRegion: route[segmentIndex]!,
    toRegion: route[segmentIndex + 1]!,
  };
}

/**
 * Travel heading on a server route, in radians (0 = +x/right).
 *
 * The direction is sampled a small distance before and after `progress`. That
 * turns a hard corner into a short, continuous heading transition exactly at
 * the route vertex, so the formation rotates smoothly instead of snapping.
 * The route itself is still used verbatim; no shortcut or extra node exists.
 */
export function routeHeadingAt(
  route: string[] | null,
  progress: number,
  centroidOf: (regionKey: string) => { x: number; y: number } | null,
  turnWindow = 0.02,
): number {
  const t = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));
  const w = Math.min(0.2, Math.max(0, Number.isFinite(turnWindow) ? turnWindow : 0.02));
  const a = routePointAt(route, Math.max(0, t - w), centroidOf);
  const b = routePointAt(route, Math.min(1, t + w), centroidOf);
  if (!a || !b) return 0;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) < 1e-6) {
    const exact = routePointAt(route, t, centroidOf);
    if (!exact) return 0;
    const next = routePointAt(route, Math.min(1, t + Math.max(0.001, w)), centroidOf);
    const prev = routePointAt(route, Math.max(0, t - Math.max(0.001, w)), centroidOf);
    if (!next || !prev) return 0;
    const ddx = next.x - prev.x;
    const ddy = next.y - prev.y;
    return Number.isFinite(ddx) && Number.isFinite(ddy) && Math.hypot(ddx, ddy) >= 1e-6
      ? Math.atan2(ddy, ddx)
      : 0;
  }
  return Math.atan2(dy, dx);
}

/**
 * Split a route into runs that are fully inside known regions. A segment that
 * touches fog is never drawn, so fog literally takes precedence over units.
 */
export function visibleRouteRuns(
  route: string[] | null,
  isVisible: (regionKey: string) => boolean,
  centroidOf: (regionKey: string) => { x: number; y: number } | null,
): number[][] {
  if (!route || route.length < 2) return [];
  const points: { x: number; y: number }[] = [];
  for (const key of route) {
    const c = centroidOf(key);
    if (!c) return [];
    points.push(c);
  }
  const runs: number[][] = [];
  for (let i = 0; i < route.length - 1; i++) {
    if (!isVisible(route[i]!) || !isVisible(route[i + 1]!)) continue;
    const a = points[i]!;
    const b = points[i + 1]!;
    const last = runs[runs.length - 1];
    if (last && last[last.length - 2] === a.x && last[last.length - 1] === a.y) last.push(b.x, b.y);
    else runs.push([a.x, a.y, b.x, b.y]);
  }
  return runs;
}

export type ScoutMapMarker = {
  regionKey: string;
  x: number;
  y: number;
  status: string;
  /** True only while the authoritative mission is still en route. */
  moving: boolean;
  /** Limb animation flag: false at the destination, surveying or idle. */
  walking: boolean;
  /** Smoothed map-space travel heading (radians; 0 = right). */
  heading: number;
  /** 0..1 along the server depart/arrive window. */
  progress: number;
  visible: boolean;
};

/**
 * The ruler's persisted scout on the map. During MOVING it rides the server
 * route using the authoritative depart/arrive timestamps; while DISCOVERING
 * it sits on the server's target region. An IDLE scout is a real unit only
 * after it has left its Scout HQ: at HQ it is represented by the building
 * alone, which fixes the Phase 27 bug where a newly built HQ instantly showed
 * a "dispatched" scout. An idle scout parked away from HQ (completed mission
 * or cancelled at a forward origin) stays visible as a stationary unit.
 * `visible` is false whenever the unit is inside fog, which makes the renderer
 * omit it entirely.
 */
export function scoutMapMarker(
  view: RegionScoutView | null | undefined,
  anchors: ReadonlyMap<string, { x: number; y: number }>,
  now: number,
  isVisible: (regionKey: string) => boolean,
): ScoutMapMarker | null {
  if (!view?.scout) return null;
  const mission = view.mission;
  if (
    mission &&
    (mission.status === "MOVING" || mission.status === "DISCOVERING" || mission.status === "RETURNING")
  ) {
    if (mission.status === "DISCOVERING") {
      const p = anchors.get(mission.targetRegionKey);
      if (!p) return null;
      return {
        regionKey: mission.targetRegionKey,
        x: p.x,
        y: p.y,
        status: mission.status,
        moving: false,
        walking: false,
        heading: 0,
        progress: 1,
        visible: isVisible(mission.targetRegionKey),
      };
    }
    // Phase 28.1: a returning scout starts at the fraction of the new route it
    // had already covered when recall was accepted. MOVING missions have 0.
    const start = Number.isFinite(mission.startFraction)
      ? Math.min(1, Math.max(0, mission.startFraction))
      : 0;
    const progress = start + routeProgressAt(mission.departsAt, mission.arrivesAt, now) * (1 - start);
    const p = routePointAt(mission.route, progress, (key) => anchors.get(key) ?? null);
    if (!p) return null;
    return {
      regionKey: p.toRegion,
      x: p.x,
      y: p.y,
      status: mission.status,
      moving: progress < 1,
      walking: progress < 1,
      heading: routeHeadingAt(mission.route, progress, (key) => anchors.get(key) ?? null),
      progress,
      visible: isVisible(p.fromRegion) && isVisible(p.toRegion),
    };
  }
  const key = view.scout.regionKey;
  // A scout sitting in its own HQ region has never been dispatched (or was
  // recalled there): show the Scout HQ building, not a phantom field unit.
  if (view.hq?.regionKey === key) return null;
  const p = anchors.get(key);
  if (!p) return null;
  return {
    regionKey: key,
    x: p.x,
    y: p.y,
    status: view.scout.status,
    moving: false,
    walking: false,
    heading: 0,
    progress: 0,
    visible: isVisible(key),
  };
}

export type MovingMarchMarker = {
  id: string;
  x: number;
  y: number;
  outgoing: boolean;
  kind: string;
  strength: number;
  /** Stable attacker id (server-owned) used to pick the owner colour. */
  ownerPlayerId: string | null;
  fromRegion: string;
  toRegion: string;
  segmentIndex: number;
  /** Smoothed map-space travel heading (radians; 0 = right). */
  heading: number;
  /** 0..1 along the server depart/arrive window. */
  progress: number;
  /** True only while the authoritative clock is still before arrival. */
  marching: boolean;
};

/** Active march rows -> moving unit markers (server route + clock only).
 *
 * Recall fix: an outgoing march starts from a STATIONARY marker that is offset
 * a constant screen-space distance from its region anchor. Drawing the moving
 * marker on the raw anchor made the host jump ~34 px at launch and again at
 * arrival. When the caller supplies `unitsPerPx`, the same screen-space offset
 * is blended out over the first 700 ms and blended back over the final 700 ms,
 * so the figure visibly hands off to/from the stationary slot instead of
 * teleporting. No world position, route or timing changes. */
export function movingMarchMarkers(
  rows: MarchRowView[],
  anchors: ReadonlyMap<string, { x: number; y: number }>,
  now: number,
  isVisible: (regionKey: string) => boolean,
  unitsPerPx?: number,
  markerScale = 1,
): MovingMarchMarker[] {
  const markScale = Number.isFinite(markerScale) && markerScale > 0 ? markerScale : 1;
  const handoff =
    typeof unitsPerPx === "number" && Number.isFinite(unitsPerPx) && unitsPerPx > 0
      ? screenSpaceScale(unitsPerPx, markScale)
      : null;
  return rows
    .flatMap((row) => {
      if (!row.route || row.route.length < 2) return [];
      const progress = routeProgressAt(row.departsAt, row.arrivesAt, now);
      const anchorOf = (key: string) => anchors.get(key) ?? null;
      const p = routePointAt(row.route, progress, anchorOf);
      if (!p) return [];
      if (!isVisible(p.fromRegion) || !isVisible(p.toRegion)) return [];
      const strength = Object.values(row.units).reduce(
        (sum, count) => sum + (Number.isFinite(count) && count > 0 ? count : 0),
        0,
      );
      let offX = 0;
      let offY = 0;
      if (handoff !== null && row.outgoing) {
        const start = Date.parse(row.departsAt);
        const end = Date.parse(row.arrivesAt);
        let weight = 0;
        if (Number.isFinite(start)) weight = Math.max(weight, 1 - (now - start) / MARCH_HANDOFF_MS);
        if (Number.isFinite(end)) weight = Math.max(weight, 1 - (end - now) / MARCH_HANDOFF_MS);
        weight = Math.min(1, Math.max(0, weight));
        offX = handoff * STATIONARY_ARMY_OFFSET_X_PX * weight;
        offY = handoff * STATIONARY_ARMY_OFFSET_Y_PX * weight;
      }
      return [{
        id: row.id,
        x: p.x + offX,
        y: p.y + offY,
        outgoing: row.outgoing,
        kind: row.kind,
        strength,
        ownerPlayerId: row.attackerPlayerId ?? null,
        fromRegion: p.fromRegion,
        toRegion: p.toRegion,
        segmentIndex: p.segmentIndex,
        heading: routeHeadingAt(row.route, progress, anchorOf),
        progress,
        marching: progress < 1,
      }];
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Phase 28 — stationary armies on discovered regions.
 *
 * The old static `ArmyLayer` dot (the unexplained green circle above a crown)
 * is replaced by these screen-space markers. They are offset a constant number
 * of CSS pixels from the region anchor so the capital crown stays readable at
 * every zoom; the offset is converted through the same live `unitsPerPx` scale
 * as the figures. Fog-filtered rows never reach the renderer.
 */
export type StationaryArmyMarker = {
  id: string;
  playerId: string;
  regionKey: string;
  strength: number;
  /** Screen-space offset world position (still inside the region). */
  x: number;
  y: number;
  mine: boolean;
};

/**
 * Phase 28.1 overlap fix: the own-crown halo reaches 14.2 CSS px from the
 * anchor at the `full` tier and the band formation is ~24.4 px wide, so a
 * 16 px offset cut through the crown's right point at fit and at max zoom.
 * 32 px clears both boxes with a visible gap at every detail tier while still
 * keeping the unit anchored to its region at working zoom levels.
 */
export const STATIONARY_ARMY_OFFSET_X_PX = 32;
export const STATIONARY_ARMY_OFFSET_Y_PX = 12;
/** Recall fix: launch/arrival handoff window for the screen-space offset. */
export const MARCH_HANDOFF_MS = 700;

export function stationaryArmyMarkers(
  rows: ReadonlyArray<{ id: string; playerId: string; regionKey: string; strength: number }>,
  anchors: ReadonlyMap<string, { x: number; y: number }>,
  isVisible: (regionKey: string) => boolean,
  unitsPerPx: number,
  myPlayerId: string | null,
  excludedArmyIds: ReadonlySet<string> = new Set(),
  markerScale = 1,
): StationaryArmyMarker[] {
  const markScale = Number.isFinite(markerScale) && markerScale > 0 ? markerScale : 1;
  const offX = screenSpaceScale(unitsPerPx, STATIONARY_ARMY_OFFSET_X_PX * markScale);
  const offY = screenSpaceScale(unitsPerPx, STATIONARY_ARMY_OFFSET_Y_PX * markScale);
  return rows
    .flatMap((a) => {
      if (!isRegionKey(a.regionKey) || !isVisible(a.regionKey) || excludedArmyIds.has(a.id)) return [];
      const c = anchors.get(a.regionKey);
      if (!c) return [];
      return [{
        id: a.id,
        playerId: a.playerId,
        regionKey: a.regionKey,
        strength: Number.isFinite(a.strength) && a.strength > 0 ? a.strength : 0,
        x: c.x + offX,
        y: c.y + offY,
        mine: a.playerId === myPlayerId,
      }];
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** A unit the map may select by a click (own scout / own army). */
export type UnitHitTarget = {
  kind: "scout" | "army";
  id: string;
  mode: "scout" | "stationary" | "marching";
  regionKey: string;
  x: number;
  y: number;
};

/**
 * Nearest selectable unit within a world-space radius, or null. The radius is
 * supplied by the page as `unitsPerPx * 24`, so the click target stays the same
 * physical size at every zoom (the same rule as the figures themselves).
 */
export function nearestUnitHit(
  targets: ReadonlyArray<UnitHitTarget>,
  worldX: number,
  worldY: number,
  radiusWorld: number,
): UnitHitTarget | null {
  if (!Number.isFinite(worldX) || !Number.isFinite(worldY)) return null;
  // A non-positive radius means "no click target": the region press wins
  // instead of a zero-distance unit hit.
  if (!Number.isFinite(radiusWorld) || radiusWorld <= 0) return null;
  const radius = radiusWorld;
  let best: UnitHitTarget | null = null;
  let bestDistance = Infinity;
  for (const t of targets) {
    if (!Number.isFinite(t.x) || !Number.isFinite(t.y)) continue;
    const d = Math.hypot(t.x - worldX, t.y - worldY);
    if (d > radius || d >= bestDistance) continue;
    best = t;
    bestDistance = d;
  }
  return best;
}

// ---------------------------------------------------------------------------
// World isolation / error copy (server codes -> honest, non-fallback text)
// ---------------------------------------------------------------------------

export type WorldBanner = { tone: "warning" | "error"; message: string };

/** Map a server error code to the map's banner copy. Returns null for codes
 *  the map handles inline (they surface in the selection panel instead). */
export function errorBannerFor(error: ApiError | null): WorldBanner | null {
  if (!error) return null;
  switch (error.code) {
    case "NOT_AVAILABLE_IN_WORLD":
      return { tone: "error", message: "That action belongs to the grid world and is refused on the region map." };
    case "NO_REGION_WORLD":
      return { tone: "error", message: "Your realm is not in the region world — this map cannot act for it." };
    case "NO_ROUTE":
      return { tone: "warning", message: "No march route connects those regions." };
    case "SPAWNS_FULL":
      return { tone: "warning", message: "All 10 starting areas are occupied." };
    case "NOT_FOUND":
      return { tone: "warning", message: "That region no longer exists on the server." };
    case "CAPITAL_IMMUNE":
      return { tone: "warning", message: "Capitals cannot be conquered." };
    case "PROTECTED":
      return { tone: "warning", message: "That ruler is still under new-player protection." };
    case "INSUFFICIENT_UNITS":
      return { tone: "warning", message: "Not enough units in the garrison." };
    default:
      return null; // panel-level errors (costs, slots…) show the server message verbatim
  }
}

/** The banner for a ruler whose own world is NOT the region world. Explicit
 *  (with a manual link target) — never a silent fallback to the grid map. */
export function gridWorldBanner(): WorldBanner {
  return {
    tone: "warning",
    message: "Your realm lives in the legacy grid world. This is the Version B region map — gameplay here is refused for your ruler.",
  };
}
