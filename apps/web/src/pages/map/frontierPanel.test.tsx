import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { RegionScoutView } from "@the-realm/shared";
import { FrontierPanel } from "./FrontierPanel";
import type { ApiError } from "./regionWorldApi";

/**
 * Phase 25 — the fogged-region panel. SSR assertions only: the panel is the
 * single place a hidden region may talk to the player, and it must carry no
 * owner/terrain/building/garrison data (it has no props for them and the
 * server sends none), while still offering real frontier actions.
 */

const apiErr = (message: string) => ({ code: "CONFLICT", message, status: 409 }) as ApiError;

const idle = (over: { isPending?: boolean; error?: ApiError | null } = {}) => ({
  isPending: false,
  error: null as ApiError | null,
  mutate: () => {},
  ...over,
});

function scout(over: Partial<RegionScoutView> = {}): RegionScoutView {
  return {
    hq: { regionKey: "region-100", level: 1 },
    scout: { regionKey: "region-100", status: "IDLE" },
    mission: null,
    discoveredRegionKeys: ["region-100", "region-101"],
    candidates: [
      { targetRegionKey: "region-2", steps: 3, fromRegionKey: "region-101" },
      { targetRegionKey: "region-3", steps: 1, fromRegionKey: "region-101" },
    ],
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
    ...over,
  };
}

function render(over: Partial<Parameters<typeof FrontierPanel>[0]> = {}): string {
  return renderToStaticMarkup(
    <FrontierPanel
      regionKey="region-2"
      scout={scout()}
      loading={false}
      error={null}
      launch={idle()}
      cancel={idle()}
      onClose={() => {}}
      {...over}
    />,
  ).replace(/<!-- -->/g, "");
}

function isDisabled(html: string, testId: string): boolean {
  const button = html.match(new RegExp(`<button[^>]*data-testid="${testId}"[^>]*>`))?.[0] ?? "";
  return /\sdisabled(?:=""|\s|>)/.test(button);
}

