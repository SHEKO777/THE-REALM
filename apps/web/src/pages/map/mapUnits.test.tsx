import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { RegionScoutView } from "@the-realm/shared";
import type { MarchRowView, MovingMarchMarker, ScoutMapMarker, StationaryArmyMarker } from "./regionWorld";
import { FogLayer, MovingArmyLayer, ScoutLayer, StationaryArmyLayer } from "./MapUnitLayers";
import { BattleVignetteLayer, type BattleFx } from "./MapBattleVignette";
import { MapUnitMotionOverlay } from "./MapUnitMotionOverlay";

/**
 * Phase 27 render tests (node env). The scout and every army soldier expose
 * separate articulated limb groups; army tiers produce bounded, distinct
 * formations; idle/arrived units do not march; the motion overlay paints its
 * own opaque fog after the units.
 */

const countOf = (html: string, needle: string) => html.split(needle).length - 1;
const phasesOf = (html: string) =>
  [...html.matchAll(/data-phase="([^"]+)"/g)].map((m) => m[1]!);

describe("FogLayer", () => {
  it("renders one combined pointer-transparent fog path with the hidden count", () => {
    const d = "M0 0 L10 0 L10 10 ZM20 20 L30 20 L30 30 Z";
    const html = renderToStaticMarkup(<FogLayer d={d} count={2} />);
    expect(html).toContain('data-testid="fog-layer"');
    expect(html).toContain('data-fog-count="2"');
    expect(html).toContain('pointer-events="none"');
    expect(html).toContain('fill-rule="evenodd"');
    expect(html.match(/<path/g)).toHaveLength(1); // one cheap fill, not one node per region
    expect(html).toContain("M0 0 L10 0 L10 10 Z");
  });

  it("uses a fully opaque neutral charcoal fill with no transparency or filter", () => {
    const html = renderToStaticMarkup(<FogLayer d="M0 0 L10 0 L10 10 Z" count={1} />);
    expect(html).toContain('fill="#343434"');
    expect(html).toContain('fill-opacity="1"');
    expect(html).toContain('stroke="#4a4a4a"');
    expect(html).toContain('stroke-opacity="0.9"');
    expect(html).not.toContain('fill-opacity="0.93"');
    expect(html).not.toContain("filter=");
  });

  it("draws nothing before the authenticated discovery view exists", () => {
    expect(renderToStaticMarkup(<FogLayer d="" count={0} />)).toBe("");
  });
});

const SCOUT: ScoutMapMarker = {
  regionKey: "region-2",
  x: 120,
  y: 80,
  status: "MOVING",
  moving: true,
  walking: true,
  heading: 0,
  progress: 0.5,
  visible: true,
};

