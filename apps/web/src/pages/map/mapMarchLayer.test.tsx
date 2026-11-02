import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MARCH_ENDPOINT_PX, MapMarchLayer, type MarchOverlay } from "./MapMarchLayer";

/**
 * Phase 28.1 — march overlay endpoint markers.
 *
 * Routes stay world-space geometry from the server. Only the endpoint marker
 * radii are converted from intended CSS pixels, so a 5px start dot and a 7px
 * destination ring look identical at fit zoom, after panning and at maximum
 * zoom instead of ballooning with the viewBox scale. These are SSR markup
 * assertions; the real pixel pass is recorded in the Phase 28.1 report.
 */

const march: MarchOverlay = {
  id: "m1",
  outgoing: true,
  routes: [[0, 0, 100, 0]],
  from: { x: 0, y: 0 },
  to: { x: 100, y: 0 },
};

function render(unitsPerPx: number, rows: MarchOverlay[] = [march]): string {
  return renderToStaticMarkup(<MapMarchLayer marches={rows} unitsPerPx={unitsPerPx} />);
}

function radiusOf(html: string, testId: string): number {
  const tag = html.match(new RegExp(`data-testid="${testId}"[^>]*`))?.[0] ?? "";
  return Number(tag.match(/\sr="([0-9.]+)"/)?.[1]);
}

describe("MapMarchLayer", () => {
  it("draws the server route unchanged and anchors both endpoints on it", () => {
    const html = render(1);
    expect(html).toContain('data-testid="march-layer"');
    expect(html).toContain('points="0,0 100,0"');
    expect(html).toContain('data-testid="march-endpoint-start"');
    expect(html).toContain('data-testid="march-endpoint-end"');
    expect(html).toContain('cx="0"');
    expect(html).toContain('cx="100"');
    expect(html).toContain('cy="0"');
    // Route/stroke geometry is not scaled to compensate for zoom.
    expect(html).toContain('vector-effect="non-scaling-stroke"');
  });

  it("keeps constant CSS-pixel endpoint radii at fit and maximum zoom", () => {
    // worldRadius / unitsPerPx is the on-screen radius. The converted world
    // radius must shrink as the viewBox is zoomed in, keeping pixels fixed.
    for (const unitsPerPx of [1.9, 1, 0.35, 0.05]) {
      const html = render(unitsPerPx);
      expect(radiusOf(html, "march-endpoint-start") / unitsPerPx).toBeCloseTo(
        MARCH_ENDPOINT_PX.startRadius,
        6,
      );
      expect(radiusOf(html, "march-endpoint-end") / unitsPerPx).toBeCloseTo(
        MARCH_ENDPOINT_PX.endRadius,
        6,
      );
    }
  });

  it("keeps endpoint centres fixed while only the radii change with zoom", () => {
    const fit = render(1.9);
    const max = render(0.05);
    for (const id of ["march-endpoint-start", "march-endpoint-end"]) {
      const center = (html: string) => {
        const tag = html.match(new RegExp(`data-testid="${id}"[^>]*`))?.[0] ?? "";
        return {
          x: Number(tag.match(/\scx="([0-9.]+)"/)?.[1]),
          y: Number(tag.match(/\scy="([0-9.]+)"/)?.[1]),
        };
      };
      expect(center(max)).toEqual(center(fit));
    }
    expect(radiusOf(fit, "march-endpoint-end")).toBeGreaterThan(
      radiusOf(max, "march-endpoint-end"),
    );
  });

  it("draws nothing invented when there is no march or no route", () => {
    expect(render(1, [])).not.toContain("march-endpoint");
    const bare: MarchOverlay = { id: "m2", outgoing: false, routes: [], from: null, to: null };
    const html = render(1, [bare]);
    expect(html).toContain('data-testid="march-layer"');
    expect(html).not.toContain("points=");
    expect(html).not.toContain("march-endpoint");
    expect(html).not.toContain("stroke=");
  });
});
