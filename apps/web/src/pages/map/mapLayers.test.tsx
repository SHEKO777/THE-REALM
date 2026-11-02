import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { RegionMapView } from "@the-realm/shared";
import { MapLayerPanel } from "./MapLayerPanel";
import {
  buildRegionStates,
  DEFAULT_LAYERS,
  LAYER_KEYS,
  LAYER_META,
  MINE_TINT,
  rulerSwatches,
  tintFor,
  withLayerFlag,
} from "./regionWorld";

/**
 * Map layer controls (this task) — node-env render tests. Each layer toggle
 * must exist INDEPENDENTLY (six separate checkboxes), flags must show in the
 * markup exactly as given (presentation only), and every colour/name must come
 * from server data. Interactive clicks are covered by withLayerFlag tests in
 * regionWorld.test.ts and the manual browser pass.
 */

const regionmap: RegionMapView = {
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
  ],
  armies: [],
  discoveredRegionKeys: ["region-0", "region-1", "region-2"],
};

const RULERS = rulerSwatches(buildRegionStates(regionmap), regionmap);
const MY_SPAWN = { index: 4, castleRegionKey: "region-0" };

function renderLayers(over: Partial<Parameters<typeof MapLayerPanel>[0]> = {}): string {
  return renderToStaticMarkup(
    <MapLayerPanel
      flags={DEFAULT_LAYERS}
      onToggle={() => {}}
      rulers={RULERS}
      mySpawn={MY_SPAWN}
      open
      onToggleOpen={() => {}}
      {...over}
    />,
  ).replace(/<!-- -->/g, "");
}

/** The full <input> tag carrying a given checkbox testid (order-agnostic). */
const inputFor = (html: string, key: string): string =>
  html.match(/<input\b[^>]*>/g)?.find((t) => t.includes(`layer-checkbox-${key}`)) ?? "";

describe("MapLayerPanel", () => {
  it("renders one independent checkbox per supported layer, all checked by default", () => {
    const html = renderLayers();
    expect(html).toContain('data-testid="map-layers"');
    expect(html).toContain('data-testid="map-layers-toggle"');
    for (const key of LAYER_KEYS) {
      expect(html).toContain(`data-testid="layer-toggle-${key}"`);
      const input = inputFor(html, key);
      expect(input, key).not.toBe("");
      expect(input, key).toContain("checked");
    }
    // Every legend label is explained (entities are SSR-escaped: & -> &amp;).
    const text = html.replace(/&amp;/g, "&");
    for (const meta of LAYER_META) expect(text).toContain(meta.label);
    expect(text).toContain("Toggles hide drawings only");
  });

  it("shows exactly the flags it is given — turning layers off leaves the rest checked", () => {
    const flags = withLayerFlag(withLayerFlag(DEFAULT_LAYERS, "spawns", false), "others", false);
    const html = renderLayers({ flags });
    expect(inputFor(html, "spawns")).not.toContain("checked");
    expect(inputFor(html, "others")).not.toContain("checked");
    for (const key of ["mine", "capitals", "armies", "marches"] as const) {
      expect(inputFor(html, key), key).toContain("checked");
    }
    // All toggles still EXIST while off — nothing is removed, only unchecked.
    for (const key of LAYER_KEYS) expect(html).toContain(`layer-checkbox-${key}`);

    const none = renderLayers({ flags: withLayerFlag(flags, "mine", false) });
    expect(inputFor(none, "mine")).not.toContain("checked");
    expect(inputFor(none, "capitals")).toContain("checked"); // untouched by the second toggle
  });

  it("collapses to a compact header chip without checkboxes when closed", () => {
    const html = renderLayers({ open: false });
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("layer-checkbox-");
    expect(html).not.toContain("layer-rulers");
    expect(html).toContain("Map layers");
  });

  it("names each owning ruler with the exact tint their territory uses", () => {
    const html = renderLayers();
    expect(html).toContain('data-testid="layer-rulers"');
    expect(html).toContain("Me (you)");
    expect(html).toContain("Rival");
    expect(html).toContain(MINE_TINT); // my territory colour is the legend colour
    expect(html).toContain(tintFor("p2")); // the rival's heraldic tint, from server ids
    expect(RULERS[0]?.isMine).toBe(true); // mine is listed first
  });

  it("shows this ruler's server-assigned spawn (index + castle region id, no coordinates)", () => {
    const html = renderLayers();
    expect(html).toContain('data-testid="layer-my-spawn"');
    expect(html).toContain("spawn 4");
    expect(html).toContain("region-0");
    expect(html).not.toContain("100000");
    expect(html).not.toMatch(/\(10\d{4},/);
  });

  it("omits optional server data instead of inventing it", () => {
    const html = renderLayers({ rulers: [], mySpawn: null });
    expect(html).not.toContain("layer-rulers");
    expect(html).not.toContain("layer-my-spawn");
    for (const key of LAYER_KEYS) expect(html).toContain(`layer-checkbox-${key}`); // toggles remain
  });
});
