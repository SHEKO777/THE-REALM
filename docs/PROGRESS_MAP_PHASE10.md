# PROGRESS — Map "4,000 regions, unselectable islet, brown overlays" (Phase 10) — COMPLETE

Status: DONE (2026-10-16). Version B again has **exactly 4,000** selectable land
regions over the SAME unscaled world, the ringed island is now visually
selectable, and the brown triangle/line decoration renderers are gone while all
brown-coloured **regions** remain. Phase 9 work (sea, dots removal, black-hole
Void) is preserved. Server/DB/accounts/session/gameplay untouched; Version A and
the Phase 7 + Phase 9 checkpoints untouched.

## Exact files changed

| File | Change |
|---|---|
| `apps/web/src/pages/map/worldB.ts` | `REGION_COUNT = 1500 → 4000` (seed separation 34 → 21) + comment. Nothing else: traced rings, palette, decorations data, colouring and export shape unchanged. |
| `apps/web/src/pages/MapPageB.tsx` | (a) removed the brown overlay renderers — `deco.branches` line paths (`stroke="#321d16"`) and the ridge sawtooth `ridgeTeethPath()`/`ridgePath` (`fill="#6a472a"`); (b) moved the selection highlight out of `RegionLayer` to the END of the map SVG, after the decoration group (islet fix); (c) five comments updated. |
| `docs/PROGRESS_MAP_PHASE10.md` | this file (new) |
| `docs/qa/map-phase10/**` | evidence: before/after screenshots, before/after metrics, geometry validation, DOM-hash proof, test results, tools (new) |

SHA256 proof vs the new Phase 10 checkpoint
(`E:\down\chrom\checkpoint-map-phase10-20261016`):

| File | State |
|---|---|
| `apps/web/src/pages/MapPageB.tsx` | **CHANGED** (intended) |
| `apps/web/src/pages/map/worldB.ts` | **CHANGED** (intended) |
| `apps/web/src/pages/map/worldBTraced.ts` | UNCHANGED (`E744A9AF4FD1…`) |
| `apps/web/src/App.tsx` | UNCHANGED (`9E0D86594184…`) |

So the auto-traced coastline source and the `?map=a|b` Version switch are
byte-identical: geography was not redrawn and Version A was not touched.

## 1. Restored exactly 4,000 regions

Method: `REGION_COUNT = 4000` in the SAME Voronoi pipeline over the SAME traced
rings (`worldBTraced.ts` untouched). No configuration-only assumption — the
generated count was verified three independent ways:

- offline metrics (`metrics-after-phase10.json`): **count 4000, unique 4000,
  empty 0**, `seedSeparation = 21`, signature **`3543538630`**
- geometry validation (`geometry-validation-phase10.json`): 20,000 land samples
  covered **exactly once** (0 uncovered, 0 double-covered); 4,000 sea samples
  and 275 Void samples **0 wrongly covered**; area conservation delta
  **0.0000 %**; areas 117 … 2544 units²; triangulation error 6e-16
- live DOM ⇔ generator hash: FNV-1a over every `id|d` = **3081937002** on both
  sides, `totalDChars = 561738` on both, ids contiguous `region-0..region-3999`
  → the DOM renders exactly the generated 4,000 regions (none missing/hidden/extra)

The signature `3543538630` is **byte-identical to the Phase 8 4,000-region
geometry**, i.e. the original subdivision was restored by the deterministic
generator, not replaced by a different world.

## No-resize confirmation (before/after, same script both sides)

`metrics-before-phase10.json` (pre-change source) vs `metrics-after-phase10.json`
(current source) are identical in every geography field:

- WORLD_W × WORLD_H = **3878 × 2370**, SCALE = 2
- landBBox = **[132, 32, 3662, 2284]**; mainRingBBox = [294, 32, 3662, 2246]
- Void bbox = **[1620, 814, 2266, 1452]**, centre (1928, 1146)
- landArea = **4,033,228**; islands = 11; holes = 5; mainRingVerts = 1438
- fitZoom = **1.203986664079451**, fit viewBox = **`-110 -425.48… 4098 3220.97…`**
  (verified live too: identical before and after the change)

