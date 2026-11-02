import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { RegionMapView } from "@the-realm/shared";
import {
  BUILDING_LAYOUT,
  BuildingLayer,
  CROWN_LAYOUT,
  CrownLayer,
  buildingClusterLayouts,
  buildingIconSpec,
  capitalCrowns,
  layoutBuildingCluster,
  mapDetailFor,
} from "./mapIcons";
import {
  CROWN_PALETTE,
  MY_CROWN_COLOR,
  STATIONARY_ARMY_OFFSET_X_PX,
  buildRegionStates,
  crownAssignments,
  crownSwatches,
  regionsWithBuildings,
  withLayerFlag,
  DEFAULT_LAYERS,
  LAYER_KEYS,
} from "./regionWorld";
import { layoutFormation } from "./unitArt";
import { geometryFromPath, regionContainsPoint, type Pt, type RegionGeometry } from "./regionGeometry";
import { MapLayerPanel } from "./MapLayerPanel";

/**
 * This task — map building icons + kingdom crowns. Pure layout/mapping plus
 * node-env SSR markup tests (same pattern as mapLayers.test.tsx); pointer
 * behaviour is covered by the manual browser pass (chips carry
 * data-region-key and the map resolves selections from it).
 */

const REGIONMapView: RegionMapView = {
  world: { name: "main-b", kind: "region", regionCount: 7482 },
  myPlayerId: "p1",
  players: [
    { id: "p1", displayName: "Me" },
    { id: "p2", displayName: "Rival" },
    { id: "p3", displayName: "Third" },
  ],
  regions: [
    { regionKey: "region-0", ownerId: "p1", isCapital: true, buildings: [], landmark: null },
    { regionKey: "region-2", ownerId: "p2", isCapital: true, buildings: [{ type: "farm", level: 3 }], landmark: null },
    { regionKey: "region-4", ownerId: "p3", isCapital: true, buildings: [], landmark: null },
    {
      regionKey: "region-9",
      ownerId: "p1",
      isCapital: false,
      buildings: [
        { type: "farm", level: 2 },
        { type: "sawmill", level: 1 },
        { type: "quarry", level: 1 },
        { type: "mine", level: 1 },
        { type: "gem_mine", level: 1 },
        { type: "warehouse", level: 1 },
        { type: "barracks", level: 1 },
        { type: "farm", level: 4 }, // duplicate type: must NOT paint twice
        { type: "unknown_future_type", level: 9 }, // unsupported: must not paint
      ],
      landmark: null,
    },
  ],
  armies: [],
  discoveredRegionKeys: ["region-0", "region-2", "region-4", "region-9"],
};

const CENTROIDS = new Map([
  ["region-0", { x: 100, y: 100 }],
  ["region-2", { x: 200, y: 200 }],
  ["region-4", { x: 300, y: 300 }],
  ["region-9", { x: 400, y: 400 }],
]);

/** Large square regions around the fixture anchors. Production uses the real
 *  `RegionPath.d` polygons (parsed by regionGeometry.ts). */
function squareGeometry(cx: number, cy: number, half = 400): RegionGeometry {
  return geometryFromPath(
    `M${cx - half} ${cy - half}L${cx + half} ${cy - half}L${cx + half} ${cy + half}L${cx - half} ${cy + half}Z`,
  );
}

const GEOMETRIES = new Map<string, RegionGeometry>([
  ["region-0", squareGeometry(100, 100, 40)],
  ["region-2", squareGeometry(200, 200, 40)],
  ["region-4", squareGeometry(300, 300, 40)],
  ["region-9", squareGeometry(400, 400, 150)],
]);
const UNITS_PER_PX = 2.5; // e.g. the fit view on a large screen

const ALL_BUILDINGS = ["farm", "sawmill", "quarry", "mine", "gem_mine", "warehouse", "barracks"] as const;

