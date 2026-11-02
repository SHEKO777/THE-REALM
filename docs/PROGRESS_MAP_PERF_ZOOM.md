# Map performance and zoom scaling - fix report (2026-10-28)

Status: **complete**. Web-rendering change only. Phase 28.1 behavior is
preserved; Phase 29 was not started.

Scope of this task:

- remove the severe map lag, especially while zooming out and panning at fit;
- reproduce and resolve the report that soldiers/scouts grow as the map zooms
  out;
- preserve the existing SVG renderer, gameplay, security and data invariants;
- measure the real bottleneck first and verify before/after in a real browser.

## Result at a glance

| Check | Before | After |
| --- | --- | --- |
| Zoom-out frame-gap p95 (visible Chrome) | 66.7 ms | **16.8 ms** |
| Zoom-out frames over 50 ms | 21 of 130 | **0 of 183** |
| Pan at fit, p50 / p95 | 50 / 266.7 ms | **16.7 / 16.9 ms** |
| Fog path text at fit | 1,689,321 chars / 7,563 subpaths | **24,937 chars / 34 subpaths** |
| Hidden regions sampled inside fog (post-fix) | - | **8/8 at every tier** |
| Discovered region samples outside fog (post-fix) | - | **1/1 fit; 6/6 at 3.397x and 5.101x** |
| Stationary army screen size (fit..max, pan, resize, post-fix) | - | **24.4 x 33.9 px at every mode** |
| Marker click target (post-fix) | - | **selects unit** |
| Hidden region click through fog (post-fix) | - | **selects region** |
| Regions / edges / starting spawns | 7,482 / 19,980 / 10 (60 regions) | unchanged |

The zoom complaint was not a marker-scaling bug. Every unit measured
screen-constant at every zoom level, pan and resize. Units looked larger at
far zoom only relative to the shrinking map. The underlying problem was
per-repaint raster cost: the full 1.69 MB fog path was painted twice (main SVG
and the 30 fps RAF overlay), and all 7,466 hidden regions painted a fill and a
stroke on every repaint.

## How the bottleneck was found

Method: real visible Chrome over CDP (headless Chrome skips the compositor
Paint/Raster stages that matter here), 1200 x 760 CSS px, isolated
`the_realm_test` database, 7,482-region world. Frame gaps were sampled from
`FrameTiming` / rAF-style timing during the same interactions, and DOM path
payloads were measured directly.

Baseline facts:

- Fog path `d`: **1,689,321 chars, 7,563 subpaths**, duplicated in the main SVG
  and in the RAF overlay that repaints at 30 Hz while units move.
- Total map path text: **3,446,037 chars across 7,509 paths**.
- 7,466 of the 7,482 regions were hidden, and each painted a fill plus a
  non-scaling stroke (`vector-effect`) on every repaint.
- At fit / zoom-out every region is on screen, so a single frame rasterised the
  whole world plus the whole fog path, twice.

Baseline interactions (baseline rAF cadence in this environment was about
20 fps, so compare p95 gaps relatively, not against 60 fps):

| Run | Frames | p50 | p95 | max | >33 ms | >50 ms |
| --- | --- | --- | --- | --- | --- | --- |
| Zoom in (1.06 -> 40) | 196 | 16.7 | 33.4 | 299.9 | 16 | 7 |
| Zoom out (40 -> 1.06) | 130 | 16.7 | **66.7** | 316.6 | 37 | 21 |
| Pan at fit | 28 | 50.0 | **266.7** | 283.4 | 28 | 10 |

Injected experiments isolated the two costs before touching source:

| Experiment | Zoom-out p95 | Pan p95 |
| --- | --- | --- |
| Silhouette fog only | 16.9 ms | 83.4 ms |
| Silhouette + blank hidden base paths | **16.8 ms** | **16.8 ms** |
| Culled exact mosaic + blank at 5.39x | 16.9 ms | - |
| Culled exact mosaic + blank at 3.59x | 50.1 ms | - |

The first two rows proved that both fixes were required: removing the fog
mosaic alone fixed zoom-out but left pan at fit slow; blanking the hidden
fills/strokes as well brought pan to display rate. The last two rows set the
fog detail threshold.

## The fix

1. **Hidden base regions publish no paint.** `fillForRegion` returns `"none"`
   for a hidden region and the base path sets `stroke="none"`. The path keeps
   `pointer-events: all`, so the exact polygon remains the press target and the
   frontier panel still opens for an unexplored region.
2. **Exact region bounds for culling.** `worldB.ts` computes `bbox:
   bboxOfRings(cycles)` for both the main and the extension region push sites,
   and `RegionPath` carries it. The bounds come from the same rounded rings as
   the rendered `d`, so a visible cell cannot be omitted.
3. **Fog level of detail.** `FOG_DETAIL_MIN_ZOOM_RATIO = 4.5` (zoom relative
   to fit):
   - far (`zoom/fit < 4.5`): one opaque land silhouette plus the discovered
     region cut-outs, painted with `fill-rule="evenodd"`;
   - close (`zoom/fit >= 4.5`): the exact hidden-cell mosaic, culled to the
     viewport plus a 2 px margin using the exact region bboxes.
   The same `fogPath` is used by the main SVG and the RAF overlay, and the
   overlay still paints fog last so a hidden region can never reveal terrain
   or a unit. Fog opacity, colour and `evenodd` composition are unchanged.
