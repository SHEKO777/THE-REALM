import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Phase 29A viewport regression (node env).
 *
 * The sea is a dedicated SVG below the map. Its base and depth rects used to
 * cover only the fixed world rectangle, so at wide/extreme zoom-out the parts
 * of the viewBox outside the world rendered as transparent (the page showed
 * through as black bars). These assertions pin the real JSX: both opaque sea
 * layers must cover the LIVE viewBox, while the wave layers stay clipped to the
 * unchanged world geometry.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const source = readFileSync(path.resolve(here, "..", "MapPageB.tsx"), "utf8");

describe("map viewport sea background", () => {
  it("paints both opaque sea layers across the live viewBox", () => {
    // base + depth rects
    expect(source.match(/x=\{vbX\}/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(source.match(/y=\{vbY\}/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(source.match(/width=\{viewW\}/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(source.match(/height=\{viewH\}/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(source).toContain("fill={SEA_COLOR}");
    expect(source).toContain('fill="url(#b-sea-depth)"');
  });

  it("keeps the artwork geometry and wave clip world-sized", () => {
    // The clip path is still the unchanged world rect, so the animated waves
    // never paint over the void or outside the traced world.
    expect(source).toContain(
      '<rect x={0} y={WORLD_MIN_Y} width={WORLD_W} height={WORLD_SPAN_H} />',
    );
    // The old opaque rectangles are gone; only the clipped wave tiles may use
    // the world-sized rect.
    expect(source).not.toMatch(
      /<rect\s+x=\{0\}\s+y=\{WORLD_MIN_Y\}\s+width=\{WORLD_W\}\s+height=\{WORLD_SPAN_H\}\s+fill=\{SEA_COLOR\}/,
    );
    expect(source).not.toMatch(
      /<rect\s+x=\{0\}\s+y=\{WORLD_MIN_Y\}\s+width=\{WORLD_W\}\s+height=\{WORLD_SPAN_H\}\s+fill="url\(#b-sea-depth\)"/,
    );
  });
});