/** Centre of the first chip/crown rect inside a marker group, in world units. */
function firstRectCenter(html: string, testId: string, regionKey: string): Pt {
  const group = html.match(
    new RegExp(`<g[^>]*data-testid="${testId}"[^>]*data-region-key="${regionKey}"[^>]*>(.*?)</g>`, "s"),
  );
  const rect = group?.[1]?.match(/<rect x="([^"]+)" y="([^"]+)" width="([^"]+)"/);
  if (!rect) throw new Error(`no ${testId} rect for ${regionKey}`);
  const x = Number(rect[1]);
  const y = Number(rect[2]);
  const w = Number(rect[3]);
  return { x: x + w / 2, y: y + w / 2 };
}

function buildingCenters(html: string): { key: string; x: number; y: number }[] {
  const out: { key: string; x: number; y: number }[] = [];
  const groups = html.matchAll(
    /<g[^>]*data-testid="building-icon"[^>]*data-region-key="([^"]+)"[^>]*>(.*?)<\/g>/gs,
  );
  for (const m of groups) {
    const rect = m[2]!.match(/<rect x="([^"]+)" y="([^"]+)" width="([^"]+)"/);
    if (!rect) continue;
    const x = Number(rect[1]);
    const y = Number(rect[2]);
    const w = Number(rect[3]);
    out.push({ key: m[1]!, x: x + w / 2, y: y + w / 2 });
  }
  return out;
}

describe("building icon mapping", () => {
  it("maps every constructible building type to its own icon + name", () => {
    for (const type of ALL_BUILDINGS) {
      const spec = buildingIconSpec(type);
      expect(spec, type).not.toBeNull();
      expect(spec!.label.length).toBeGreaterThan(0);
      expect(spec!.Icon).toBeTruthy();
    }
    const labels = ALL_BUILDINGS.map((t) => buildingIconSpec(t)!.label);
    expect(new Set(labels).size).toBe(ALL_BUILDINGS.length); // no shared label
    const icons = new Set(ALL_BUILDINGS.map((t) => buildingIconSpec(t)!.Icon));
    expect(icons.size).toBe(ALL_BUILDINGS.length); // no shared icon
    expect(buildingIconSpec("farm")!.label).toBe("Farm");
    expect(buildingIconSpec("mine")!.label).toBe("Gold Mine");
    expect(buildingIconSpec("gem_mine")!.label).toBe("Gem Mine");
  });

  it("never invents an icon for an unsupported type", () => {
    expect(buildingIconSpec("unknown_future_type")).toBeNull();
    expect(buildingIconSpec("")).toBeNull();
    expect(buildingIconSpec("toString")).toBeNull(); // prototype keys are not types
  });
});