describe("ScoutLayer — articulated walk cycle", () => {
  it("draws a mounted-free foot scout with alternating articulated legs and arms", () => {
    // now=205ms is a quarter of the 820ms cycle: maximum stride.
    const html = renderToStaticMarkup(
      <ScoutLayer marker={SCOUT} routeRuns={[[0, 0, 10, 10, 20, 20]]} unitsPerPx={2} color="#d4a017" now={205} />,
    );
    expect(html).toContain('data-testid="scout-layer"');
    expect(html).toContain('data-testid="scout-marker"');
    expect(html).toContain('data-testid="scout-figure"');
    expect(html).toContain('data-region-key="region-2"');
    expect(html).toContain('data-status="MOVING"');
    expect(html).toContain('data-moving="1"');
    expect(html).toContain('data-walking="1"');
    expect(html).toContain('data-heading="0.000"');
    expect(html).toContain('transform="translate(120 80) scale(2.7)"'); // 2 units/px * 1.35
    expect(html).toContain('points="0,0 10,10 20,20"');
    expect(html).toContain('stroke-dasharray="3 5"');
    expect(html).toContain("#d4a017"); // owner's kingdom colour on cloak/hood
    expect(html).toContain("Frontier scout");
    // Genuine limb groups, with opposite phases — not whole-image translation.
    expect(html).toContain('data-limb="scout-leg-front"');
    expect(html).toContain('data-limb="scout-leg-back"');
    expect(html).toContain('data-limb="scout-arm-front"');
    expect(html).toContain('data-limb="scout-arm-back"');
    expect(html).toContain('data-limb="scout-leg-front" data-angle="30.0"');
    expect(html).toContain('data-limb="scout-leg-back" data-angle="-30.0"');
    expect(html).toContain('data-limb="scout-arm-front" data-angle="-24.0"');
    expect(html).toContain('data-limb="scout-arm-back" data-angle="24.0"');
  });

  it("switches to a fixed idle pose when the mission stops", () => {
    const html = renderToStaticMarkup(
      <ScoutLayer marker={{ ...SCOUT, status: "IDLE", moving: false, walking: false }} routeRuns={[]} unitsPerPx={1} now={205} />,
    );
    expect(html).toContain('data-walking="0"');
    expect(html).toContain('data-limb="scout-leg-front" data-angle="-2.0"');
    expect(html).toContain("idle, at rest");
  });

  it("mirrors the figure for westward travel without detaching it from the map", () => {
    const html = renderToStaticMarkup(
      <ScoutLayer marker={{ ...SCOUT, heading: Math.PI }} routeRuns={[]} unitsPerPx={1} now={205} />,
    );
    expect(html).toContain("transform:scaleX(-1)");
    expect(html).toContain('transform="translate(120 80) scale(1.35)"');
  });

  it("omits the scout entirely while it is inside fog", () => {
    const html = renderToStaticMarkup(
      <ScoutLayer marker={{ ...SCOUT, visible: false }} routeRuns={[]} unitsPerPx={1} />,
    );
    expect(html).not.toContain('data-testid="scout-marker"');
    expect(html).toContain('data-testid="scout-layer"');
  });

  it("converts the live units-per-pixel through the shared marker factor", () => {
    // At max zoom the page passes markerScale=1: the old working-zoom size.
    const near = renderToStaticMarkup(
      <ScoutLayer marker={SCOUT} routeRuns={[]} unitsPerPx={1} markerScale={1} />,
    );
    // At fit the page passes ~0.42: the same figure is now smaller on screen.
    const far = renderToStaticMarkup(
      <ScoutLayer marker={SCOUT} routeRuns={[]} unitsPerPx={4} markerScale={0.42} />,
    );
    expect(near).toContain("scale(1.35)");
    expect(far).toMatch(/scale\(2\.268[0-9]*\)/); // 4 * 1.35 * 0.42
    // A bad/absent factor falls back to the full working-zoom size.
    const fallback = renderToStaticMarkup(
      <ScoutLayer marker={SCOUT} routeRuns={[]} unitsPerPx={1} markerScale={Number.NaN} />,
    );
    expect(fallback).toContain("scale(1.35)");
  });
});

const MOVING: MovingMarchMarker = {
  id: "march-1",
  x: 40,
  y: 60,
  outgoing: false,
  kind: "ATTACK",
  strength: 23,
  ownerPlayerId: "p2",
  fromRegion: "region-1",
  toRegion: "region-2",
  segmentIndex: 0,
  heading: 0,
  progress: 0.5,
  marching: true,
};

