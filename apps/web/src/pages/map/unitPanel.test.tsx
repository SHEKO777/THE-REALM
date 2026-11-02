import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { RegionAttackView, RegionMapView, RegionScoutView } from "@the-realm/shared";
import { UnitPanel, type UnitActions } from "./UnitPanel";
import type { ApiError, ArmyDetailView } from "./regionWorldApi";

/**
 * Phase 28 — the own-unit selection panel. Every value below is a server-view
 * fact; these render tests prove the panel exposes the authoritative id,
 * position/destination, status, troops and recall controls, and that an
 * invalid action is explained instead of being silently offered.
 */

const REGIONMAP: RegionMapView = {
  world: { name: "main-b", kind: "region", regionCount: 7482 },
  myPlayerId: "p1",
  players: [{ id: "p1", displayName: "Me" }],
  regions: [
    { regionKey: "region-1", ownerId: "p1", isCapital: true, buildings: [], landmark: null },
    { regionKey: "region-2", ownerId: "p1", isCapital: false, buildings: [], landmark: null },
  ],
  armies: [{ id: "army-1", playerId: "p1", regionKey: "region-2", strength: 42 }],
  discoveredRegionKeys: ["region-1", "region-2"],
};

const ARMY: ArmyDetailView = {
  location: { x: 1, y: 2 },
  commander: { heroId: "h1", name: "Aria", level: 4 },
  units: [
    { type: "militia", count: 30 },
    { type: "archer", count: 12 },
  ],
  mercenaryUnits: [{ type: "knight", count: 2, expiresAt: null }],
  used: 44,
  status: "active",
  attack: 120,
  defense: 140,
  marchSpeed: 1,
};

const SCOUT: RegionScoutView = {
  hq: { regionKey: "region-1", level: 1 },
  scout: { regionKey: "region-2", status: "IDLE" },
  mission: null,
  discoveredRegionKeys: ["region-1", "region-2"],
  candidates: [],
  canLaunch: true,
  reason: null,
  recall: {
    previousRegionKey: "region-3",
    canReturnToPrevious: true,
    previousReason: null,
    canReturnToHq: true,
    hqReason: null,
    returningTo: null,
  },
};

const MARCH: RegionAttackView = {
  id: "attack-1",
  outgoing: true,
  kind: "ATTACK",
  attacker: "Me",
  defender: "Rival",
  attackerPlayerId: "p1",
  defenderPlayerId: "p2",
  fromRegion: "region-2",
  toRegion: "region-3",
  units: { militia: 15, archer: 5 },
  path: ["region-2", "region-3"],
  distanceTiles: 1,
  speed: 1,
  status: "MARCHING",
  departsAt: "2026-10-27T10:00:00.000Z",
  arrivesAt: "2026-10-27T10:00:30.000Z",
  resolvedAt: null,
  result: null,
};

const noop = { isPending: false, error: null, success: false, mutate: () => {} };
const ACTIONS: UnitActions = {
  recallScout: noop,
  cancelScout: noop,
  returnArmy: noop,
  cancelMarch: noop,
};

function render(over: Partial<Parameters<typeof UnitPanel>[0]> = {}): string {
  return renderToStaticMarkup(
    <UnitPanel
      unit={{ kind: "army", id: "army-1", mode: "stationary" }}
      scout={SCOUT}
      scoutLoading={false}
      regionmap={REGIONMAP}
      marches={[MARCH]}
      armyDetail={ARMY}
      armyDetailLoading={false}
      armyDetailError={null}
      capitalRegionKey="region-1"
      actions={ACTIONS}
      onClose={() => {}}
      {...over}
    />,
  ).replace(/<!-- -->/g, "");
}

function buttonHtml(html: string, testId: string): string {
  return html.match(new RegExp(`<button[^>]*data-testid="${testId}"[^>]*>`))?.[0] ?? "";
}

/** The real React `disabled` attribute — never the Tailwind `disabled:` class. */
function isDisabled(html: string, testId: string): boolean {
  return /\sdisabled(?:=""|\s|>)/.test(buttonHtml(html, testId));
}

describe("UnitPanel — stationary army", () => {
  it("shows the authoritative id, position, status, troops, tier and composition", () => {
    const html = render();
    expect(html).toContain('data-unit-kind="army"');
    expect(html).toContain('data-unit-id="army-1"');
    expect(html).toContain('data-mode="stationary"');
    expect(html).toContain("Aria&#x27;s host");
    expect(html).toContain("id army-1");
    expect(html).toContain('data-testid="unit-position"');
    expect(html).toContain("region-2");
    expect(html).toContain('data-testid="unit-status"');
    expect(html).toContain("active");
    expect(html).toContain('data-testid="unit-troops"');
    expect(html).toContain("42");
    expect(html).toContain("tier 1");
    expect(html).toContain("militia");
    expect(html).toContain("mercenary");
    expect(html).toContain("120 atk / 140 def");
  });

  it("offers Return to Kingdom off the capital and explains the same-region refusal", () => {
    const away = render();
    expect(isDisabled(away, "unit-return-army")).toBe(false);
    expect(away).toContain("MOVE march");

    const atCapital = render({
      regionmap: {
        ...REGIONMAP,
        armies: [{ id: "army-1", playerId: "p1", regionKey: "region-1", strength: 42 }],
      },
    });
    expect(isDisabled(atCapital, "unit-return-army")).toBe(true);
    expect(atCapital).toContain("already standing at your capital");
  });

  it("surfaces real server errors and stale selections", () => {
    const err = { code: "OWN_TARGET", message: "You already own that region.", status: 409 } as ApiError;
    const failure = render({ actions: { ...ACTIONS, returnArmy: { ...noop, error: err } } });
    expect(failure).toContain("You already own that region.");

    const stale = render({ regionmap: { ...REGIONMAP, armies: [] } });
    expect(stale).toContain('data-testid="unit-stale"');
    expect(stale).toContain("no longer standing");
  });

  it("never invents a destination for a standing host", () => {
    const html = render();
    expect(html).toContain("Destination:");
    expect(html).toContain("none (standing)");
  });
});