describe("FrontierPanel", () => {
  it("renders only fog framing for a hidden region, with no gameplay intel", () => {
    const html = render();
    expect(html).toContain('data-testid="frontier-panel"');
    expect(html).toContain('data-region-key="region-2"');
    expect(html).toContain('data-testid="frontier-region-key"');
    expect(html).toContain("region-2");
    expect(html).toContain('data-testid="frontier-fog-badge"');
    expect(html).toContain("Unexplored");
    expect(html).toContain('data-testid="frontier-fog-copy"');
    expect(html).toContain("under fog");
    // The panel cannot even receive an owner name, terrain, keep, garrison or
    // capital flag, so none can appear in the DOM.
    expect(html).not.toContain("RivalOwner");
    expect(html).not.toContain("Keep");
    expect(html).not.toContain("garrison of");
    expect(html).not.toContain("isCapital");
  });

  it("offers a real frontier launch with the documented scout clock", () => {
    const html = render();
    expect(html).toContain('data-testid="frontier-candidate"');
    expect(html).toContain("Known frontier");
    expect(html).toContain("3 regions"); // pluralised from the server's steps
    expect(html).toContain("30s ride + 5s survey");
    expect(html).toContain('data-testid="frontier-launch"');
    expect(html).toContain("Send scout here");
    expect(html).toContain('data-testid="frontier-candidates"');
    expect(html).toContain('data-testid="frontier-candidate-key"');
    expect(html).toContain("region-3");
    expect(html).not.toContain('data-testid="frontier-no-hq"');
    expect(html).not.toContain('data-testid="frontier-mission"');
  });

  it("explains the headquarters cost/prerequisite when none exists", () => {
    const html = render({
      scout: scout({ hq: null, scout: null, candidates: [], canLaunch: false, reason: "NO_SCOUT_HQ" }),
    });
    expect(html).toContain('data-testid="frontier-no-hq"');
    expect(html).toContain("Scout Headquarters");
    expect(html).toContain("150 gold");
    expect(html).toContain("100 wood");
    expect(html).toContain("50 stone");
    expect(html).toContain("one per ruler, level 1");
    expect(html).not.toContain('data-testid="frontier-launch"');
    expect(html).not.toContain('data-testid="frontier-return-camp"');
    expect(html).not.toContain('data-testid="frontier-return-previous"');
  });

  it("gate-keeps a region that is hidden but not on the discovered frontier", () => {
    const html = render({
      regionKey: "region-4",
      scout: scout({ candidates: [{ targetRegionKey: "region-3", steps: 1, fromRegionKey: "region-101" }] }),
    });
    expect(html).toContain('data-testid="frontier-not-candidate"');
    expect(html).toContain("not on your known frontier");
    expect(html).not.toContain('data-testid="frontier-launch"');
  });

  it("shows the persisted mission and a recall action, not a second launch", () => {
    const html = render({
      scout: scout({
        mission: {
          id: "mission-9",
          originRegionKey: "region-100",
          targetRegionKey: "region-2",
          route: ["region-100", "region-101", "region-2"],
          routeIndex: 1,
          startFraction: 0,
          status: "MOVING",
          departsAt: new Date(Date.now() + 1000).toISOString(),
          arrivesAt: new Date(Date.now() + 21_000).toISOString(),
          discoveryEndsAt: new Date(Date.now() + 26_000).toISOString(),
          completedAt: null,
          cancelledAt: null,
        },
      }),
    });
    expect(html).toContain('data-testid="frontier-mission"');
    expect(html).toContain("Scout riding to");
    expect(html).toContain("region-2");
    expect(html).toContain("2 regions");
    expect(html).toContain('data-testid="frontier-return-previous"');
    expect(html).toContain('data-testid="frontier-return-camp"');
    expect(html).toContain("Return to Previous Region");
    expect(html).toContain("Return to Scout Camp");
    expect(html).not.toContain('data-testid="frontier-launch"');
    expect(html).not.toContain('data-testid="frontier-candidates"');
  });

  it("shows a RETURNING mission as a timed ride to its explicit destination", () => {
    const html = render({
      scout: scout({
        recall: {
          previousRegionKey: "region-3",
          canReturnToPrevious: false,
          previousReason: "The scout is already returning to the Scout camp.",
          canReturnToHq: false,
          hqReason: "The scout is already returning to the Scout camp.",
          returningTo: "hq",
        },
        mission: {
          id: "mission-10",
          originRegionKey: "region-2",
          targetRegionKey: "region-100",
          route: ["region-2", "region-101", "region-100"],
          routeIndex: 1,
          startFraction: 0.25,
          status: "RETURNING",
          departsAt: new Date(Date.now() + 1000).toISOString(),
          arrivesAt: new Date(Date.now() + 21_000).toISOString(),
          discoveryEndsAt: new Date(Date.now() + 21_000).toISOString(),
          completedAt: null,
          cancelledAt: null,
        },
      }),
    });
    expect(html).toContain('data-testid="frontier-mission"');
    expect(html).toContain('data-status="RETURNING"');
    expect(html).toContain("Scout returning to the Scout camp");
    expect(html).toContain("region-100");
    expect(html).toContain("arrives");
    expect(html).toContain("server-owned");
    expect(isDisabled(html, "frontier-return-previous")).toBe(true);
    expect(isDisabled(html, "frontier-return-camp")).toBe(true);
    expect(html).not.toContain('data-testid="frontier-launch"');
  });

  it("shows loading, read errors and action errors without leaking anything else", () => {
    const loading = render({ loading: true, scout: null });
    expect(loading).toContain("Checking your scout");

    const readError = render({ scout: null, error: apiErr("Scout state unavailable.") });
    expect(readError).toContain("Scout state unavailable.");
    expect(readError).not.toContain('data-testid="frontier-candidate"');

    const actionError = render({ launch: idle({ error: apiErr("That region is not on the frontier.") }) });
    expect(actionError).toContain('data-testid="frontier-error"');
    expect(actionError).toContain("not on the frontier");
  });
});