describe("MovingArmyLayer — multi-soldier march and visual tiers", () => {
  it("draws a tiered formation of individually articulated soldiers", () => {
    const html = renderToStaticMarkup(
      <MovingArmyLayer markers={[MOVING]} colors={new Map([["p2", "#7c3f8a"]])} unitsPerPx={1} now={205} />,
    );
    expect(html).toContain('data-testid="moving-army-layer"');
    expect(html).toContain('data-testid="moving-army"');
    expect(html).toContain('data-march-id="march-1"');
    expect(html).toContain('data-region-key="region-2"');
    expect(html).toContain('data-tier="1"');
    expect(html).toContain('data-soldiers="4"');
    expect(html).toContain('data-marching="1"');
    expect(html).toContain('transform="translate(40 60)"');
    expect(html).toContain("#7c3f8a");
    expect(html).toContain("Rival army — 23 troops");
    expect(countOf(html, 'data-testid="army-soldier"')).toBe(4);
    expect(countOf(html, 'data-limb="army-leg-front"')).toBe(4);
    expect(countOf(html, 'data-limb="army-leg-back"')).toBe(4);
    expect(countOf(html, 'data-limb="army-arm-weapon"')).toBe(4);
    expect(countOf(html, 'data-limb="army-arm-shield"')).toBe(4);
    // Four soldiers, four different phase offsets.
    expect(new Set(phasesOf(html)).size).toBe(4);
    expect(html).not.toContain("Frontier scout");
  });

  it("maps every authoritative boundary to exactly one of five visual tiers", () => {
    const expected: [number, number, number][] = [
      [1, 1, 4],
      [100, 1, 4],
      [101, 2, 9],
      [1000, 2, 9],
      [1001, 3, 12],
      [10_000, 3, 12],
      [10_001, 4, 20],
      [100_000, 4, 20],
      [100_001, 5, 28],
    ];
    for (const [strength, tier, soldiers] of expected) {
      const html = renderToStaticMarkup(
        <MovingArmyLayer markers={[{ ...MOVING, strength }]} colors={new Map()} unitsPerPx={1} now={205} />,
      );
      expect(html).toContain(`data-tier="${tier}"`);
      expect(html).toContain(`data-soldiers="${soldiers}"`);
      expect(countOf(html, 'data-testid="army-soldier"')).toBe(soldiers);
    }
  });

  it("keeps the largest host within the strict screen-space and soldier caps", () => {
    const html = renderToStaticMarkup(
      <MovingArmyLayer
        markers={[{ ...MOVING, strength: 1_000_000 }]}
        colors={new Map()}
        unitsPerPx={3}
        now={205}
      />,
    );
    expect(html).toContain('data-tier="5"');
    expect(html).toContain('data-soldiers="28"');
    expect(countOf(html, 'data-testid="army-soldier"')).toBe(28);
    expect(new Set(phasesOf(html)).size).toBe(28);
    expect(countOf(html, 'data-standard="1"')).toBeGreaterThanOrEqual(1); // bearer + figure attrs
    const width = Number(html.match(/data-formation-width="([^"]+)"/)?.[1]);
    const height = Number(html.match(/data-formation-height="([^"]+)"/)?.[1]);
    expect(width).toBeLessThanOrEqual(88);
    expect(height).toBeLessThanOrEqual(84);
    // 28 soldiers × 4 limbs = 112 animated limb groups, both legs still present.
    expect(countOf(html, 'data-limb="army-leg-front"')).toBe(28);
    expect(countOf(html, 'data-limb="army-leg-back"')).toBe(28);
  });

  it("freezes the march cycle on arrival while keeping the formation visible", () => {
    const html = renderToStaticMarkup(
      <MovingArmyLayer
        markers={[{ ...MOVING, marching: false, progress: 1 }]}
        colors={new Map()}
        unitsPerPx={1}
        now={205}
      />,
    );
    expect(html).toContain('data-marching="0"');
    expect(html).toContain('data-testid="soldier-figure" data-walking="0"');
    expect(countOf(html, 'data-testid="army-soldier"')).toBe(4);
  });

  it("honours reduced motion while still showing the unit's correct state", () => {
    const html = renderToStaticMarkup(
      <MovingArmyLayer markers={[MOVING]} colors={new Map()} unitsPerPx={1} now={205} reducedMotion />,
    );
    expect(html).toContain('data-marching="0"');
    expect(html).toContain('data-walking="0"');
    expect(html).toContain("Rival army — 23 troops");
  });

  it("uses the dedicated own colour for outgoing hosts regardless of the rival palette", () => {
    const html = renderToStaticMarkup(
      <MovingArmyLayer markers={[{ ...MOVING, outgoing: true }]} colors={new Map([["p2", "#7c3f8a"]])} unitsPerPx={1} />,
    );
    expect(html).toContain("Your army — 23 troops");
    expect(html).toContain("#ffd166");
    expect(html).not.toContain("#7c3f8a");
  });

  it("renders no layer content for a unit the page already filtered into fog", () => {
    const html = renderToStaticMarkup(<MovingArmyLayer markers={[]} colors={new Map()} unitsPerPx={1} />);
    expect(html).toContain('data-testid="moving-army-layer"');
    expect(html).not.toContain('data-testid="moving-army"');
  });

  it("labels a zero-count relocation host without claiming '0 troops'", () => {
    const html = renderToStaticMarkup(
      <MovingArmyLayer
        markers={[{ ...MOVING, outgoing: true, kind: "MOVE", strength: 0 }]}
        colors={new Map()}
        unitsPerPx={1}
      />,
    );
    expect(html).toContain("Your host");
    expect(html).not.toContain("0 troops");
    expect(html).toContain('data-tier="1"');
  });
});

