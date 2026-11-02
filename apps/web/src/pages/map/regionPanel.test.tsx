import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { RegionMapView, RegionStrongholdView } from "@the-realm/shared";
import { RegionInfoPanel, type PanelMutations } from "./RegionInfoPanel";
import type { ApiError, RegionBuildingsView } from "./regionWorldApi";
import { marchEndpoints } from "../BattlesPage";

/**
 * Map Phase 13C render tests (node env, no DOM deps): components are rendered
 * to static markup and asserted on. Interactive flows (clicks, queries) are
 * covered by the pure-logic tests and the manual browser pass.
 */

const regionmap: RegionMapView = {
  world: { name: "main-b", kind: "region", regionCount: 7482 },
  myPlayerId: "p1",
  players: [
    { id: "p1", displayName: "Me" },
    { id: "p2", displayName: "Rival" },
  ],
  regions: [{ regionKey: "region-7", ownerId: "p1", isCapital: true, buildings: [], landmark: null }],
  armies: [],
  discoveredRegionKeys: ["region-7"],
};

const stronghold: RegionStrongholdView = {
  regionKey: "region-7",
  terrain: "plains",
  isCapital: true,
  landmark: null,
  heldBy: { id: "p1", displayName: "Me", archetype: "warden", level: 3 },
  fortification: 4,
  buildings: [{ type: "keep", name: "Keep", level: 1 }],
  strategicValue: [{ resource: "gold", perHour: 12 }],
  intel: { band: "AVERAGE", youStronger: true },
  yourGarrison: { regionKey: "region-1", units: [{ type: "militia", count: 20 }] },
  garrisonMarch: null,
  conquest: {
    regionKey: "region-7",
    conquerable: true,
    adjacent: true,
    reasons: [{ code: "CONQUERABLE", message: "This region can be conquered." }],
    march: { fromRegion: "region-1", steps: 2, cost: 12, estimatedMs: 3_600_000 },
    heldBy: { displayName: "Me" },
    isCapital: true,
    terrain: "plains",
  },
};

const buildings: RegionBuildingsView = {
  tile: { regionKey: "region-7", isCapital: true, owner: { displayName: "Me" } },
  isOwner: true,
  slotsUsed: 1,
  slots: 6,
  buildings: [{ type: "keep", level: 1 }],
  available: [
    {
      type: "keep",
      name: "Keep",
      description: "Seat of power.",
      level: 1,
      maxLevel: 5,
      produces: null,
      basePerHourPerLevel: 0,
      ratePerHour: 0,
      nextRatePerHour: 0,
      nextCost: { gold: 120, wood: 40, stone: 10 },
    },
    {
      type: "farm",
      name: "Farm",
      description: "Grows food.",
      level: 0,
      maxLevel: 5,
      produces: "food",
      basePerHourPerLevel: 30,
      ratePerHour: 0,
      nextRatePerHour: 30,
      nextCost: { gold: 50, wood: 20, stone: 0 },
    },
  ],
};

const noopMutations: PanelMutations = {
  construct: { isPending: false, error: null, mutate: () => {} },
  upgrade: { isPending: false, error: null, mutate: () => {} },
  launch: { isPending: false, error: null, mutate: () => {} },
};

function renderPanel(over: Partial<Parameters<typeof RegionInfoPanel>[0]> = {}): string {
  // React SSR inserts `<!-- -->` between interpolated text segments; strip
  // them so the assertions read like the visible text. By default this helper
  // opens ALL sections so the content assertions below stay readable; the
  // compact-default behaviour is tested separately with `openSections` unset.
  return renderToStaticMarkup(
    <RegionInfoPanel
      regionKey="region-7"
      regionmap={regionmap}
      stronghold={stronghold}
      strongholdError={null}
      strongholdLoading={false}
      buildings={buildings}
      buildingsError={null}
      buildingsLoading={false}
      mutations={noopMutations}
      onClose={() => {}}
      openSections={{ info: true, buildings: true, march: true }}
      {...over}
    />,
  ).replace(/<!-- -->/g, "");
}