describe("building cluster layout", () => {
  it("dedupes by type (highest level wins) and ignores unknown types", () => {
    const region = regionsWithBuildings(REGIONMapView).find((r) => r.regionKey === "region-9")!;
    const layout = layoutBuildingCluster("region-9", region.buildings, { x: 400, y: 400 }, UNITS_PER_PX, "full")!;
    const types = layout.chips.map((c) => c.type);
    expect(types).toContain("farm");
    expect(new Set(types).size).toBe(types.length); // no duplicate chip
    expect(layout.chips.find((c) => c.type === "farm")!.level).toBe(4); // max of 2 and 4
    expect(types).not.toContain("unknown_future_type");
    // 7 unique supported types: 6 drawn at full detail + 1 behind the "+1" chip.
    expect(layout.chips.length + layout.overflow).toBe(ALL_BUILDINGS.length);
  });

  it("draws nothing for a region with no (or only unsupported) buildings", () => {
    expect(layoutBuildingCluster("region-0", [], { x: 0, y: 0 }, UNITS_PER_PX, "full")).toBeNull();
    expect(
      layoutBuildingCluster("region-0", [{ type: "unknown_future_type", level: 1 }], { x: 0, y: 0 }, UNITS_PER_PX, "full"),
    ).toBeNull();
  });

  it("places chips in non-overlapping compact rows centred on the region", () => {
    const buildings = ALL_BUILDINGS.map((type) => ({ type, level: 1 }));
    for (const detail of ["compact", "medium", "full"] as const) {
      const layout = layoutBuildingCluster("region-9", buildings, { x: 400, y: 400 }, UNITS_PER_PX, detail)!;
      const visible = layout.chips.length;
      expect(visible).toBe(Math.min(ALL_BUILDINGS.length, BUILDING_LAYOUT.maxVisible[detail]));
      expect(layout.chips.length + layout.overflow).toBe(ALL_BUILDINGS.length);

      // No two chips overlap: centre distance >= chip size (strict separation).
      for (let i = 0; i < layout.chips.length; i++) {
        for (let j = i + 1; j < layout.chips.length; j++) {
          const a = layout.chips[i]!;
          const b = layout.chips[j]!;
          expect(Math.hypot(a.x - b.x, a.y - b.y), `${detail}:${a.type}/${b.type}`).toBeGreaterThanOrEqual(a.size * 1.15);
        }
      }
      // The whole cluster (visible chips + the "+N" chip, when present) stays
      // centred on the region anchor.
      const xs = [
        ...layout.chips.map((c) => c.x),
        ...(layout.overflowChip ? [layout.overflowChip.x] : []),
      ];
      const mid = (Math.min(...xs) + Math.max(...xs)) / 2;
      expect(Math.abs(mid - 400)).toBeLessThan(1e-6);
      // Level numerals only in full detail (subtle, legible).
      expect(layout.chips.every((c) => c.showLevel)).toBe(detail === "full");
      // Icon size shrinks at low zoom.
      expect(layout.chips[0]!.size / UNITS_PER_PX).toBe(BUILDING_LAYOUT.iconPx[detail]);
    }
  });

  it("hides extra buildings behind a '+N' chip instead of stacking them", () => {
    const buildings = ALL_BUILDINGS.map((type) => ({ type, level: 1 }));
    const compact = layoutBuildingCluster("region-9", buildings, { x: 400, y: 400 }, UNITS_PER_PX, "compact")!;
    expect(compact.chips.length).toBe(1);
    expect(compact.overflow).toBe(6);
    expect(compact.overflowChip).not.toBeNull();
    // The overflow chip also never overlaps a visible icon.
    const chip = compact.chips[0]!;
    const oc = compact.overflowChip!;
    expect(Math.hypot(chip.x - oc.x, chip.y - oc.y)).toBeGreaterThanOrEqual(chip.size * 1.15);
  });

  it("is deterministic and skips regions without local geometry", () => {
    const region = regionsWithBuildings(REGIONMapView).find((r) => r.regionKey === "region-9")!;
    const a = buildingClusterLayouts([region], GEOMETRIES, UNITS_PER_PX, "full");
    const b = buildingClusterLayouts([region], GEOMETRIES, UNITS_PER_PX, "full");
    expect(a).toEqual(b);
    // A server region id the local geometry does not know draws nothing.
    expect(buildingClusterLayouts([{ ...region, regionKey: "region-999999" }], GEOMETRIES, UNITS_PER_PX, "full")).toEqual([]);
  });

  it("scales detail with the zoom ratio", () => {
    expect(mapDetailFor(1)).toBe("compact");
    expect(mapDetailFor(1.34)).toBe("compact");
    expect(mapDetailFor(1.35)).toBe("medium");
    expect(mapDetailFor(2.39)).toBe("medium");
    expect(mapDetailFor(2.4)).toBe("full");
    expect(mapDetailFor(Number.NaN)).toBe("compact");
  });
});