describe("UnitPanel — scout", () => {
  it("offers both explicit return destinations for an idle field scout", () => {
    const html = render({ unit: { kind: "scout" } });
    expect(html).toContain('data-unit-kind="scout"');
    expect(html).toContain('data-testid="unit-scout-idle"');
    expect(html).toContain("region-2");
    expect(html).toContain('data-testid="unit-scout-previous-region"');
    expect(html).toContain("region-3");
    expect(html).toContain("Return to Previous Region");
    expect(html).toContain("Return to Scout Camp");
    expect(isDisabled(html, "unit-return-scout-previous")).toBe(false);
    expect(isDisabled(html, "unit-return-scout-camp")).toBe(false);
  });

  it("explains a disabled camp return at camp and a missing HQ without redirecting to camp", () => {
    const atHq = render({
      unit: { kind: "scout" },
      scout: {
        ...SCOUT,
        scout: { regionKey: "region-1", status: "IDLE" },
        recall: {
          ...SCOUT.recall,
          canReturnToHq: false,
          hqReason: "This scout is already at the Scout camp.",
        },
      },
    });
    expect(isDisabled(atHq, "unit-return-scout-camp")).toBe(true);
    expect(atHq).toContain("already at the Scout camp");

    const noHq = render({
      unit: { kind: "scout" },
      scout: {
        ...SCOUT,
        hq: null,
        scout: { regionKey: "region-2", status: "IDLE" },
        recall: {
          ...SCOUT.recall,
          canReturnToHq: false,
          hqReason: "Build a Scout Headquarters before recalling a scout.",
        },
      },
    });
    expect(isDisabled(noHq, "unit-return-scout-camp")).toBe(true);
    expect(isDisabled(noHq, "unit-return-scout-previous")).toBe(false);
    expect(noHq).toContain("Build a Scout Headquarters");
  });

  it("returns an active mission to either destination and shows its route", () => {
    const html = render({
      unit: { kind: "scout" },
      scout: {
        ...SCOUT,
        scout: { regionKey: "region-1", status: "MOVING" },
        mission: {
          id: "m1",
          originRegionKey: "region-1",
          targetRegionKey: "region-2",
          route: ["region-1", "region-2"],
          routeIndex: 0,
          startFraction: 0,
          status: "MOVING",
          departsAt: "2026-10-27T10:00:00.000Z",
          arrivesAt: "2026-10-27T10:00:30.000Z",
          discoveryEndsAt: "2026-10-27T10:00:35.000Z",
          completedAt: null,
          cancelledAt: null,
        },
      },
    });
    expect(html).toContain('data-testid="unit-scout-mission"');
    expect(html).toContain("region-1 → region-2");
    expect(html).toContain("No discovery is granted");
    expect(html).toContain("Return to Previous Region");
    expect(html).toContain("Return to Scout Camp");
    expect(isDisabled(html, "unit-return-scout-previous")).toBe(false);
    expect(isDisabled(html, "unit-return-scout-camp")).toBe(false);
  });

  it("shows a server recall error verbatim", () => {
    const err = { code: "SCOUT_BUSY", message: "Your scout is on a mission.", status: 409 } as ApiError;
    const html = render({
      unit: { kind: "scout" },
      actions: { ...ACTIONS, recallScout: { ...noop, error: err } },
    });
    expect(html).toContain("Your scout is on a mission.");
  });
});

describe("UnitPanel — marching army", () => {
  const unit = { kind: "army" as const, id: "attack-1", mode: "marching" as const };

  it("shows destination, status, troops and a real Recall army command", () => {
    const html = render({ unit, armyDetail: null });
    expect(html).toContain('data-mode="marching"');
    expect(html).toContain('data-testid="unit-position"');
    expect(html).toContain("region-2");
    expect(html).toContain('data-testid="unit-destination"');
    expect(html).toContain("region-3");
    expect(html).toContain("MARCHING");
    expect(html).toContain("20");
    expect(isDisabled(html, "unit-recall-army")).toBe(false);
  });

  it("disables recall for an incoming or resolved march and explains why", () => {
    const incoming = render({
      unit,
      marches: [{ ...MARCH, outgoing: false }],
      armyDetail: null,
    });
    expect(isDisabled(incoming, "unit-recall-army")).toBe(true);
    expect(incoming).toContain("Only your own march can be recalled");

    const resolved = render({
      unit,
      marches: [{ ...MARCH, status: "RESOLVED" }],
      armyDetail: null,
    });
    expect(isDisabled(resolved, "unit-recall-army")).toBe(true);
    expect(resolved).toContain("already resolved");
  });

  it("shows a stale march message after a successful recall removes the row", () => {
    const html = render({
      unit,
      marches: [],
      armyDetail: null,
      actions: { ...ACTIONS, cancelMarch: { ...noop, success: true } },
    });
    expect(html).toContain('data-testid="unit-stale"');
    expect(html).toContain("Recall ordered (server confirmed)");
  });
});