Only the region count and subdivision density changed — not the world, camera,
coastline, islands or Void.

## 2. The unselectable circular island (bottom-centre)

**Investigation (before changing anything):**

- The island is the traced `ISLANDS_B[0]` chain containing the ringed bullseye,
  centre world **(2024, 2184)**, island bbox `[1920,1938,2128,2284]`, 136 verts.
- It **is** partitioned: a radial probe (72 directions × r 0–140) plus a disc
  sweep found **0 land samples without a region** — regions track land exactly;
  12 regions cover the disc, and a click at the centre returns a real
  `region-…` path.
- Nothing blocks the press: the decoration `<g>` is `pointer-events="none"`, the
  islet decoration is inside it, the Void overlay is elsewhere, and clicks on
  the islet **did** change `window.__mapB.selected`.

**Root cause:** the region *was* being selected, but the highlight was
invisible. `RegionLayer` painted the gold selection overlay immediately after
the region paths, and the **opaque 4-band bullseye decoration** (brown → blue →
green → core, drawn later) completely covered it. Measured by rasterising the
live SVG before/after a click:

- deco visible: switching selection between two islet regions changed
  **0 pixels** (of 1,131,600)
- deco hidden (control): the same switch changed **82,781 pixels**
  → the highlight rendered fine; it was simply hidden.

**Fix:** the selection highlight is no longer inside `RegionLayer`; it is
rendered as the **last child of the map SVG**, after the decoration group, still
`pointer-events="none"` (it can never swallow a press). The islet's shape,
position, size, geography and decoration were NOT changed, and no other region
was disabled.

**Verification after the fix:**

- paint order: highlight index `4005` > decoration group index `4004` (last child)
- `d` of the highlight == `d` of the selected region; `pointer-events: none`
- clicking the islet now changes **155 px** at fit zoom and **43,363 px** at
  closeup zoom (was 0) — see `islet-after-fix-closeup-selected.png`
- the full 4,000-region sweep below includes every islet region (e.g.
  `region-3744`) and all selected correctly

## 3. Brown triangles and brown lines removed

**Exact source (inspected before removing):** the decoration group in
`MapPageB.tsx` rendered two data-driven brown decorations traced from the
reference:

- `deco.branches.map(...)` → paths `stroke="#321d16"` (24 polylines) — the
  **brown lines** (dead-tree/root structure)
- `ridgePath` (from `ridgeTeethPath(world.decorations.ridge)`) → path
  `fill="#6a472a"` with ink outline — the **brown triangles** (ridge sawtooth)

These are a separate decorative layer, so the renderers were removed (with the
now-unused `ridgeTeethPath()` function and `ridgePath` memo) rather than
touching any region data.

**Preserved:** the decoration DATA (`worldB.decorations.branches = 24`,
`ridge = 14`) and the region generator are intact; the legitimate landmarks
(lavender city dot, ringed islet) and all boundaries stay. The brown-coloured
land REGIONS are untouched: live count = **631** regions in the brown family
(`#5c3a24` 156, `#6d4527` 156, `#7c5030` 155, `#8b5a32` 164); **1,344** counting
the salmon/tan family; every one of the 4,000 regions uses a palette colour
(0 unknown fills).

**Verification:** in the live DOM there are now **0** elements with
`stroke="#321d16"` and **0** with `fill="#6a472a"`; the decoration group holds
only the city dot and the islet rings. Visually: `north-after-no-brown-lines.png`
and `east-after-no-brown-triangles.png` show clean region cells exactly where the
lines/triangles used to be, while `before-phase10-ui-fit-with-brown-lines.png`
(the pre-change app screenshot) shows them present.

## Selection / interaction tests (all executed live)

- **Per-region click sweep: 4,000 / 4,000** regions clicked and selected with the
  highlight `d` matching (0 no-interior-point, 0 mismatch, ~13 s per 1,300 chunk)