describe("BuildingLayer markup", () => {
  const clusters = regionsWithBuildings(REGIONMapView);
  const render = (zoomRatio: number) =>
    renderToStaticMarkup(
      <BuildingLayer clusters={clusters} geometries={GEOMETRIES} unitsPerPx={UNITS_PER_PX} zoomRatio={zoomRatio} />,
    );

  it("draws only server-listed buildings, with their region id and a name+level tooltip", () => {
    const html = render(3);
    expect(html).toContain('data-testid="building-layer"');
    expect(html.match(/data-testid="building-icon"/g)!.length).toBe(7); // 7 chips for region-9 at full detail
    expect(html).toContain('data-region-key="region-9"');
    expect(html).toContain("Farm · level 4"); // duplicate collapsed to the highest level
    expect(html).toContain("Sawmill · level 1");
    expect(html).toContain("Barracks · level 1");
    // Region-2 has a farm too; empty regions (region-0/4) draw nothing.
    expect(html).toContain('data-region-key="region-2"');
    expect(html).not.toContain('data-region-key="region-0"');
    expect(html).not.toContain('data-region-key="region-4"');
  });

  it("simplifies at low zoom and reveals buildings + levels when zoomed in", () => {
    const compact = render(1);
    const full = render(3);
    expect(compact.match(/data-testid="building-icon"/g)!.length).toBe(2); // 1 per building region
    expect(compact).toContain('data-testid="building-overflow"'); // "+6" on region-9
    expect(full.match(/data-testid="building-icon"/g)!.length).toBe(7); // 6 region-9 chips + region-2 farm
    expect(full).toContain('data-testid="building-overflow"'); // 7th region-9 type behind "+1"
    // Level numerals are revealed only at full detail (titles always carry it).
    expect(compact).not.toContain(">4</text>");
    expect(full).toContain(">4</text>");
  });

  it("re-renders the icon with the server-confirmed level after an upgrade", () => {
    const level1 = regionsWithBuildings({
      ...REGIONMapView,
      regions: [{ regionKey: "region-9", ownerId: "p1", isCapital: false, buildings: [{ type: "farm", level: 1 }], landmark: null }],
    });
    const level3 = regionsWithBuildings({
      ...REGIONMapView,
      regions: [{ regionKey: "region-9", ownerId: "p1", isCapital: false, buildings: [{ type: "farm", level: 3 }], landmark: null }],
    });
    const html1 = renderToStaticMarkup(
      <BuildingLayer clusters={level1} geometries={GEOMETRIES} unitsPerPx={UNITS_PER_PX} zoomRatio={3} />,
    );
    const html3 = renderToStaticMarkup(
      <BuildingLayer clusters={level3} geometries={GEOMETRIES} unitsPerPx={UNITS_PER_PX} zoomRatio={3} />,
    );
    expect(html1).toContain("Farm · level 1");
    expect(html1).toContain(">1</text>");
    expect(html3).toContain("Farm · level 3");
    expect(html3).toContain(">3</text>");
    expect(html3).not.toContain("Farm · level 1");
  });

  it("renders nothing extra when no building data exists (no fabrication)", () => {
    const html = renderToStaticMarkup(
      <BuildingLayer clusters={[]} geometries={GEOMETRIES} unitsPerPx={UNITS_PER_PX} zoomRatio={3} />,
    );
    expect(html).toContain('data-testid="building-layer"');
    expect(html).not.toContain("building-icon");
    expect(html).not.toContain("building-overflow");
  });
});

