import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Task 3 regression — Version B is the ONLY user-facing world map. This is a
 * SOURCE-level scan (node env, no DOM): it proves the old circular-map page
 * and every selector/fallback that exposed it are gone from the web source,
 * while the /map route and navigation still exist. Live routing behaviour is
 * additionally verified in the manual browser pass.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.resolve(here, "..", ".."); // apps/web/src
const SELF = "oldMapRemoved.test.ts";

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full);
  }
  return out;
}

const sources = walk(srcDir)
  .map((f) => ({ rel: path.relative(srcDir, f).replace(/\\/g, "/"), text: readFileSync(f, "utf8") }))
  .filter((s) => !s.rel.endsWith(SELF)); // this file names the forbidden tokens

const read = (rel: string): string => {
  const hit = sources.find((s) => s.rel === rel);
  if (!hit) throw new Error(`expected source file missing: ${rel}`);
  return hit.text;
};

describe("old circular map is no longer accessible", () => {
  it("the obsolete map page file itself is gone", () => {
    expect(existsSync(path.join(srcDir, "pages", "MapPage.tsx"))).toBe(false);
  });

  it("App.tsx routes /map to Version B with no version selector or fallback", () => {
    const app = read("App.tsx");
    expect(app).toContain('path="/map"');
    expect(app).toContain("<MapPageB />");
    expect(app).not.toMatch(/MapPage"/); // no import of the deleted page
    expect(app).not.toContain("MAP_DEFAULT");
    expect(app).not.toContain("mapVersion");
    expect(app).not.toContain("?map=");
  });

  it("no other source file imports the old map page or keeps a query selector", () => {
    for (const s of sources) {
      expect(s.text, s.rel).not.toMatch(/from\s+"[^"]*MapPage"/);
      expect(s.text, s.rel).not.toMatch(/import\("[^"]*MapPage"\)/);
      expect(s.text, s.rel).not.toContain("MAP_DEFAULT");
      expect(s.text, s.rel).not.toContain("mapVersion");
      expect(s.text, s.rel).not.toContain("?map=");
    }
  });

  it("the nav exposes exactly one world-map destination", () => {
    const nav = read("app/navigation.ts");
    expect(nav).toContain('to: "/map"');
    expect(nav.match(/to: "\/map"/g)?.length).toBe(1);
  });

  it("the grid-world banner explains itself without linking to a retired map", () => {
    const page = read("pages/MapPageB.tsx");
    expect(page).toContain('data-testid="grid-world-banner"');
    expect(page).not.toContain("grid-map-link");
    expect(page).not.toContain("/map?map=");
  });
});