4. **Tests.** `fogOpaque.test.tsx` now asserts the blank hidden fill,
   blanked stroke, `pointer-events: all` hit surface, and the LOD wiring;
   `regionWorld.test.ts` covers `viewportFogPath` culling, margins and
   missing regions.

Measured LOD payloads (DOM `d` length matches `__mapB.fogPathChars`):

| Mode | zoom / fit | LOD | Fog chars | Subpaths |
| --- | --- | --- | --- | --- |
| Fit | 1.0 | silhouette | 24,937 | 34 |
| 3 zoom steps | 3.397 | silhouette | 24,937 | 34 |
| 4 zoom steps | 5.101 | mosaic, culled | 71,632 | 432 |
| 4 steps, frontier | 5.101 | mosaic, culled | 123,452-144,940 | viewport dependent |
| Max (40) | 37.855 | mosaic, culled | 3,491 | 14 |
| Fit after resize | 1.0 | silhouette | 24,937 | 34 |

The threshold is a measured compromise, not a guess: at 5.39x the culled
mosaic ran at display rate (16.9 ms p95); at 3.59x it still cost about 50 ms
p95, while the silhouette was at display rate at every far zoom.

## Marker screen sizes (the zoom "growth" report)

Measured with `getBoundingClientRect()` in CSS pixels, median of five samples
per mode, in real visible Chrome, on a discovered capital with a stationary
army, a field-idle scout, a marching army, a returning scout, a crown and both
march endpoints. "Fit" is 1200 x 760; "resized" is 1050 x 700.

Stationary fieldwork (fit -> 3.397x -> 5.101x -> 5.101x frontier -> 5.101x
panned -> max -> fit after resize):

| Marker | Measured size | Variation |
| --- | --- | --- |
| Stationary army | 24.4 x 33.9 px | 0% across all seven modes |
| Field-idle scout | 29.3 x 38.5 px | 0% across all seven modes |
| Crown (mine) | 17.7 px at ratio 1; 28.3 px at ratio >= 3.397 | documented detail tier |

Moving units (5.101x, then panned, then resized):

| Marker | 5.101x | Panned | Resized | Variation |
| --- | --- | --- | --- | --- |
| Marching army | 29.9 x 36.0 | 29.5 x 36.0 | 29.0 x 36.3 | <= 3.0% |
| Returning scout | 30.9 x 39.9 | 31.0 x 39.6 | 32.1 x 40.0 | <= 4.9% |
| March start | 10 x 10 | 10 x 10 | 10 x 10 | 0% |
| March end | 14 x 14 | 14 x 14 | 14 x 14 | 0% |

Baseline measurements were already screen-constant in the same ranges (army
28.2-33.1 x 35.7-36.5; scout 29.7-34.6 x 39.1-41.0), confirming that the
perceived growth was relative to the shrinking map, not a projection or art
defect. No marker-scaling code was changed.

The crown jump from 17.7 px to 28.3 px is the existing `mapDetailFor` tier
change (`compact` below 1.35x, `medium` 1.35-2.39x, `full` at 2.4x and above;
crown `sizePx` 15/19/24 times the 1.18 mine multiplier). It is a deliberate
detail tier, not zoom-dependent scaling, and it is unchanged by this fix.

## Hit targets

Real CDP mouse presses at the measured screen centres:

| Target | Result |
| --- | --- |
| Stationary army | `selectedUnit = stationary:03ecb862-7f6c-467a-a710-6145eb64d17d` |
| Field-idle scout | `selectedUnit = scout` |
| Marching army | `selectedUnit = marching:22637f85-c678-4a2f-9f16-fe479cee932d` |
| Returning scout | `selectedUnit = scout` |
| Hidden region `region-5718` at 5.101x | `selected = region-5718`, no unit |
| Discovered region `region-5872` at 5.101x | `selected = region-5872`, no unit, 60.1 px from the nearest unit |
| Press within 26 px of a unit marker | unit wins over the region underneath (documented design priority) |

The hidden-region press at 5.101x is the important regression guard: the base
path no longer paints, but it is still the real hit surface, so selection and
the frontier panel work exactly as before.

## Fog security and world invariants

- Fog membership was probed with `path.isPointInFill` in map screen space, at
  fit (silhouette), 3.397x (silhouette) and 5.101x (mosaic): sampled hidden
  regions were **8/8 inside fog** at every tier, and discovered regions were
  **outside fog** (1/1 at fit; 6/6 at both zoom tiers). Points that landed on a
  building chip overhanging its region were rejected by the polygon check.
- 7,482 regions, region IDs, geometry, anchors and adjacency are unchanged.
  19,980 edges and 10 spawns / 60 starting regions were re-verified in the
  isolated test world. Ownership, capitals and spawn data were not modified.