describe("region-anchored building markers", () => {
  const buildings = ALL_BUILDINGS.map((type) => ({ type, level: 1 }));

  it("renders every chip inside its own polygon and never in a neighbouring region", () => {
    const html = renderToStaticMarkup(
      <BuildingLayer clusters={regionsWithBuildings(REGIONMapView)} geometries={GEOMETRIES} unitsPerPx={UNITS_PER_PX} zoomRatio={3} />,
    );
    const centers = buildingCenters(html);
    const region9 = centers.filter((c) => c.key === "region-9");
    expect(region9.length).toBeGreaterThan(1); // multiple buildings stay visible at full detail
    const geo9 = GEOMETRIES.get("region-9")!;
    for (const c of region9) {
      expect(regionContainsPoint(geo9.rings, c.x, c.y), `region-9 ${c.x},${c.y}`).toBe(true);
    }

    const region2 = firstRectCenter(html, "building-icon", "region-2");
    expect(regionContainsPoint(GEOMETRIES.get("region-2")!.rings, region2.x, region2.y)).toBe(true);
    for (const other of ["region-0", "region-4", "region-9"]) {
      expect(
        regionContainsPoint(GEOMETRIES.get(other)!.rings, region2.x, region2.y),
        `region-2 marker leaked into ${other}`,
      ).toBe(false);
    }
    // Empty regions never get a marker.
    expect(html).not.toContain('data-region-key="region-0"');
    expect(html).not.toContain('data-region-key="region-4"');
  });

  it("scales and simplifies to stay inside a small region instead of spilling out", () => {
    const small = squareGeometry(0, 0, 20); // 40x40 world units
    const layout = layoutBuildingCluster("region-small", buildings, small.anchor, 3, "full", small)!;
    expect(layout.chips.length).toBeGreaterThan(0);
    for (const chip of layout.chips) {
      expect(regionContainsPoint(small.rings, chip.x, chip.y)).toBe(true);
    }
    if (layout.overflowChip) {
      expect(regionContainsPoint(small.rings, layout.overflowChip.x, layout.overflowChip.y)).toBe(true);
    }
    const sizePx = layout.chips[0]!.size / 3;
    expect(sizePx).toBeLessThan(BUILDING_LAYOUT.iconPx.full);
    expect(sizePx).toBeGreaterThanOrEqual(BUILDING_LAYOUT.minIconPx - 1e-9);
  });

  it("keeps markers inside their regions at fit, medium and close zoom", () => {
    const clusters = regionsWithBuildings(REGIONMapView);
    for (const [zoomRatio, unitsPerPx] of [
      [1, 3.1],
      [2.4, 1.3],
      [3.6, 0.86],
    ] as const) {
      const html = renderToStaticMarkup(
        <BuildingLayer clusters={clusters} geometries={GEOMETRIES} unitsPerPx={unitsPerPx} zoomRatio={zoomRatio} />,
      );
      const centers = buildingCenters(html);
      expect(centers.length).toBeGreaterThan(0);
      for (const c of centers) {
        const geo = GEOMETRIES.get(c.key)!;
        expect(regionContainsPoint(geo.rings, c.x, c.y), `${c.key} at zoom ${zoomRatio}`).toBe(true);
      }
    }
  });

  it("positions markers from each region's own anchor, not one shared point", () => {
    const html = renderToStaticMarkup(
      <BuildingLayer clusters={regionsWithBuildings(REGIONMapView)} geometries={GEOMETRIES} unitsPerPx={UNITS_PER_PX} zoomRatio={3} />,
    );
    const a = firstRectCenter(html, "building-icon", "region-2");
    const region9 = buildingCenters(html).filter((c) => c.key === "region-9");
    const midX = (Math.min(...region9.map((c) => c.x)) + Math.max(...region9.map((c) => c.x))) / 2;
    expect(Math.hypot(a.x - midX, a.y - (region9[0]?.y ?? 0))).toBeGreaterThan(50);
    expect(a.x).toBeCloseTo(GEOMETRIES.get("region-2")!.anchor.x, 6);
    expect(midX).toBeCloseTo(GEOMETRIES.get("region-9")!.anchor.x, 6);
  });
});