const MARCH_ROW: MarchRowView = {
  id: "overlay-march",
  status: "MARCHING",
  outgoing: true,
  kind: "ATTACK",
  attacker: "Me",
  defender: "Rival",
  attackerPlayerId: "p1",
  defenderPlayerId: "p2",
  fromRegion: "region-1",
  toRegion: "region-2",
  route: ["region-1", "region-2"],
  units: { militia: 250 },
  departsAt: new Date(Date.now() - 30_000).toISOString(),
  arrivesAt: new Date(Date.now() + 30_000).toISOString(),
  resolvedAt: null,
  result: null,
};

const SCOUT_VIEW: RegionScoutView = {
  hq: { regionKey: "region-1", level: 1 },
  scout: { regionKey: "region-2", status: "MOVING" },
  mission: {
    id: "mission-1",
    originRegionKey: "region-1",
    targetRegionKey: "region-2",
    route: ["region-1", "region-2"],
    routeIndex: 0,
    startFraction: 0,
    status: "MOVING",
    departsAt: new Date(Date.now() - 30_000).toISOString(),
    arrivesAt: new Date(Date.now() + 30_000).toISOString(),
    discoveryEndsAt: new Date(Date.now() + 60_000).toISOString(),
    completedAt: null,
    cancelledAt: null,
  },
  discoveredRegionKeys: ["region-1"],
  candidates: [],
  canLaunch: false,
  reason: "SCOUT_BUSY",
  recall: {
    previousRegionKey: "region-1",
    canReturnToPrevious: true,
    previousReason: null,
    canReturnToHq: true,
    hqReason: null,
    returningTo: null,
  },
};

describe("MapUnitMotionOverlay", () => {
  const anchors = new Map([
    ["region-1", { x: 0, y: 0 }],
    ["region-2", { x: 100, y: 0 }],
  ]);

  it("renders authoritative moving units and paints its own fog after them", () => {
    const html = renderToStaticMarkup(
      <MapUnitMotionOverlay
        enabled
        viewBox="0 0 200 200"
        unitsPerPx={2}
        showScout
        showArmies
        scout={SCOUT_VIEW}
        marchRows={[MARCH_ROW]}
        anchors={anchors}
        isVisible={() => true}
        colors={new Map([["p1", "#ffd166"]])}
        fogD="M0 0 L10 0 L10 10 Z"
        fogCount={3}
      />,
    );
    expect(html).toContain('data-testid="unit-motion-overlay"');
    expect(html).toContain('data-testid="scout-marker"');
    expect(html).toContain('data-testid="moving-army"');
    expect(html).toContain('data-testid="fog-layer-motion"');
    expect(html.indexOf('data-testid="fog-layer-motion"')).toBeGreaterThan(html.indexOf('data-testid="scout-marker"'));
    expect(html.indexOf('data-testid="fog-layer-motion"')).toBeGreaterThan(html.indexOf('data-testid="moving-army"'));
    expect(html).toContain('pointer-events="none"');
    expect(html).toContain('aria-hidden="true"');
  });

  it("renders nothing when no unit is active, and never duplicates a unit", () => {
    const html = renderToStaticMarkup(
      <MapUnitMotionOverlay
        enabled
        viewBox="0 0 200 200"
        unitsPerPx={2}
        showScout
        showArmies
        scout={null}
        marchRows={[]}
        anchors={anchors}
        isVisible={() => true}
        colors={new Map()}
        fogD="M0 0 L10 0 L10 10 Z"
        fogCount={3}
      />,
    );
    expect(html).toBe("");
  });

  it("does not draw a unit whose segment touches fog", () => {
    const html = renderToStaticMarkup(
      <MapUnitMotionOverlay
        enabled
        viewBox="0 0 200 200"
        unitsPerPx={2}
        showScout
        showArmies
        scout={SCOUT_VIEW}
        marchRows={[MARCH_ROW]}
        anchors={anchors}
        isVisible={() => false}
        colors={new Map()}
        fogD="M0 0 L10 0 L10 10 Z"
        fogCount={3}
      />,
    );
    expect(html).toBe("");
  });
});

