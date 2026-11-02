import { describe, expect, it } from "vitest";
import type { RegionMapView, RegionScoutView, SpawnView } from "@the-realm/shared";
import {
  buildRegionStates,
  crownAssignments,
  crownSwatches,
  discoveredRegionSet,
  drawableMarches,
  errorBannerFor,
  fogRegionKeys,
  gridWorldBanner,
  isRegionKey,
  isSyntheticCoord,
  marchBody,
  movingMarchMarkers,
  mySpawnOf,
  overpaint,
  parseUnitCount,
  routeHeadingAt,
  routePointAt,
  routePoints,
  routeProgressAt,
  scoutMapMarker,
  spawnOutlineKeys,
  stationaryArmyMarkers,
  viewportFogPath,
  nearestUnitHit,
  MARCH_HANDOFF_MS,
  STATIONARY_ARMY_OFFSET_X_PX,
  STATIONARY_ARMY_OFFSET_Y_PX,
  SYNTHETIC_X_MIN,
  tintFor,
  formatMarchRow,
  visibleRouteRuns,
  withLayerFlag,
  DEFAULT_LAYERS,
  LAYER_KEYS,
  LAYER_META,
  MINE_TINT,
  OWNER_TINTS,
  rulerSwatches,
  regionsWithBuildings,
  CROWN_PALETTE,
  MY_CROWN_COLOR,
} from "./regionWorld";
import type { ApiError, RegionMarchRow } from "./regionWorldApi";

/**
 * Map Phase 13C tests — the pure logic between server views and the render
 * layer. Two invariants are the point of this file:
 *  1. synthetic coordinates (x = 100000 + N) can never leak into anything the
 *     UI consumes, and
 *  2. a march route is drawn only from a server-supplied route.
 * Plus this task's layer-toggle suite: flags are presentation-only and each
 * one is independent of all the others.
 */

const REGIONMapView: RegionMapView = {
  world: { name: "main-b", kind: "region", regionCount: 7482 },
  myPlayerId: "p1",
  players: [
    { id: "p1", displayName: "Me" },
    { id: "p2", displayName: "Rival" },
  ],
  regions: [
    { regionKey: "region-0", ownerId: "p1", isCapital: true, buildings: [], landmark: null },
    { regionKey: "region-1", ownerId: "p1", isCapital: false, buildings: [], landmark: null },
    { regionKey: "region-2", ownerId: "p2", isCapital: true, buildings: [], landmark: null },
    { regionKey: "region-3", ownerId: null, isCapital: false, buildings: [], landmark: null },
  ],
  armies: [{ id: "army-1", playerId: "p1", regionKey: "region-0", strength: 42 }],
  discoveredRegionKeys: ["region-0", "region-1", "region-2", "region-3"],
};

const SPAWNS: SpawnView[] = [
  {
    index: 0,
    name: "Northwatch",
    center: { x: 10, y: 20 },
    radius: 2,
    castleRegionKey: "region-0",
    regionKeys: ["region-0", "region-1", "region-9", "unknown-9"],
    reservedBy: { playerId: "p1", displayName: "Me" },
  },
  {
    index: 1,
    name: "Free reach",
    center: { x: 30, y: 40 },
    radius: 2,
    castleRegionKey: "region-500",
    regionKeys: ["region-500"],
    reservedBy: null,
  },
];

function marchRow(over: Partial<RegionMarchRow> = {}): RegionMarchRow {
  return {
    id: "a1",
    outgoing: true,
    kind: "ATTACK",
    attacker: "Me",
    defender: "Rival",
    fromRegion: "region-1",
    toRegion: "region-2",
    units: { militia: 15 },
    path: ["region-1", "region-2"],
    distanceTiles: 1,
    speed: 1,
    status: "MARCHING",
    departsAt: "2026-10-17T00:00:00.000Z",
    arrivesAt: "2026-10-17T01:00:00.000Z",
    resolvedAt: null,
    result: null,
    ...over,
  } as RegionMarchRow;
}

const apiErr = (code: string) => ({ code, message: "server says", status: 409 }) as ApiError;

describe("region key + synthetic coordinate guards", () => {
  it("accepts only real region ids", () => {
    expect(isRegionKey("region-0")).toBe(true);
    expect(isRegionKey("region-7481")).toBe(true);
    expect(isRegionKey("region-")).toBe(false);
    expect(isRegionKey("tile-1")).toBe(false);
    expect(isRegionKey("100000")).toBe(false);
  });

  it("names the synthetic band the server stores internally", () => {
    expect(SYNTHETIC_X_MIN).toBe(100000);
    expect(isSyntheticCoord(100000)).toBe(true);
    expect(isSyntheticCoord(107481)).toBe(true);
    expect(isSyntheticCoord(7481)).toBe(false);
    expect(isSyntheticCoord(12.5)).toBe(false);
  });
});

describe("ownership derivation", () => {
  it("maps server rows to render state (mine, capital, rival, neutral)", () => {
    const states = buildRegionStates(REGIONMapView);
    expect(states.get("region-0")).toMatchObject({ ownerId: "p1", isCapital: true, isMine: true });
    expect(states.get("region-2")).toMatchObject({ ownerId: "p2", isCapital: true, isMine: false });
    expect(states.get("region-3")).toMatchObject({ ownerId: null, isCapital: false, isMine: false });
    expect(states.size).toBe(4);
  });

  it("refuses keys that are not real region ids", () => {
    const bad = {
      ...REGIONMapView,
      regions: [{ regionKey: "42,0", ownerId: "p1", isCapital: false, buildings: [], landmark: null }],
    } as RegionMapView;
    expect(buildRegionStates(bad).size).toBe(0);
  });

  it("gives every player a stable tint", () => {
    expect(tintFor("p1")).toBe(tintFor("p1"));
    expect(tintFor("p1")).not.toBe(tintFor("p2"));
  });

  it("overpaints toward the tint and leaves unknown colors alone", () => {
    expect(overpaint("#000000", "#ffffff", 0)).toBe("#000000");
    expect(overpaint("#000000", "#ffffff", 1)).toBe("#ffffff");
    expect(overpaint("#zzzzzz", "#ffffff", 0.5)).toBe("#zzzzzz");
    const half = overpaint("#000000", "#ff0000", 0.5);
    expect(half).toBe("#800000");
  });
});