describe("kingdom crowns", () => {
  const states = buildRegionStates(REGIONMapView);
  const ownerIds = [...states.values()].flatMap((s) => (s.ownerId ? [s.ownerId] : []));
  const assignments = crownAssignments(ownerIds);

  it("places a crown on every server capital region and nowhere else", () => {
    const crowns = capitalCrowns(REGIONMapView, CENTROIDS, assignments);
    expect(crowns.map((c) => c.regionKey)).toEqual(["region-0", "region-2", "region-4"]);
    expect(crowns.map((c) => c.ownerId)).toEqual(["p1", "p2", "p3"]);
    // Centred exactly on the fixture's interior anchor.
    expect(crowns[0]).toMatchObject({ x: 100, y: 100 });
    expect(crowns[1]).toMatchObject({ x: 200, y: 200 });
    expect(crowns.every((c) => c.regionKey.startsWith("region-"))).toBe(true);
  });

  it("anchors each crown inside the exact server-confirmed capital polygon", () => {
    const crowns = capitalCrowns(REGIONMapView, CENTROIDS, assignments);
    expect(crowns.length).toBe(3);
    for (const c of crowns) {
      const geo = GEOMETRIES.get(c.regionKey)!;
      expect(regionContainsPoint(geo.rings, c.x, c.y), `${c.regionKey} crown`).toBe(true);
      expect(c.x).toBeCloseTo(geo.anchor.x, 6);
      expect(c.y).toBeCloseTo(geo.anchor.y, 6);
    }
  });

  it("moves the crown when the authoritative capital region changes", () => {
    const moved: RegionMapView = {
      ...REGIONMapView,
      regions: REGIONMapView.regions.map((r) => {
        if (r.regionKey === "region-0") return { ...r, isCapital: false };
        if (r.regionKey === "region-9") return { ...r, isCapital: true };
        return r;
      }),
    };
    const after = capitalCrowns(moved, CENTROIDS, assignments);
    expect(after.some((c) => c.regionKey === "region-0")).toBe(false);
    const crown = after.find((c) => c.regionKey === "region-9")!;
    expect(crown).toMatchObject({ ownerId: "p1", x: 400, y: 400, mine: true });
    expect(regionContainsPoint(GEOMETRIES.get("region-9")!.rings, crown.x, crown.y)).toBe(true);
  });

  it("gives every active kingdom a distinct colour; mine is the dedicated gold", () => {
    const crowns = capitalCrowns(REGIONMapView, CENTROIDS, assignments);
    const mine = crowns.find((c) => c.mine)!;
    expect(mine.ownerId).toBe("p1");
    expect(mine.color).toBe(MY_CROWN_COLOR);
    const rivals = crowns.filter((c) => !c.mine);
    expect(new Set(rivals.map((c) => c.color)).size).toBe(rivals.length);
    expect(rivals.every((c) => c.color !== MY_CROWN_COLOR)).toBe(true);
    for (const r of rivals) expect(CROWN_PALETTE as readonly string[]).toContain(r.color);
  });

  it("keeps crown colours stable when the server lists regions in another order", () => {
    const reversed: RegionMapView = { ...REGIONMapView, regions: [...REGIONMapView.regions].reverse() };
    const a = capitalCrowns(REGIONMapView, CENTROIDS, assignments);
    const b = capitalCrowns(reversed, CENTROIDS, assignments);
    expect(b).toEqual(a); // sorted by region id; colours keyed by stable owner id
  });

  it("moves the crown colour with a conquered capital, on the same region id", () => {
    const conquered: RegionMapView = {
      ...REGIONMapView,
      regions: REGIONMapView.regions.map((r) => (r.regionKey === "region-0" ? { ...r, ownerId: "p2" } : r)),
    };
    const after = capitalCrowns(conquered, CENTROIDS, assignments);
    const crown = after.find((c) => c.regionKey === "region-0")!;
    expect(crown.regionKey).toBe("region-0"); // same capital region id
    expect(crown.ownerId).toBe("p2"); // server-confirmed new owner
    expect(crown.color).toBe(assignments.get("p2")!.color); // p2's stable crown colour
    expect(crown.mine).toBe(false);
  });

  it("never draws a crown for an unowned capital or a missing anchor", () => {
    const view: RegionMapView = {
      ...REGIONMapView,
      regions: [
        { regionKey: "region-7", ownerId: null, isCapital: true, buildings: [], landmark: null },
        { regionKey: "region-8", ownerId: "p2", isCapital: true, buildings: [], landmark: null }, // no anchor
        { regionKey: "region-9", ownerId: "p2", isCapital: false, buildings: [], landmark: null },
      ],
    };
    expect(capitalCrowns(view, new Map([["region-9", { x: 1, y: 1 }]]), assignments)).toEqual([]);
  });

  it("falls back to the kingdom's own deterministic colour when the map set lacks it", () => {
    const crowns = capitalCrowns(REGIONMapView, CENTROIDS, new Map());
    const rival = crowns.find((c) => c.ownerId === "p2")!;
    // Not fabricated: the same deterministic single-kingdom assignment.
    expect(rival.color).toBe(crownAssignments(["p2"]).get("p2")!.color);
  });
});