- 7,466 hidden base paths publish no fill/stroke; the other 16 discovered
  regions keep their real terrain. Fog opacity stays fully opaque, and the
  overlay still paints its fog copy last.
- No selectable region was merged or removed, there is no permanent
  low-quality mode, and the SVG renderer is retained. Canvas/WebGL was not
  needed: the measured cost was path payload, not SVG compositing itself.
- No real database, account or gameplay data was touched. All staging was in
  the isolated `the_realm_test` database.

## Verification

| Check | Result |
| --- | --- |
| Focused fog + region-world tests | 55/55 pass |
| Region geometry tests | 7/7 pass |
| Full web suite | **13 files / 188 tests pass** |
| Web TypeScript + production build | pass (`MapPageB` chunk 149.63 kB, gzip 47.90 kB) |
| Focused ESLint on changed files | pass |
| Full server suite | **48 files / 265 tests pass** on the second full run |
| Server production build | pass |
| Browser QA | visible Chrome CDP, screenshots + JSON evidence |

One server test failed on the first full run: `buildings.test.ts` concurrent
duplicate constructs returned `[201, 400]` instead of `[201, 409]`. It passed
in isolation (4/4) and in the second full run (265/265). It is a load-sensitive
race in an unchanged server test; no server file was modified by this task.

Post-fix frame gaps:

| Run | Frames | p50 | p95 | max | >50 ms |
| --- | --- | --- | --- | --- | --- |
| Zoom out (fit) | 183 | 16.7 | **16.8** | 33.4 | 0 |
| Pan at fit | 91 | 16.7 | **16.9** | 33.5 | 0 |
| Pan at 3.397x | 97 | 16.7 | **16.8** | 33.4 | 0 |
| Pan at 5.101x | 84 | 16.7 | **33.3** | 33.4 | 0 |
| Pan at max (40) | 96 | 16.7 | **16.9** | 33.3 | 0 |

## Evidence

All browser evidence is under `qa/evidence-map-perf-zoom-20261028/`:

- `measurements-baseline.json` - baseline viewBox, marker boxes, path sizes,
  frame gaps and trace files.
- `trace-baseline-*.json` - raw baseline traces (idle, zoom in, zoom out, pan).
- `01-fit.png` ... `05-fit-resized.png` - baseline screenshots.
- `postfix.json` - post-fix LOD, path sizes, marker matrix and frame gaps.
- `stationary.json` - stationary army matrix, fog membership and army click.
- `scout-final.json` - stationary army + field-idle scout matrix, fog tiers,
  marker clicks and the hidden-region click.
- `region-final.json` - polygon-validated fog membership and unit-free
  discovered/hidden region clicks.
- `moving-final.json` - marching army / returning scout matrix after pan and
  resize, plus both marker clicks.
- `post-01` ... `post-35` screenshots (fit, 3.397x silhouette, 5.101x mosaic,
  frontier, panned, max, resized, selected units/regions, moving units; a few
  frame numbers are intentionally absent).

Screenshots are real captures from a visible Chrome window; they were not
synthesised. Two capture caveats, recorded honestly:

- `post-30-hidden-region-selected-v2.png` shows a stale fit raster even though
  the DOM/hit state was at 5.39x and the selected region is correct. Close-up
  hidden selection is documented by `post-27-hidden-region-selected.png`.
- `post-28-unit-priority-over-region.png` was originally named as a
  discovered-region shot; the press landed within the 26 px unit radius, so it
  correctly selected the scout. It is kept as evidence of the unit-priority
  rule; the unit-free region click is `post-29-discovered-region-selected.png`.

## Checkpoints

- Pre-change (verified read-only):
  `E:\down\chrom\check points\checkpoint-map-perf-zoom-20261028-072406-pre`
  (93 entries, manifest SHA-256
  `f5ec3ba8b9894bfdc0be84566a82ebc157b203458e17379195083b1ef5c4d58f`).
- Final (this change):
  `E:\down\chrom\check points\checkpoint-map-perf-zoom-20261028-084759-complete`.
  Its `CHECKPOINT_SHA256.txt`, `SHA256SUMS.txt` and `RESTORE.md` are the
  authoritative manifest and restore instructions. No existing checkpoint,
  including the Phase 28.1 checkpoint, was modified.

## Not done / caveats

- Phase 29 was not started.
- Post-fix zoom-in was not separately re-traced. It was 33.4 ms p95 before;
  the dominant full-world fog + hidden paint cost is removed for every
  repaint, but the exact post-fix zoom-in figure is not claimed.
- Absolute frame rates here reflect a ~20 fps idle rAF cadence in this test
  environment; the before/after comparison is valid because both runs used the
  same machine, browser and viewport.
- The login route is limited to 30 requests per 10 minutes; QA reused a copied
  authenticated Chrome profile. Server tests reset `the_realm_test`, so browser
  QA must finish before the server suite.
- The far-zoom fog deliberately shows a silhouette rather than individual
  unexplored cell borders. That is the LOD trade-off; hidden regions are still
  fully opaque and still hit-testable.