describe("spawns", () => {
  it("finds MY spawn only through the server's reservation row", () => {
    expect(mySpawnOf(SPAWNS, "p1")?.index).toBe(0);
    expect(mySpawnOf(SPAWNS, "p2")).toBeNull();
    expect(mySpawnOf(SPAWNS, null)).toBeNull();
  });

  it("keeps only real, locally-known region ids in outlines", () => {
    const known = new Set(["region-0", "region-1", "region-9"]);
    const areas = spawnOutlineKeys(SPAWNS, known);
    expect(areas[0].keys).toEqual(["region-0", "region-1", "region-9"]);
    expect(areas[1].keys).toEqual([]); // region-500 is outside this geometry: dropped, not invented
  });
});

describe("march body builder", () => {
  it("builds a region-only body", () => {
    expect(marchBody({ fromRegion: "region-1", toRegion: "region-2", kind: "ATTACK", units: { militia: 5 } })).toEqual({
      fromRegion: "region-1",
      toRegion: "region-2",
      kind: "ATTACK",
      units: { militia: 5 },
    });
  });

  it("refuses anything but real region keys and valid counts", () => {
    expect(() => marchBody({ fromRegion: "100000,0", toRegion: "region-2", kind: "ATTACK", units: { militia: 5 } })).toThrow();
    expect(() => marchBody({ fromRegion: "region-1", toRegion: "3,4", kind: "ATTACK", units: { militia: 5 } })).toThrow();
    expect(() => marchBody({ fromRegion: "region-1", toRegion: "region-2", kind: "ATTACK", units: {} })).toThrow();
    expect(() => marchBody({ fromRegion: "region-1", toRegion: "region-2", kind: "ATTACK", units: { militia: -1 } })).toThrow();
    expect(() =>
      marchBody({ fromRegion: "region-1", toRegion: "region-2", kind: "TAKE" as "ATTACK", units: { militia: 1 } }),
    ).toThrow();
  });

  it("drops zero-count units and clamps input", () => {
    expect(marchBody({ fromRegion: "region-1", toRegion: "region-2", kind: "MOVE", units: { militia: 5, archer: 0 } }).units).toEqual({
      militia: 5,
    });
    expect(parseUnitCount("7", 3)).toBe(3);
    expect(parseUnitCount("-2", 3)).toBe(0);
    expect(parseUnitCount("abc", 3)).toBe(0);
  });
});

describe("march rows (the synthetic-coordinate choke point)", () => {
  it("passes region ids through and drops every coordinate field", () => {
    const view = formatMarchRow(
      marchRow({ fromX: 100001, fromY: 0, toX: 100002, toY: 0 } as Partial<RegionMarchRow>),
    );
    expect(view.fromRegion).toBe("region-1");
    expect(view.toRegion).toBe("region-2");
    expect(view.route).toEqual(["region-1", "region-2"]);
    expect(JSON.stringify(view)).not.toContain("100000");
    expect("fromX" in view).toBe(false);
  });

  it("treats a coordinate-shaped path as no route at all", () => {
    const view = formatMarchRow(marchRow({ path: [{ x: 1, y: 2 }] as unknown as string[] }));
    expect(view.route).toBeNull();
  });

  it("draws only MARCHING rows with both endpoints", () => {
    const rows = [
      marchRow(),
      marchRow({ id: "a2", status: "RESOLVED" }),
      marchRow({ id: "a3", toRegion: undefined as unknown as string }),
    ];
    const drawn = drawableMarches(rows);
    expect(drawn.map((m) => m.id)).toEqual(["a1"]);
  });
});

describe("route rendering", () => {
  const centroids: Record<string, { x: number; y: number }> = {
    "region-1": { x: 100, y: 200 },
    "region-2": { x: 300, y: 400 },
    "region-3": { x: 500, y: 600 },
  };
  const centroidOf = (k: string) => centroids[k] ?? null;

  it("builds a polyline from a server route", () => {
    expect(routePoints(["region-1", "region-2", "region-3"], centroidOf)).toEqual([100, 200, 300, 400, 500, 600]);
  });

  it("returns null (draw nothing) when the route is missing or unresolved", () => {
    expect(routePoints(null, centroidOf)).toBeNull();
    expect(routePoints([], centroidOf)).toBeNull();
    expect(routePoints(["region-1", "region-9999"], centroidOf)).toBeNull();
    expect(routePoints(["region-1", "100001,0" as string], centroidOf)).toBeNull();
  });
});

describe("error copy", () => {
  it("maps the world-isolation codes to explicit banners", () => {
    expect(errorBannerFor(apiErr("NOT_AVAILABLE_IN_WORLD"))?.message).toMatch(/grid world/);
    expect(errorBannerFor(apiErr("NO_REGION_WORLD"))?.message).toMatch(/not in the region world/);
    expect(errorBannerFor(apiErr("NO_ROUTE"))?.message).toMatch(/No march route/);
    expect(errorBannerFor(apiErr("SPAWNS_FULL"))?.message).toMatch(/starting areas/);
    expect(errorBannerFor(apiErr("INSUFFICIENT"))).toBeNull(); // inline panel error instead
    expect(errorBannerFor(null)).toBeNull();
  });

  it("grid rulers get an explicit notice, never a silent fallback", () => {
    expect(gridWorldBanner().tone).toBe("warning");
    expect(gridWorldBanner().message).toMatch(/legacy grid world/);
  });
});