describe("CrownLayer markup", () => {
  const states = buildRegionStates(REGIONMapView);
  const ownerIds = [...states.values()].flatMap((s) => (s.ownerId ? [s.ownerId] : []));
  const crowns = capitalCrowns(REGIONMapView, CENTROIDS, crownAssignments(ownerIds));
  const render = (zoomRatio: number, unitsPerPx = 1) =>
    renderToStaticMarkup(<CrownLayer crowns={crowns} zoomRatio={zoomRatio} unitsPerPx={unitsPerPx} />);

  it("renders one crown per capital with its kingdom colour and owner tooltip", () => {
    const html = render(1);
    expect(html).toContain('data-testid="crown-layer"');
    expect(html.match(/data-testid="capital-crown"/g)!.length).toBe(3);
    expect(html).toContain('data-region-key="region-0"');
    expect(html).toContain('data-region-key="region-2"');
    expect(html).toContain('data-region-key="region-4"');
    expect(html).toContain("Me — capital");
    expect(html).toContain("Rival — capital");
    expect(html).toContain("Third — capital");
    const colors = [...html.matchAll(/data-owner="(p[123])"/g)].map((m) => m[1]);
    expect(colors.sort()).toEqual(["p1", "p2", "p3"]);
  });

  it("marks the player's own crown with the halo and a larger icon", () => {
    const html = render(1);
    expect(html).toContain('data-mine="1"');
    expect(html.match(/data-mine="0"/g)!.length).toBe(2);
    // The halo is a circle painted behind my crown only (white stroke).
    expect(html).toContain('stroke="#fbf6e7"');
    // Mine renders bigger than a rival crown at the same zoom.
    const sizes = [...html.matchAll(/<svg[^>]*\swidth="([0-9.]+)"/g)].map((m) => Number(m[1]));
    expect(Math.max(...sizes)).toBeCloseTo(CROWN_LAYOUT.sizePx.compact * CROWN_LAYOUT.mineScale, 3);
    expect(Math.min(...sizes)).toBeCloseTo(CROWN_LAYOUT.sizePx.compact, 3);
  });

  it("keeps a stationary army clear of the largest own crown footprint", () => {
    // Phase 28.1: the screen-space crown used to sit under the band at fit and
    // at maximum zoom (16 px offset). The army anchor offset must clear the
    // max-tier mine crown including its non-scaling halo stroke.
    const crownHalf = (CROWN_LAYOUT.sizePx.full * CROWN_LAYOUT.mineScale) / 2;
    const haloHalf = crownHalf * 0.92 + 1.2;
    const armyHalf = layoutFormation(5, 0).widthPx / 2;
    expect(STATIONARY_ARMY_OFFSET_X_PX - armyHalf).toBeGreaterThan(
      Math.max(crownHalf, haloHalf),
    );
  });

  it("scales crowns with zoom (compact -> medium -> full)", () => {
    // Only rival crowns: my own is deliberately larger (mineScale).
    const rivals = crowns.filter((c) => !c.mine);
    const width = (zoomRatio: number) => {
      const html = renderToStaticMarkup(<CrownLayer crowns={rivals} zoomRatio={zoomRatio} unitsPerPx={1} />);
      return Number([...html.matchAll(/<svg[^>]*\swidth="([0-9.]+)"/g)][0]![1]);
    };
    expect(width(1)).toBe(CROWN_LAYOUT.sizePx.compact);
    expect(width(2)).toBe(CROWN_LAYOUT.sizePx.medium);
    expect(width(3)).toBe(CROWN_LAYOUT.sizePx.full);
  });

  it("keeps the crown centre fixed inside its region across zoom levels", () => {
    const compact = firstRectCenter(render(1), "capital-crown", "region-2");
    const full = firstRectCenter(render(3), "capital-crown", "region-2");
    expect(compact.x).toBeCloseTo(full.x, 6);
    expect(compact.y).toBeCloseTo(full.y, 6);
    const geo = GEOMETRIES.get("region-2")!;
    expect(regionContainsPoint(geo.rings, compact.x, compact.y)).toBe(true);
    expect(regionContainsPoint(geo.rings, full.x, full.y)).toBe(true);
  });

  it("keeps a constant CSS-pixel crown size at fit and maximum zoom", () => {
    // Phase 28.1 regression: crowns used to be world-scaled, growing from
    // ~2.5px at fit to ~153px at max zoom. `unitsPerPx` is world units per
    // screen pixel, so worldWidth / unitsPerPx is the real on-screen width.
    const screenWidth = (zoomRatio: number, unitsPerPx: number) => {
      const html = renderToStaticMarkup(
        <CrownLayer crowns={crowns.filter((c) => !c.mine)} zoomRatio={zoomRatio} unitsPerPx={unitsPerPx} />,
      );
      const world = Number([...html.matchAll(/<svg[^>]*\swidth="([0-9.]+)"/g)][0]![1]);
      return world / unitsPerPx;
    };
    // Real measured browser scale bands: ~1.9 upp at fit, ~0.05 at 40x.
    expect(screenWidth(1, 1.9)).toBeCloseTo(CROWN_LAYOUT.sizePx.compact, 6);
    expect(screenWidth(3, 1.9)).toBeCloseTo(CROWN_LAYOUT.sizePx.full, 6);
    expect(screenWidth(3, 0.05)).toBeCloseTo(CROWN_LAYOUT.sizePx.full, 6);
    expect(screenWidth(1, 0.05)).toBeCloseTo(CROWN_LAYOUT.sizePx.compact, 6);
  });

  it("renders no crowns when there is no capital data", () => {
    const html = renderToStaticMarkup(<CrownLayer crowns={[]} zoomRatio={1} unitsPerPx={1} />);
    expect(html).toContain('data-testid="crown-layer"');
    expect(html).not.toContain("capital-crown");
  });
});