describe("Phase 28 stationary armies, selection and combat vignettes", () => {
  const anchors = new Map([
    ["region-1", { x: 0, y: 0 }],
    ["region-2", { x: 100, y: 0 }],
  ]);
  const stationary: StationaryArmyMarker[] = [
    { id: "army-1", playerId: "p1", regionKey: "region-1", strength: 42, x: 16, y: 12, mine: true },
    { id: "army-2", playerId: "p2", regionKey: "region-2", strength: 900, x: 116, y: 12, mine: false },
  ];
  const colors = new Map([
    ["p1", "#ffd166"],
    ["p2", "#a44a4a"],
  ]);

  it("renders screen-space standing garrisons, not the old static dot", () => {
    const html = renderToStaticMarkup(
      <StationaryArmyLayer markers={stationary} colors={colors} unitsPerPx={2} selectedId="army-1" />,
    );
    expect(html).toContain('data-testid="stationary-army-layer"');
    expect(countOf(html, 'data-testid="stationary-army"')).toBe(2);
    expect(html).toContain('data-army-id="army-1"');
    expect(html).toContain('data-mine="1"');
    expect(html).toContain('data-region-key="region-2"');
    expect(html).toContain('data-tier="1"');
    expect(html).toContain('data-tier="2"');
    expect(html).toContain('data-testid="unit-selection-ring"');
    expect(countOf(html, 'data-testid="unit-selection-ring"')).toBe(1);
    expect(countOf(html, 'data-testid="army-soldier"')).toBeGreaterThan(0);
    expect(html).not.toContain("<circle r=\"6\""); // no world-scaled green dot
  });

  it("scales the standing formation with the live view scale, keeping tier order", () => {
    const scaleOfFirstSoldier = (unitsPerPx: number) => {
      const html = renderToStaticMarkup(
        <StationaryArmyLayer markers={stationary.slice(0, 1)} colors={colors} unitsPerPx={unitsPerPx} />,
      );
      const soldier = html.match(/transform="translate\([^"]*\) scale\(([\d.]+)\)"/)?.[1];
      return Number(soldier);
    };
    const fit = scaleOfFirstSoldier(2);
    const zoomed = scaleOfFirstSoldier(0.2);
    expect(fit).toBeGreaterThan(0);
    expect(zoomed).toBeGreaterThan(0);
    expect(fit / zoomed).toBeCloseTo(10, 4);
    // Screen size is scale / unitsPerPx, so the fit scout is not 10x larger.
    expect(fit / 2 / (zoomed / 0.2)).toBeCloseTo(1, 4);
  });

  it("shrinks the figures and the selection ring by the same marker factor", () => {
    const render = (markerScale: number) =>
      renderToStaticMarkup(
        <StationaryArmyLayer
          markers={stationary.slice(0, 1)}
          colors={colors}
          unitsPerPx={2}
          markerScale={markerScale}
          selectedId="army-1"
        />,
      );
    const soldierScale = (html: string) =>
      Number(html.match(/transform="translate\([^"]*\) scale\(([\d.]+)\)"/)?.[1]);
    const ringRx = (html: string) =>
      Number(html.match(/<ellipse[^>]*rx="([\d.]+)"[^>]*data-testid="unit-selection-ring"/)?.[1]);

    const max = render(1);
    const fit = render(0.42);
    expect(soldierScale(fit) / soldierScale(max)).toBeCloseTo(0.42, 6);
    expect(ringRx(fit) / ringRx(max)).toBeCloseTo(0.42, 6);
  });

  it("paints the opaque fog above cross-region effects and a discovered garrison above it", () => {
    const battle: BattleFx = {
      attackId: "attack-1",
      x: 100,
      y: 0,
      startedAt: Date.now(),
      attackerWins: true,
      conquered: false,
      attackerTroops: 15,
      defenderTroops: 3,
      attackerPlayerId: "p1",
      defenderPlayerId: "p2",
      fromRegion: "region-1",
      toRegion: "region-2",
    };
    const html = renderToStaticMarkup(
      <MapUnitMotionOverlay
        enabled
        viewBox="0 0 200 200"
        unitsPerPx={2}
        showScout={false}
        showArmies
        scout={null}
        marchRows={[]}
        stationaryArmies={stationary}
        selectedUnitId="army-1"
        battles={[battle]}
        anchors={anchors}
        isVisible={() => true}
        colors={colors}
        fogD="M0 0 L10 0 L10 10 Z"
        fogCount={3}
      />,
    );
    expect(html).toContain('data-testid="stationary-army"');
    expect(html).toContain('data-testid="battle-vignette"');
    expect(html).toContain('data-stationary-armies="2"');
    expect(html).toContain('data-battles="1"');
    const fog = html.indexOf('data-testid="fog-layer-motion"');
    // Cross-region effects stay under the opaque fog copy.
    expect(fog).toBeGreaterThan(html.indexOf('data-testid="battle-vignette"'));
    // Phase 28.1b: the stationary host is already filtered by its own region,
    // so a fixed screen-space offset that crosses a fogged neighbour must not
    // hide the owner's legitimate garrison.
    expect(html.indexOf('data-testid="stationary-army"')).toBeGreaterThan(fog);
    expect(html).toContain('data-selected="1"');
  });

  it("plays the authoritative clash with facing sides, swings, sparks and outcome", () => {
    const startedAt = 1_000;
    const battle: BattleFx = {
      attackId: "attack-1",
      x: 0,
      y: 0,
      startedAt,
      attackerWins: false,
      conquered: false,
      attackerTroops: 15,
      defenderTroops: 900,
      attackerPlayerId: "p1",
      defenderPlayerId: "p2",
      fromRegion: "region-1",
      toRegion: "region-2",
    };
    const html = renderToStaticMarkup(
      <BattleVignetteLayer
        battles={[battle]}
        colors={colors}
        unitsPerPx={1}
        now={startedAt + 1300}
        reducedMotion={false}
      />,
    );
    expect(html).toContain('data-testid="battle-vignette"');
    expect(html).toContain('data-phase="clash"');
    expect(html).toContain('data-attacker-troops="15"');
    expect(html).toContain('data-defender-troops="900"');
    expect(html).toContain('data-side="attacker"');
    expect(html).toContain('data-side="defender"');
    expect(html).toContain("scaleX(-1)"); // defenders face the attackers
    expect(html).toContain('data-testid="battle-sparks"');
    expect(html).toContain("Attack repelled");
    expect(html).toContain("Region holds");
    expect(countOf(html, 'data-testid="battle-soldier"')).toBe(6);
    expect(html).toContain("data-limb=\"army-arm-weapon\"");

    const redux = renderToStaticMarkup(
      <BattleVignetteLayer
        battles={[battle]}
        colors={colors}
        unitsPerPx={1}
        now={startedAt + 1300}
        reducedMotion
      />,
    );
    expect(redux).toContain('data-reduced-motion="1"');
    expect(redux).not.toContain('data-testid="battle-sparks"');
    expect(redux).not.toContain('data-testid="battle-dust"');
    expect(redux).toContain("Attack repelled"); // outcome still visible
  });

  it("ends cleanly: no sparks or outcome after the event window, zero opacity", () => {
    const battle: BattleFx = {
      attackId: "attack-2",
      x: 0,
      y: 0,
      startedAt: 1_000,
      attackerWins: true,
      conquered: true,
      attackerTroops: 10,
      defenderTroops: 2,
      attackerPlayerId: "p1",
      defenderPlayerId: null,
      fromRegion: "region-1",
      toRegion: "region-2",
    };
    const html = renderToStaticMarkup(
      <BattleVignetteLayer battles={[battle]} colors={colors} unitsPerPx={1} now={4_000} reducedMotion={false} />,
    );
    expect(html).toContain('data-phase="done"');
    expect(html).toContain('opacity="0"');
    expect(html).not.toContain('data-testid="battle-sparks"');
    expect(html).not.toContain('data-testid="battle-dust"');
    expect(html).toContain("Region taken");
  });
});