describe("RegionInfoPanel", () => {
  it("renders the real region key, capital badge and owner from server data", () => {
    const html = renderPanel();
    expect(html).toContain("region-7");
    expect(html).toContain("Capital");
    expect(html).toContain("Yours");
    expect(html).toContain("plains");
  });

  it("shows the server's own slot counts (6 capital / 3 normal come from the API)", () => {
    const html = renderPanel();
    expect(html).toContain("1/6 slots");
    const normal = renderPanel({
      buildings: { ...buildings, slots: 3, slotsUsed: 0 },
      stronghold: { ...stronghold, isCapital: false },
    });
    expect(normal).toContain("0/3 slots");
  });

  it("shows costs and actions only the server authorized", () => {
    const html = renderPanel();
    expect(html).toContain("Build (gold 50 · wood 20)");
    expect(html).toContain("Upgrade (gold 120 · wood 40 · stone 10)");
  });

  it("shows conquest guidance and march estimate verbatim from the server", () => {
    const html = renderPanel();
    expect(html).toContain("This region can be conquered.");
    expect(html).toMatch(/March estimate: 2 regions/);
  });

  it("never renders synthetic coordinates", () => {
    const html = renderPanel();
    expect(html).not.toContain("100000");
    expect(html).not.toMatch(/\(10\d{4},/);
  });

  it("offers no launch without a server-reported garrison", () => {
    const html = renderPanel({ stronghold: { ...stronghold, yourGarrison: null } });
    expect(html).toContain("No garrison");
    expect(html).not.toContain('data-testid="panel-launch"');
  });

  it("disables launch until units are entered, then targets the selected region", () => {
    const html = renderPanel();
    const btn = html.match(/<button[^>]*data-testid="panel-launch"[^>]*>/)?.[0] ?? "";
    expect(btn).toContain("disabled");
    expect(html).toContain("Garrison at");
    expect(html).toContain("region-1"); // garrison origin, region ids only
  });

  it("surfaces server errors and world-isolation banners", () => {
    const err = { code: "NO_ROUTE", message: "No path", status: 400 } as ApiError;
    const html = renderPanel({ stronghold: null, strongholdError: err });
    expect(html).toContain("No march route");
    expect(html).toContain("No path");
  });

  it("ignores anything that is not a real region key (defensive)", () => {
    const html = renderPanel({ regionKey: "100000,0" });
    expect(html).toBe("");
  });
});

describe("RegionInfoPanel — compact redesign (this task)", () => {
  it("defaults to a short panel: info open, buildings & march collapsed with summaries", () => {
    const html = renderPanel({ openSections: undefined });
    // All three section toggles exist…
    expect(html).toContain('data-testid="section-info-toggle"');
    expect(html).toContain('data-testid="section-buildings-toggle"');
    expect(html).toContain('data-testid="section-march-toggle"');
    expect(html.match(/aria-expanded="true"/g)?.length).toBe(1); // info only
    expect(html.match(/aria-expanded="false"/g)?.length).toBe(2); // buildings + march
    // …server summaries stay visible while collapsed…
    expect(html).toContain("1/6 slots");
    expect(html).toContain("region-1"); // garrison summary in the March header
    // …and the collapsed BODIES are not rendered at all (no tall action list):
    expect(html).toContain("March estimate: 2 regions"); // info body (open) is shown
    expect(html).not.toContain("Build (gold 50 · wood 20)");
    expect(html).not.toContain("Upgrade (gold 120 · wood 40 · stone 10)");
    expect(html).not.toContain('data-testid="panel-launch"');
    expect(html).not.toContain("Garrison at");
  });

  it("is narrow (w-72) instead of the old full-width rail (sm:w-96)", () => {
    const html = renderPanel();
    expect(html).toContain("w-72");
    expect(html).not.toContain("sm:w-96");
  });

  it("collapses the whole panel to a region-key pill and back", () => {
    const expanded = renderPanel();
    expect(expanded).toContain('data-testid="panel-collapse"');
    expect(expanded).toContain('data-collapsed="false"');

    const pill = renderPanel({ initialCollapsed: true });
    expect(pill).toContain('data-testid="panel-expand"');
    expect(pill).toContain('data-collapsed="true"');
    expect(pill).toContain('data-testid="panel-region-key"');
    expect(pill).toContain("region-7");
    expect(pill).not.toContain('data-testid="panel-collapse"');
    expect(pill).not.toContain("Buildings");
    expect(pill).not.toContain('data-testid="panel-launch"');
    expect(pill).not.toContain("aria-expanded"); // no section chrome in the pill
  });

  it("renders only the sections asked open (per-section state)", () => {
    const html = renderPanel({ openSections: { info: false, buildings: true, march: false } });
    expect(html.match(/aria-expanded="true"/g)?.length).toBe(1); // buildings only
    expect(html).not.toContain("March estimate"); // info body hidden
    expect(html).toContain("Build (gold 50 · wood 20)"); // buildings body shown
    expect(html).not.toContain('data-testid="panel-launch"'); // march body hidden
  });

  it("keeps selection-safe behaviour: real keys only, no synthetic coords, in every state", () => {
    for (const html of [
      renderPanel({ openSections: undefined }),
      renderPanel({ initialCollapsed: true }),
      renderPanel({ openSections: { info: true, buildings: true, march: true } }),
    ]) {
      expect(html).toContain("region-7");
      expect(html).not.toContain("100000");
      expect(html).not.toMatch(/\(10\d{4},/);
    }
  });
});

describe("BattlesPage endpoints (region rows never show coordinates)", () => {
  const row = { fromX: 100001, fromY: 0, toX: 100002, toY: 0 };

  it("shows region ids for region-world rows", () => {
    const text = marchEndpoints({ ...row, fromRegion: "region-1", toRegion: "region-2" });
    expect(text).toBe("region-1 → region-2");
    expect(text).not.toContain("100000");
  });

  it("keeps coordinates for legacy grid rows", () => {
    expect(marchEndpoints({ ...row, fromRegion: null, toRegion: null })).toBe("(100001,0) → (100002,0)");
  });
});