describe("buildings toggle stays independent", () => {
  it("switching buildings off leaves all six existing layers untouched", () => {
    const off = withLayerFlag(DEFAULT_LAYERS, "buildings", false);
    expect(off.buildings).toBe(false);
    for (const key of LAYER_KEYS) if (key !== "buildings") expect(off[key], key).toBe(true);
    expect(DEFAULT_LAYERS.buildings).toBe(true); // input never mutated
    expect(withLayerFlag(off, "buildings", true)).toEqual(DEFAULT_LAYERS);
  });

  it("the crown legend shows exactly the colours the CrownLayer paints", () => {
    const ownerIds = [...buildRegionStates(REGIONMapView).values()].flatMap((s) => (s.ownerId ? [s.ownerId] : []));
    const swatches = crownSwatches(crownAssignments(ownerIds), REGIONMapView);
    const crowns = capitalCrowns(REGIONMapView, CENTROIDS, crownAssignments(ownerIds));
    for (const c of crowns) {
      const row = swatches.find((s) => s.id === c.ownerId)!;
      expect(row.color).toBe(c.color);
    }
  });
});

describe("layer panel crown legend", () => {
  it("renders one crown row per active kingdom, mine labelled and gold", () => {
    const ownerIds = [...buildRegionStates(REGIONMapView).values()].flatMap((s) => (s.ownerId ? [s.ownerId] : []));
    const assignments = crownAssignments(ownerIds);
    const swatches = crownSwatches(assignments, REGIONMapView);
    const html = renderToStaticMarkup(
      <MapLayerPanel
        flags={DEFAULT_LAYERS}
        onToggle={() => {}}
        rulers={[]}
        crowns={swatches}
        mySpawn={null}
        open
        onToggleOpen={() => {}}
      />,
    );
    expect(html).toContain('data-testid="layer-crowns"');
    expect(html).toContain("(you)");
    expect(html).toContain("Rival");
    expect(html).toContain(`fill="${MY_CROWN_COLOR}"`); // my row uses the map's gold
    expect(html).toContain(`fill="${assignments.get("p2")!.color}"`); // rival row matches the map
  });
});