// ---------------------------------------------------------------------------
// This task — independent map-layer toggles (presentation only)
// ---------------------------------------------------------------------------

describe("map layer toggles", () => {
  it("exposes exactly the eight supported layers, all visible by default, all in the legend", () => {
    expect(LAYER_KEYS).toEqual(["spawns", "mine", "others", "capitals", "buildings", "armies", "scouts", "marches"]);
    expect(DEFAULT_LAYERS).toEqual({
      spawns: true,
      mine: true,
      others: true,
      capitals: true,
      buildings: true,
      armies: true,
      scouts: true,
      marches: true,
    });
    expect(LAYER_META.map((m) => m.key)).toEqual([...LAYER_KEYS]);
    expect(new Set(LAYER_META.map((m) => m.label)).size).toBe(LAYER_META.length);
    for (const m of LAYER_META) {
      expect(m.swatch).toBeTruthy();
      expect(m.hint.length).toBeGreaterThan(0);
    }
  });

  it("keeps the new scout layer independent of armies and marches", () => {
    const off = withLayerFlag(DEFAULT_LAYERS, "scouts", false);
    expect(off.scouts).toBe(false);
    expect(off.armies && off.marches && off.capitals && off.buildings).toBe(true);
    const armiesOff = withLayerFlag(DEFAULT_LAYERS, "armies", false);
    expect(armiesOff.scouts).toBe(true);
    const marchesOff = withLayerFlag(DEFAULT_LAYERS, "marches", false);
    expect(marchesOff.scouts).toBe(true);
  });

  it("toggling one layer leaves every other layer untouched (immutable)", () => {
    const onlySpawnsOff = withLayerFlag(DEFAULT_LAYERS, "spawns", false);
    expect(onlySpawnsOff).toEqual({ ...DEFAULT_LAYERS, spawns: false });
    for (const k of LAYER_KEYS) {
      if (k === "spawns") continue;
      expect(onlySpawnsOff[k]).toBe(true);
    }
    expect(DEFAULT_LAYERS.spawns).toBe(true); // the input object is never mutated

    const twoOff = withLayerFlag(withLayerFlag(DEFAULT_LAYERS, "armies", false), "capitals", false);
    expect(twoOff).toEqual({ ...DEFAULT_LAYERS, armies: false, capitals: false });
    expect(twoOff.mine && twoOff.others && twoOff.spawns && twoOff.marches).toBe(true);

    const backOn = withLayerFlag(onlySpawnsOff, "spawns", true);
    expect(backOn).toEqual(DEFAULT_LAYERS);
  });

  it("paints my territory with the fixed legend tint, rivals with their heraldry", () => {
    const states = buildRegionStates(REGIONMapView);
    expect(states.get("region-0")!.tint).toBe(MINE_TINT); // mine (region-0 belongs to p1)
    expect(states.get("region-1")!.tint).toBe(MINE_TINT); // mine too
    expect(states.get("region-2")!.tint).toBe(tintFor("p2")); // rival keeps their stable tint
    expect(states.get("region-3")!.tint).toBe("#5a5a5a"); // unclaimed stays neutral
    expect(MINE_TINT).toMatch(/^#[0-9a-fA-F]{6}$/);
    // The mine colour is outside the heraldic palette, so NO rival's hash can
    // ever paint their territory in my colour.
    for (const t of OWNER_TINTS) expect(MINE_TINT).not.toBe(t);
    expect(MINE_TINT).not.toBe(tintFor("p2"));
  });

  it("lists owning rulers with the exact tint their territory uses, mine first", () => {
    const states = buildRegionStates(REGIONMapView);
    const swatches = rulerSwatches(states, REGIONMapView);
    expect(swatches.map((s) => s.name)).toEqual(["Me", "Rival"]);
    expect(swatches[0]).toMatchObject({ id: "p1", isMine: true, tint: MINE_TINT });
    expect(swatches[1]).toMatchObject({ id: "p2", isMine: false, tint: tintFor("p2") });
    expect(rulerSwatches(states, null)).toEqual([]);

    // An owner missing from the server's player list is named honestly, never
    // invented: same rules, fallback label only.
    const orphan = {
      ...REGIONMapView,
      regions: [{ regionKey: "region-5", ownerId: "ghost", isCapital: false, buildings: [], landmark: null }],
    } as RegionMapView;
    expect(rulerSwatches(buildRegionStates(orphan), orphan)).toEqual([
      { id: "ghost", name: "Unknown ruler", tint: tintFor("ghost"), isMine: false },
    ]);
  });
});

// ---------------------------------------------------------------------------
// This task — kingdom crowns + constructed buildings (server rows only)
// ---------------------------------------------------------------------------

describe("kingdom crown colours", () => {
  it("assigns a distinct palette colour to every active kingdom, deterministically", () => {
    const ids = Array.from({ length: 9 }, (_, i) => `player-${i}`);
    const a = crownAssignments(ids);
    expect(a.size).toBe(9);
    const colors = [...a.values()].map((v) => v.color);
    expect(new Set(colors).size).toBe(9); // no two active kingdoms share a colour
    for (const c of colors) expect(CROWN_PALETTE as readonly string[]).toContain(c);

    // A refresh re-runs the same pure function: identical colours.
    const b = crownAssignments(ids);
    expect([...b.entries()]).toEqual([...a.entries()]);
  });

  it("is order-independent, so rendering order can never repaint a kingdom", () => {
    const base = crownAssignments(["p-c", "p-a", "p-b", "p-d"]);
    for (const shuffled of [["p-d", "p-b", "p-a", "p-c"], ["p-a", "p-d", "p-c", "p-b"]]) {
      expect([...crownAssignments(shuffled).entries()]).toEqual([...base.entries()]);
    }
    // Duplicate ids and empty ids never consume extra colours.
    expect(crownAssignments(["p-a", "p-a", ""])).toEqual(crownAssignments(["p-a"]));
  });

  it("uses every palette slot before reusing one, then marks the reuse with a variant", () => {
    const big = Array.from({ length: CROWN_PALETTE.length + 3 }, (_, i) => `kingdom-${i}`);
    const a = crownAssignments(big);
    const primary = [...a.values()].filter((v) => v.variant === 0);
    expect(primary.length).toBe(CROWN_PALETTE.length);
    expect(new Set(primary.map((v) => v.color)).size).toBe(CROWN_PALETTE.length);
    const extra = [...a.values()].filter((v) => v.variant > 0);
    expect(extra.length).toBe(3); // palette exhaustion -> secondary visual mark
    expect(extra.every((v) => v.variant === 1)).toBe(true);
  });

  it("lists the same crown colours the map paints, mine first in the dedicated gold", () => {
    const states = buildRegionStates(REGIONMapView);
    const ownerIds = [...states.values()].flatMap((s) => (s.ownerId ? [s.ownerId] : []));
    const assignments = crownAssignments(ownerIds);
    const swatches = crownSwatches(assignments, REGIONMapView);
    expect(swatches.map((s) => s.name)).toEqual(["Me", "Rival"]);
    expect(swatches[0]).toMatchObject({ id: "p1", isMine: true, color: MY_CROWN_COLOR });
    expect(swatches[1]).toMatchObject({ id: "p2", isMine: false, color: assignments.get("p2")!.color });
    // My gold is deliberately outside the rival palette.
    expect(CROWN_PALETTE as readonly string[]).not.toContain(MY_CROWN_COLOR);
    expect(crownSwatches(assignments, null)).toEqual([]);
  });
});

describe("constructed buildings from the regionmap", () => {
  const withBuildings: RegionMapView = {
    ...REGIONMapView,
    regions: [
      ...REGIONMapView.regions,
      {
        regionKey: "region-9",
        ownerId: "p1",
        isCapital: false,
        buildings: [
          { type: "farm", level: 2 },
          { type: "mine", level: 1 },
        ],
        landmark: null,
      },
    ],
  };

  it("returns only regions the server listed with buildings, exactly as given", () => {
    expect(regionsWithBuildings(withBuildings)).toEqual([
      { regionKey: "region-9", buildings: [{ type: "farm", level: 2 }, { type: "mine", level: 1 }] },
    ]);
    // Regions with zero buildings never appear -> they can never draw an icon.
    expect(regionsWithBuildings(REGIONMapView)).toEqual([]);
    expect(regionsWithBuildings(null)).toEqual([]);
    expect(regionsWithBuildings(undefined)).toEqual([]);
  });

  it("carries buildings into render state without inventing any", () => {
    const states = buildRegionStates(withBuildings);
    expect(states.get("region-9")!.buildings).toEqual([
      { type: "farm", level: 2 },
      { type: "mine", level: 1 },
    ]);
    expect(states.get("region-0")!.buildings).toEqual([]);
    expect(states.get("region-3")!.buildings).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Phase 25 — fog, moving units, scout & march interpolation
// ---------------------------------------------------------------------------

const T0 = Date.parse("2026-10-26T12:00:00.000Z");
const T1 = Date.parse("2026-10-26T12:01:00.000Z");
const ANCHORS = new Map([
  ["region-1", { x: 0, y: 0 }],
  ["region-2", { x: 100, y: 0 }],
  ["region-3", { x: 100, y: 100 }],
  ["region-4", { x: 200, y: 100 }],
]);
const allVisible = () => true;

function scoutView(over: Partial<RegionScoutView> = {}): RegionScoutView {
  return {
    hq: { regionKey: "region-1", level: 1 },
    scout: { regionKey: "region-1", status: "IDLE" },
    mission: null,
    discoveredRegionKeys: ["region-1", "region-2"],
    candidates: [{ targetRegionKey: "region-2", steps: 1, fromRegionKey: "region-1" }],
    canLaunch: true,
    reason: null,
    recall: {
      previousRegionKey: null,
      canReturnToPrevious: false,
      previousReason: "No previous region is recorded for this scout.",
      canReturnToHq: false,
      hqReason: "The scout is already at the Scout camp.",
      returningTo: null,
    },
    ...over,
  };
}

describe("Phase 25 fog set", () => {
  const view: RegionMapView = {
    ...REGIONMapView,
    discoveredRegionKeys: ["region-0", "region-1", "region-2"],
  };

  it("accepts only the server-confirmed discovered ids", () => {
    expect([...discoveredRegionSet(view)].sort()).toEqual(["region-0", "region-1", "region-2"]);
    expect(discoveredRegionSet(null).size).toBe(0);
    const bad = { ...view, discoveredRegionKeys: ["region-0", "100001,0", "region-"] } as RegionMapView;
    expect([...discoveredRegionSet(bad)]).toEqual(["region-0"]);
  });

  it("fogs exactly the known geometry the server did not confirm, in map order", () => {
    const known = new Set(["region-0", "region-1", "region-2", "region-3", "region-4", "spawn-1"]);
    expect(fogRegionKeys(view, known)).toEqual(["region-3", "region-4"]);
    // Before the authenticated view arrives we never guess (no black map flash).
    expect(fogRegionKeys(null, known)).toEqual([]);
    expect(fogRegionKeys(undefined, known)).toEqual([]);
  });

  it("keeps discovery player-specific: another ruler's confirmed set never reveals my fog", () => {
    const known = new Set(["region-0", "region-1", "region-2"]);
    const playerA = { ...view, discoveredRegionKeys: ["region-0"] };
    const playerB = { ...view, discoveredRegionKeys: ["region-0", "region-1"] };
    expect(fogRegionKeys(playerA, known)).toEqual(["region-1", "region-2"]);
    expect(fogRegionKeys(playerB, known)).toEqual(["region-2"]);
  });
});

describe("fog viewport culling (close-zoom tier)", () => {
  const regions = new Map([
    ["region-1", { d: "M0 0L10 0L10 10Z", bbox: { minX: 0, minY: 0, maxX: 10, maxY: 10 } }],
    ["region-2", { d: "M100 100L110 100L110 110Z", bbox: { minX: 100, minY: 100, maxX: 110, maxY: 110 } }],
    ["region-3", { d: "M195 0L205 0L205 10Z", bbox: { minX: 195, minY: 0, maxX: 205, maxY: 10 } }],
  ]);
  const viewport = { minX: 0, minY: 0, maxX: 100, maxY: 100 };

  it("emits only cells whose exact bounds touch the viewport", () => {
    expect(viewportFogPath(["region-1", "region-2"], regions, viewport)).toBe(
      "M0 0L10 0L10 10ZM100 100L110 100L110 110Z",
    );
    // The 100..110 cell only touches the max edge; the 2 px margin (to cover
    // the non-scaling fog stroke) keeps it so a half-visible cell never pops.
    expect(viewportFogPath(["region-2"], regions, viewport)).toBe("M100 100L110 100L110 110Z");
    // A far cell is omitted entirely, and the margin is what keeps a cell
    // whose geometry ends just outside the viewport.
    expect(viewportFogPath(["region-2"], regions, { ...viewport, maxX: 90 })).toBe("");
    expect(viewportFogPath(["region-2"], regions, { ...viewport, maxX: 99 })).toBe(
      "M100 100L110 100L110 110Z",
    );
    expect(viewportFogPath(["region-2"], regions, { ...viewport, maxX: 99 }, 0)).toBe("");
  });

  it("preserves the server/map order and skips unknown ids", () => {
    const both = { minX: 0, minY: 0, maxX: 120, maxY: 120 };
    expect(viewportFogPath(["region-2", "region-1", "region-404"], regions, both)).toBe(
      "M100 100L110 100L110 110ZM0 0L10 0L10 10Z",
    );
    expect(viewportFogPath([], regions, both)).toBe("");
    expect(viewportFogPath(["region-404"], regions, both)).toBe("");
  });

  it("clips a cell that straddles the viewport edge instead of dropping it", () => {
    const rightHalf = { minX: 5, minY: 0, maxX: 60, maxY: 60 };
    expect(viewportFogPath(["region-1"], regions, rightHalf)).toBe("M0 0L10 0L10 10Z");
  });
});

describe("Phase 25 route interpolation", () => {
  it("maps the server depart/arrive window to 0..1, clamped", () => {
    expect(routeProgressAt(new Date(T0).toISOString(), new Date(T1).toISOString(), T0)).toBe(0);
    expect(routeProgressAt(new Date(T0).toISOString(), new Date(T1).toISOString(), T0 + 30_000)).toBe(0.5);
    expect(routeProgressAt(new Date(T0).toISOString(), new Date(T1).toISOString(), T1 + 99_000)).toBe(1);
    expect(routeProgressAt("not-a-date", new Date(T1).toISOString(), T0)).toBe(1);
    expect(routeProgressAt(new Date(T1).toISOString(), new Date(T0).toISOString(), T0)).toBe(1);
  });

  it("walks the server route exactly, with no invented shortcut", () => {
    const route = ["region-1", "region-2", "region-3"];
    expect(routePointAt(route, 0, (k) => ANCHORS.get(k) ?? null)).toMatchObject({
      x: 0,
      y: 0,
      segmentIndex: 0,
      fromRegion: "region-1",
      toRegion: "region-2",
    });
    // Two edges: 0.25 = halfway along the FIRST edge only.
    expect(routePointAt(route, 0.25, (k) => ANCHORS.get(k) ?? null)).toMatchObject({ x: 50, y: 0, segmentIndex: 0 });
    // 0.5 = exactly the middle node (start of the second edge).
    expect(routePointAt(route, 0.5, (k) => ANCHORS.get(k) ?? null)).toMatchObject({ x: 100, y: 0, segmentIndex: 1 });
    expect(routePointAt(route, 0.75, (k) => ANCHORS.get(k) ?? null)).toMatchObject({ x: 100, y: 50, segmentIndex: 1 });
    expect(routePointAt(route, 1, (k) => ANCHORS.get(k) ?? null)).toMatchObject({ x: 100, y: 100, segmentIndex: 1 });
    // Missing route / unknown anchor / bad id => draw nothing.
    expect(routePointAt(null, 0.5, (k) => ANCHORS.get(k) ?? null)).toBeNull();
    expect(routePointAt(["region-1"], 0.5, (k) => ANCHORS.get(k) ?? null)).toBeNull();
    expect(routePointAt(["region-1", "region-999"], 0.5, (k) => ANCHORS.get(k) ?? null)).toBeNull();
    expect(routePointAt(["region-1", "region-2"], 0.5, () => null)).toBeNull();
  });

  it("clips march routes to discovered segments so fog wins over lines", () => {
    const visibleOnly12 = (k: string) => k === "region-1" || k === "region-2";
    expect(visibleRouteRuns(["region-1", "region-2", "region-3"], visibleOnly12, (k) => ANCHORS.get(k) ?? null)).toEqual([
      [0, 0, 100, 0],
    ]);
    // A hidden middle region breaks the line into nothing around it.
    expect(
      visibleRouteRuns(["region-1", "region-2", "region-3"], (k) => k === "region-1" || k === "region-3", (k) => ANCHORS.get(k) ?? null),
    ).toEqual([]);
    // Visible run after the hidden gap is drawn on its own.
    expect(
      visibleRouteRuns(
        ["region-1", "region-2", "region-3", "region-4"],
        (k) => k !== "region-2",
        (k) => ANCHORS.get(k) ?? null,
      ),
    ).toEqual([[100, 100, 200, 100]]);
    expect(visibleRouteRuns(null, allVisible, (k) => ANCHORS.get(k) ?? null)).toEqual([]);
    expect(visibleRouteRuns(["region-1", "region-2"], allVisible, () => null)).toEqual([]);
  });

  it("derives a continuous heading through every route turn", () => {
    const route = ["region-1", "region-2", "region-3"];
    const at = (p: number) => routeHeadingAt(route, p, (k) => ANCHORS.get(k) ?? null);
    expect(at(0.1)).toBeCloseTo(0); // first edge points right
    expect(at(0.5)).toBeCloseTo(Math.PI / 4); // corner: short diagonal transition
    expect(at(0.9)).toBeCloseTo(Math.PI / 2); // second edge points down
    // Continuity: no 90-degree jump between adjacent samples around the turn.
    const before = at(0.49);
    const atTurn = at(0.5);
    const after = at(0.51);
    expect(Math.abs(atTurn - before)).toBeLessThan(Math.PI / 3);
    expect(Math.abs(after - atTurn)).toBeLessThan(Math.PI / 3);
    expect(routeHeadingAt(null, 0.5, (k) => ANCHORS.get(k) ?? null)).toBe(0);
    expect(routeHeadingAt(["region-1", "region-2"], 0.5, () => null)).toBe(0);
  });
});

describe("Phase 25 scout marker", () => {
  it("rides the server route during MOVING and never shows in fog", () => {
    const moving = scoutView({
      mission: {
        id: "m1",
        originRegionKey: "region-1",
        targetRegionKey: "region-2",
        route: ["region-1", "region-2"],
        routeIndex: 0,
        startFraction: 0,
        status: "MOVING",
        departsAt: new Date(T0).toISOString(),
        arrivesAt: new Date(T1).toISOString(),
        discoveryEndsAt: new Date(T1 + 5000).toISOString(),
        completedAt: null,
        cancelledAt: null,
      },
    });
    const mid = scoutMapMarker(moving, ANCHORS, T0 + 30_000, allVisible)!;
    expect(mid).toMatchObject({ x: 50, y: 0, moving: true, walking: true, status: "MOVING", regionKey: "region-2", visible: true });
    expect(mid.progress).toBeCloseTo(0.5);
    expect(mid.heading).toBeCloseTo(0);
    expect(scoutMapMarker(moving, ANCHORS, T0 + 30_000, (k) => k !== "region-2")!.visible).toBe(false);
    const arrived = scoutMapMarker(moving, ANCHORS, T1 + 1, allVisible)!;
    expect(arrived.x).toBe(100);
    expect(arrived.moving).toBe(false);
    expect(arrived.walking).toBe(false);
  });

  it("rides home during RETURNING from the server startFraction, never snapping", () => {
    // Phase 28.1 regression: recall used to teleport the scout to HQ/origin.
    // A converted mission keeps its current interpolated spot through
    // startFraction, then walks the persisted route to HQ over real time.
    const returning = scoutView({
      scout: { regionKey: "region-2", status: "RETURNING" },
      mission: {
        id: "m2",
        originRegionKey: "region-2",
        targetRegionKey: "region-1",
        route: ["region-2", "region-1"],
        routeIndex: 0,
        startFraction: 0.5,
        status: "RETURNING",
        departsAt: new Date(T0).toISOString(),
        arrivesAt: new Date(T1).toISOString(),
        discoveryEndsAt: new Date(T1).toISOString(),
        completedAt: null,
        cancelledAt: null,
      },
    });
    // A returning mission has no independent authority from the view scout
    // row; both agree on the same travelled position.
    const atRecall = scoutMapMarker(returning, ANCHORS, T0, allVisible)!;
    expect(atRecall).toMatchObject({
      x: 50,
      y: 0,
      status: "RETURNING",
      moving: true,
      walking: true,
      regionKey: "region-1",
    });
    expect(atRecall.progress).toBeCloseTo(0.5);
    const halfway = scoutMapMarker(returning, ANCHORS, T0 + 15_000, allVisible)!;
    expect(halfway.x).toBeCloseTo(37.5);
    expect(halfway.progress).toBeCloseTo(0.625);
    const arrived = scoutMapMarker(returning, ANCHORS, T1 + 1_000, allVisible)!;
    expect(arrived).toMatchObject({ x: 0, y: 0, moving: false, walking: false, progress: 1 });
    // Fog still wins: no returning unit is drawn through a hidden segment.
    expect(
      scoutMapMarker(returning, ANCHORS, T0, (k) => k !== "region-1")!.visible,
    ).toBe(false);
    // A delivered mission (RETURNED + IDLE at HQ) is represented by the HQ.
    expect(
      scoutMapMarker(
        scoutView({ scout: { regionKey: "region-1", status: "IDLE" } }),
        ANCHORS,
        T1,
        allVisible,
      ),
    ).toBeNull();
  });

  it("sits on the server region while DISCOVERING or idle away from HQ", () => {
    const discovering = scoutView({
      mission: {
        id: "m1",
        originRegionKey: "region-1",
        targetRegionKey: "region-2",
        route: ["region-1", "region-2"],
        routeIndex: 1,
        startFraction: 0,
        status: "DISCOVERING",
        departsAt: new Date(T0).toISOString(),
        arrivesAt: new Date(T1).toISOString(),
        discoveryEndsAt: new Date(T1 + 5000).toISOString(),
        completedAt: null,
        cancelledAt: null,
      },
    });
    expect(scoutMapMarker(discovering, ANCHORS, T1 + 1000, allVisible)).toMatchObject({
      x: 100,
      y: 0,
      moving: false,
      walking: false,
      status: "DISCOVERING",
      regionKey: "region-2",
    });
    // Idle in the Scout HQ region = the building only, never a phantom unit.
    expect(scoutMapMarker(scoutView(), ANCHORS, T1, allVisible)).toBeNull();
    // An idle scout parked away from HQ (completed mission / forward origin)
    // is a real stationary unit and must remain visible.
    expect(
      scoutMapMarker(scoutView({ scout: { regionKey: "region-2", status: "IDLE" } }), ANCHORS, T1, allVisible),
    ).toMatchObject({ x: 100, y: 0, visible: true, moving: false, walking: false, status: "IDLE" });
    expect(scoutMapMarker(null, ANCHORS, T1, allVisible)).toBeNull();
    expect(scoutMapMarker(scoutView({ scout: null }), ANCHORS, T1, allVisible)).toBeNull();
    expect(scoutMapMarker(scoutView(), new Map(), T1, allVisible)).toBeNull();
  });
});

describe("Phase 28 stationary armies and unit hit tests", () => {
  const rows = [
    { id: "army-b", playerId: "p2", regionKey: "region-2", strength: 0 },
    { id: "army-a", playerId: "p1", regionKey: "region-1", strength: 42 },
  ];

  it("keeps a constant CSS-pixel offset from the region anchor at every zoom", () => {
    const fit = stationaryArmyMarkers(rows, ANCHORS, allVisible, 1, "p1");
    expect(fit.map((m) => m.id)).toEqual(["army-a", "army-b"]);
    expect(fit[0]).toMatchObject({ x: 32, y: 12, mine: true, strength: 42 });
    expect(fit[1]).toMatchObject({ x: 132, y: 12, mine: false, strength: 0 });

    const zoomed = stationaryArmyMarkers(rows, ANCHORS, allVisible, 0.25, "p1");
    // 32 CSS px = 8 world units when one CSS pixel covers 0.25 world units.
    expect(zoomed[0]).toMatchObject({ x: 8, y: 3 });
    expect(zoomed[1]).toMatchObject({ x: 108, y: 3 });
    for (const unitsPerPx of [1, 0.5, 0.25, 0.025]) {
      const [mine] = stationaryArmyMarkers(rows, ANCHORS, allVisible, unitsPerPx, "p1");
      expect((mine!.x - ANCHORS.get("region-1")!.x) / unitsPerPx).toBeCloseTo(32, 6);
      expect((mine!.y - ANCHORS.get("region-1")!.y) / unitsPerPx).toBeCloseTo(12, 6);
    }
  });

  it("scales the crown-clearing offset with the shared marker factor", () => {
    // Same live view scale, smaller map-relative marker: the offset must
    // shrink too, otherwise the garrison would float away from its region at
    // fit zoom while its figures became small.
    const fit = stationaryArmyMarkers(rows, ANCHORS, allVisible, 1, "p1", undefined, 0.42);
    expect(fit[0]!.x - ANCHORS.get("region-1")!.x).toBeCloseTo(32 * 0.42, 6);
    expect(fit[0]!.y - ANCHORS.get("region-1")!.y).toBeCloseTo(12 * 0.42, 6);

    // Invalid factors fall back to the full working-zoom offset.
    const fallback = stationaryArmyMarkers(rows, ANCHORS, allVisible, 1, "p1", undefined, Number.NaN);
    expect(fallback[0]!.x).toBeCloseTo(32, 6);
    expect(fallback[0]!.y).toBeCloseTo(12, 6);
  });

  it("never emits a hidden, unknown or explicitly excluded army", () => {
    expect(
      stationaryArmyMarkers(rows, ANCHORS, (k) => k !== "region-2", 1, "p1").map((m) => m.id),
    ).toEqual(["army-a"]);
    expect(
      stationaryArmyMarkers(rows, new Map(), allVisible, 1, "p1"),
    ).toEqual([]);
    expect(
      stationaryArmyMarkers(rows, ANCHORS, allVisible, 1, "p1", new Set(["army-a"])).map((m) => m.id),
    ).toEqual(["army-b"]);
    // Missing owner id never claims ownership; strength sanitizes to zero.
    expect(stationaryArmyMarkers(rows, ANCHORS, allVisible, 1, null)[0]).toMatchObject({ mine: false });
    expect(
      stationaryArmyMarkers(
        [{ id: "x", playerId: "p1", regionKey: "region-1", strength: Number.NaN }],
        ANCHORS,
        allVisible,
        1,
        "p1",
      )[0],
    ).toMatchObject({ strength: 0 });
  });

  it("picks the nearest selectable unit within the page-supplied CSS-pixel radius", () => {
    const targets = [
      { kind: "scout" as const, id: "scout", mode: "scout" as const, regionKey: "region-1", x: 0, y: 0 },
      { kind: "army" as const, id: "army-a", mode: "stationary" as const, regionKey: "region-2", x: 100, y: 0 },
    ];
    expect(nearestUnitHit(targets, 0, 0, 10)?.id).toBe("scout");
    expect(nearestUnitHit(targets, 9.5, 0, 10)?.id).toBe("scout");
    // A point outside both radii selects nothing (the region press wins).
    expect(nearestUnitHit(targets, 50, 0, 10)).toBeNull();
    expect(nearestUnitHit(targets, 106, 0, 10)?.id).toBe("army-a");
    // At high zoom the page's world radius shrinks with unitsPerPx; the hit
    // helper itself never substitutes a world-constant radius.
    expect(nearestUnitHit(targets, 20, 0, 5)).toBeNull();
    expect(nearestUnitHit(targets, 20, 0, 25)?.id).toBe("scout");
    expect(nearestUnitHit(targets, Number.NaN, 0, 10)).toBeNull();
    expect(nearestUnitHit(targets, 0, 0, 0)).toBeNull();
  });
});

describe("Phase 25 moving armies", () => {
  const row = formatMarchRow(marchRow({ attackerPlayerId: "p2", departsAt: new Date(T0).toISOString(), arrivesAt: new Date(T1).toISOString() }));

  it("uses the server route and clock, owner id and strength", () => {
    const markers = movingMarchMarkers([row], ANCHORS, T0 + 30_000, allVisible);
    expect(markers).toHaveLength(1);
    expect(markers[0]).toMatchObject({
      id: "a1",
      x: 50,
      y: 0,
      outgoing: true,
      kind: "ATTACK",
      strength: 15,
      ownerPlayerId: "p2",
      fromRegion: "region-1",
      toRegion: "region-2",
      segmentIndex: 0,
      marching: true,
    });
    expect(markers[0]!.progress).toBeCloseTo(0.5);
    expect(markers[0]!.heading).toBeCloseTo(0);
    const arrived = movingMarchMarkers([row], ANCHORS, T1 + 1, allVisible)[0]!;
    expect(arrived.x).toBe(100);
    expect(arrived.progress).toBe(1);
    expect(arrived.marching).toBe(false);
  });

  it("hands the screen-space stationary offset off at launch and back at arrival", () => {
    const unitsPerPx = 0.5; // one CSS pixel covers half a world unit
    const offsetX = unitsPerPx * STATIONARY_ARMY_OFFSET_X_PX;
    const offsetY = unitsPerPx * STATIONARY_ARMY_OFFSET_Y_PX;

    // Exactly at departure the moving figure sits where the stationary marker
    // was drawn (anchor + constant CSS-pixel offset), so nothing jumps.
    const launch = movingMarchMarkers([row], ANCHORS, T0, allVisible, unitsPerPx)[0]!;
    expect(launch.x).toBeCloseTo(offsetX);
    expect(launch.y).toBeCloseTo(offsetY);
    const stationary = stationaryArmyMarkers(
      [{ id: "a1", playerId: "p2", regionKey: "region-1", strength: 15 }],
      ANCHORS,
      allVisible,
      unitsPerPx,
      "p1",
    )[0]!;
    expect(launch.x).toBeCloseTo(stationary.x);
    expect(launch.y).toBeCloseTo(stationary.y);

    // The launch handoff follows the same bounded marker factor as the map.
    const scaledLaunch = movingMarchMarkers([row], ANCHORS, T0, allVisible, unitsPerPx, 0.42)[0]!;
    const scaledStationary = stationaryArmyMarkers(
      [{ id: "a1", playerId: "p2", regionKey: "region-1", strength: 15 }],
      ANCHORS,
      allVisible,
      unitsPerPx,
      "p1",
      undefined,
      0.42,
    )[0]!;
    expect(scaledLaunch.x).toBeCloseTo(offsetX * 0.42);
    expect(scaledLaunch.y).toBeCloseTo(offsetY * 0.42);
    expect(scaledLaunch.x).toBeCloseTo(scaledStationary.x);
    expect(scaledLaunch.y).toBeCloseTo(scaledStationary.y);

    // After the 700 ms handoff the marker is on the raw server route.
    const raw = movingMarchMarkers([row], ANCHORS, T0 + MARCH_HANDOFF_MS, allVisible, unitsPerPx)[0]!;
    expect(raw.x).toBeCloseTo(movingMarchMarkers([row], ANCHORS, T0 + MARCH_HANDOFF_MS, allVisible)[0]!.x);
    expect(raw.y).toBeCloseTo(0);

    // The final approach blends back into the destination's stationary slot.
    const almost = movingMarchMarkers([row], ANCHORS, T1 - 100, allVisible, unitsPerPx)[0]!;
    expect(almost.x).toBeGreaterThan(100);
    expect(almost.y).toBeCloseTo(offsetY * (1 - 100 / MARCH_HANDOFF_MS));
    const arrival = movingMarchMarkers([row], ANCHORS, T1, allVisible, unitsPerPx)[0]!;
    expect(arrival.x).toBeCloseTo(100 + offsetX);
    expect(arrival.y).toBeCloseTo(offsetY);
    const destination = stationaryArmyMarkers(
      [{ id: "a1", playerId: "p2", regionKey: "region-2", strength: 15 }],
      ANCHORS,
      allVisible,
      unitsPerPx,
      "p1",
    )[0]!;
    expect(arrival.x).toBeCloseTo(destination.x);
    expect(arrival.y).toBeCloseTo(destination.y);

    // No offset without an explicit scale (old callers and tests stay exact).
    expect(movingMarchMarkers([row], ANCHORS, T0, allVisible)[0]!.x).toBe(0);
    // Incoming marches were never on a friendly stationary slot.
    const incoming = formatMarchRow({ ...marchRow(), id: "incoming", outgoing: false, path: ["region-1", "region-2"] });
    const incomingRaw = movingMarchMarkers([incoming], ANCHORS, T0, allVisible)[0]!;
    const incomingScaled = movingMarchMarkers([incoming], ANCHORS, T0, allVisible, unitsPerPx)[0]!;
    expect(incomingScaled.x).toBeCloseTo(incomingRaw.x);
    expect(incomingScaled.y).toBeCloseTo(incomingRaw.y);
  });

  it("omits a unit whose segment touches fog, and remains stable when sorted", () => {
    expect(movingMarchMarkers([row], ANCHORS, T0 + 30_000, (k) => k !== "region-2")).toEqual([]);
    const second = formatMarchRow(marchRow({ id: "a0", path: ["region-3", "region-4"], fromRegion: "region-3", toRegion: "region-4" }));
    expect(movingMarchMarkers([row, second], ANCHORS, T0 + 2500, allVisible).map((m) => m.id)).toEqual(["a0", "a1"]);
  });
});