- sea click → selection cleared; **Void centre + rim click → inert** (selection
  unchanged); land 15+ units outside the Void rim → selects a region
- drag pans (viewBox moved 110/279 units) and **never** changes selection
- zoom floor == fit (1.20), cap == ZOOM_MAX (40), reset returns to fit
- minimap present (silhouette + Void + viewport indicator), click moved the main
  view centre (1939,1185) → (2049,1610)
- resize round-trip (830 → 430 px): viewBox re-fits to the new aspect
  (`6360.6 × 2590`), overlays stay synced, restore returns to the exact initial
  viewBox, selection still works
- Phase 9 preserved: 3 stacked SVG layers, all **5** animations present
  (`p9-drift-a` 90 s, `p9-drift-b` 130 s, `p9-spin` 150 s/80 s,
  `p9-breathe` 7 s), `prefers-reduced-motion` rule + pause class present, sea
  colour `#0f3d47`, black-hole Void gradients, 0 white/pink dots
- browser console: **0 errors, 0 warnings**

## Toolchain

- `tsc --noEmit` → exit **0**
- `eslint` on the two changed files → exit **0**
- `npm run build` (server + web + shared) → exit **0** (only the pre-existing
  592.47 kB chunk > 500 kB warning; `MapPageB` splits to a 44.13 kB chunk)
- `apps/web` has no test files (pre-existing), so there is no map unit-test
  suite to run; the repo's map verification is the browser-driven harness +
  the offline geometry validator used above

## Limitations (honest)

- The desktop window is hidden in this session: `requestAnimationFrame` never
  fires and `browser.screenshot` is blocked, so the evidence images were produced
  by rasterising the live map SVG in-page, and **no FPS claim is made** for the
  animations (the Phase 9 architecture is unchanged: no new animation added).
- `ResizeObserver` re-fit cannot be delivered while the page is hidden
  (frame-driven); the equivalent `window.resize` path was exercised instead.
- Clicks on the part of the bullseye that overhangs real land (outside the traced
  island, ~r > 100 in places) correctly behave as sea and clear the selection —
  that is not a bug; all *real island land* is fully partitioned and selectable.

## Evidence index — `docs/qa/map-phase10/`

| File | What it proves |
|---|---|
| `before-phase10-ui-fit-with-brown-lines.png` | pre-change app state (brown lines present) |
| `islet-before-fix-noselection.png` / `islet-before-fix-selected-identical.png` | clicking the islet changed nothing on screen (0 px) |
| `islet-control-deco-hidden-selected-A/B.png` | control: with the deco hidden the highlight appears (82,781 px) |
| `islet-after-fix-closeup-noselection.png` / `islet-after-fix-closeup-selected.png` | after fix: gold highlight visible on the islet |
| `islet-after-fix-fit-noselection.png` / `islet-after-fix-fit-selected.png` | full-map before/after selection |
| `map-after-overview-no-brown-overlays.png` | 4,000-region map, no brown overlays |
| `north-after-no-brown-lines.png`, `east-after-no-brown-triangles.png` | the areas where the brown lines/triangles used to be |
| `metrics-before-phase10.json`, `metrics-after-phase10.json` | 1,500 → 4,000 with identical geography/camera |
| `geometry-validation-phase10.json` | coverage, sea/Void, area conservation, determinism |
| `test-results.json` | all executed checks with numbers |
| `tools/*.mjs` | the offline probes and validators used |

## Checkpoint

Pre-change checkpoint (created before any edit, do not overwrite):
`E:\down\chrom\checkpoint-map-phase10-20261016` with `RESTORE.md` and
SHA256-verified copies of `MapPageB.tsx`, `worldB.ts`, `worldBTraced.ts`,
`App.tsx` (+ the Phase 8/9 progress docs). The Phase 7
(`checkpoint-map-phase7-20261016`) and Phase 9 (`checkpoint-map-phase9-20261016`)
checkpoints were not touched. Runtime rollback to Version A remains `/map?map=a`.
