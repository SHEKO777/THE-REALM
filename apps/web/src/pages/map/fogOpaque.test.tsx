import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FogLayer } from "./MapUnitLayers";
import { FOG_FILL, FOG_STROKE, fillForRegion } from "./regionWorld";

/**
 * Opaque-fog regression (node env). These assertions check the REAL path
 * attributes produced by FogLayer and the REAL paint order in MapPageB —
 * not just a CSS class name. The fog is the last child of the map SVG, so an
 * opaque charcoal path physically covers the terrain, ownership, crowns,
 * building chips and unit markers beneath it.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const mapPageSource = readFileSync(path.resolve(here, "..", "MapPageB.tsx"), "utf8");
const overlaySource = readFileSync(path.resolve(here, "MapUnitMotionOverlay.tsx"), "utf8");

describe("opaque fog rendering", () => {
  it("defines a neutral charcoal fill and a subtle neutral border", () => {
    expect(FOG_FILL).toBe("#343434");
    expect(FOG_STROKE).toBe("#4a4a4a");
  });

  it("paints an opaque fog path over a biome/ownership/crown/building/army stack", () => {
    const shape = "M0 0 L10 0 L10 10 L0 10 Z";
    const html = renderToStaticMarkup(
      <svg>
        <path id="region-1" d={shape} fill="#3f7d3f" />
        <path data-testid="ownership" d={shape} fill="#7c3f8a" fillOpacity={0.5} />
        <g data-testid="crown"><path d="M1 1 L2 2 L3 1 Z" fill="#d4a017" /></g>
        <g data-testid="building"><circle cx={5} cy={5} r={1} fill="#e8d9b5" /></g>
        <g data-testid="army"><circle cx={6} cy={6} r={1} fill="#a44a4a" /></g>
        <FogLayer d={shape} count={1} />
      </svg>,
    );

    const fogIndex = html.indexOf('data-testid="fog-layer"');
    expect(fogIndex).toBeGreaterThan(html.indexOf('id="region-1"'));
    expect(fogIndex).toBeGreaterThan(html.indexOf('data-testid="ownership"'));
    expect(fogIndex).toBeGreaterThan(html.indexOf('data-testid="crown"'));
    expect(fogIndex).toBeGreaterThan(html.indexOf('data-testid="building"'));
    expect(fogIndex).toBeGreaterThan(html.indexOf('data-testid="army"'));
    expect(html).toContain('fill="#343434"');
    expect(html).toContain('fill-opacity="1"');
    expect(html).toContain(`d="${shape}"`);
    // The last path is the fog: it reuses the exact Version B geometry.
    expect(html.lastIndexOf(`d="${shape}"`)).toBeGreaterThan(html.lastIndexOf('id="region-1"'));
  });

  it("neutralizes a hidden region's biome paint in the DOM and restores it on discovery", () => {
    const hidden = new Set(["region-hidden"]);
    const shape = { id: "region-hidden", color: "#3f7d3f" };
    // Fogged: the base path publishes NO paint at all (fill and stroke are
    // blanked; the opaque fog layer supplies the visible charcoal).
    expect(fillForRegion(shape, hidden)).toBe("none");
    // Discovered (or before the authenticated view arrives): real terrain.
    expect(fillForRegion(shape, new Set())).toBe("#3f7d3f");
    expect(fillForRegion(shape, null)).toBe("#3f7d3f");
    // A different hidden region never changes a visible region's fill.
    expect(fillForRegion({ id: "region-visible", color: "#7d6a3f" }, hidden)).toBe("#7d6a3f");
    // The hidden path keeps hit testing: `pointer-events: all` on a path with
    // no fill/stroke still makes its polygon the press target, so a press
    // opens the frontier panel exactly like before.
    expect(mapPageSource).toContain('stroke={hidden ? "none" : "var(--color-ink-950)"}');
    expect(mapPageSource).toContain('pointerEvents={hidden ? "all" : undefined}');
  });

  it("draws no fog at all for a discovered region, leaving its real terrain visible", () => {
    const shape = "M0 0 L10 0 L10 10 L0 10 Z";
    const html = renderToStaticMarkup(
      <svg>
        <path id="region-1" d={shape} fill="#3f7d3f" />
        <FogLayer d="" count={0} />
      </svg>,
    );
    expect(html).toContain('fill="#3f7d3f"');
    expect(html).not.toContain('data-testid="fog-layer"');
  });

  it("renders static fog after every static gameplay layer in the actual map page", () => {
    const fog = mapPageSource.indexOf("<FogLayer");
    expect(fog).toBeGreaterThan(-1);
    for (const layer of [
      "<RegionLayer",
      "<OwnershipLayer",
      "<CrownLayer",
      "<SpawnLayer",
      "<BuildingLayer",
      "<MarchLayer",
      "<ArmyLayer",
      "fillOpacity={0.35}", // selection highlight
    ]) {
      expect(fog, `${layer} must be painted before fog`).toBeGreaterThan(mapPageSource.indexOf(layer));
    }
    expect(mapPageSource).toContain("<FogLayer d={fogPath} count={fogKeys.length} />");
    // The base geometry keeps its ids/shapes but takes a neutral fill while
    // hidden; the stable signature prevents a 7,482-path re-render each poll.
    expect(mapPageSource).toContain("fillForRegion(r, hiddenIds)");
    expect(mapPageSource).toContain("<RegionLayer regions={world.regions} hiddenSig={fogSig} />");
    expect(mapPageSource).toContain("const fogSig = useMemo(() => fogKeys.join(\"|\"), [fogKeys]);");
  });

  it("paints opaque fog after the moving units inside the RAF overlay", () => {
    // The motion overlay sits above the static map, so it MUST carry its own
    // opaque fog copy as the last cross-region child. Units can never paint
    // over hidden land.
    const fog = overlaySource.indexOf("<FogLayer");
    expect(fog).toBeGreaterThan(-1);
    expect(fog).toBeGreaterThan(overlaySource.indexOf("<ScoutLayer"));
    expect(fog).toBeGreaterThan(overlaySource.indexOf("<MovingArmyLayer"));
    expect(overlaySource).toContain('testId="fog-layer-motion"');
    // The overlay itself is rendered after the static map and its static fog.
    expect(mapPageSource.indexOf("<MapUnitMotionOverlay")).toBeGreaterThan(mapPageSource.indexOf("<FogLayer"));
  });

  it("paints a discovered stationary host above the overlay fog copy", () => {
    // Phase 28.1b: the constant screen-space army offset can leave the tiny
    // capital footprint at fit zoom and sit over a fogged neighbour. The host
    // list is fog-filtered by its own region before rendering, so drawing it
    // after the fog copy shows a legitimate garrison without exposing hidden
    // land or hidden units (those rows are never passed in).
    const fog = overlaySource.indexOf("<FogLayer");
    const stationary = overlaySource.indexOf("<StationaryArmyLayer");
    expect(stationary).toBeGreaterThan(fog);
    expect(mapPageSource).toContain("stationaryArmyMarkers(");
    expect(mapPageSource).toContain("isVisible");
  });

  it("builds fog only from hidden Version B paths and the server-confirmed discovery set", () => {
    expect(mapPageSource).toContain("fogRegionKeys(mapQ.data, knownIds)");
    // Far zoom: land silhouette + discovered cutouts (evenodd).
    expect(mapPageSource).toContain("fogSilhouettePath");
    expect(mapPageSource).toContain("for (const key of discoveredKeys)");
    // Close zoom: exact cell mosaic, bounds-culled to the viewport.
    expect(mapPageSource).toContain("viewportFogPath(fogKeys, regionById");
    expect(mapPageSource).toContain("FOG_DETAIL_MIN_ZOOM_RATIO");
    expect(mapPageSource).toContain("const fogDetail = zoom / fitZoom >= FOG_DETAIL_MIN_ZOOM_RATIO;");
  });
});
