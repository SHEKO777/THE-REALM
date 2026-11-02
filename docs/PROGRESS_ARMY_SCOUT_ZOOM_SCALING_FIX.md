# Army and scout marker zoom-scaling fix (2026-11-01)

Status: **fixed and verified in the running application.** No Phase 29 work was
started, no gameplay/server system was touched, and no existing checkpoint was
modified.

Scope: only the army/scout marker scaling rule. Unit stats, world coordinates,
routes, movement speed, combat, fog, region geometry and the SVG map
architecture are untouched.

QA environment: the existing in-program preview (Preview tab) served by the
already-running Vite dev server on `http://localhost:5173`, with the API on
`:3001` pointed at the isolated `the_realm_test` database. **No external Chrome
window was opened for this task.**

## 1. Exact root cause

The markers are drawn in a screen-space unit overlay (`MapUnitMotionOverlay`)
that shares the map's live `viewBox`. Their world scale is

    worldScale = unitsPerPx * FIGURE_PX * markerScale

so their size in CSS pixels is `FIGURE_PX * markerScale`, independent of zoom.
To stop them floating over the map, a previous change multiplied that by
`markerScreenFactor(zoom, fitZoom, ZOOM_MAX)`, which was **logarithmic in the
zoom ratio with a floor of 0.42**:

    t      = log(zoom / fitZoom) / log(ZOOM_MAX / fitZoom)
    factor = 0.42 + 0.58 * t

That compresses a 38x map zoom-out into a 2.4x marker change, so a marker's
**world footprint inflates by 16x** between maximum zoom and fit:

| | zoom 40 | fit (1.0567) | growth |
|---|---|---|---|
| Army height (world units) | 4.9 | 78.6 | **16.0x** |
| Scout height (world units) | 5.6 | 89.4 | **16.0x** |
| Army height / region height | 0.15 | 2.46 | **16x** |

A region is 32 world units wide. At fit the army marker was therefore ~2.5
regions tall while the whole 674-region world is only 1040 px wide: the figures
read as screen overlays that grow as the map shrinks. That is the user-reported
"markers become excessively large when I zoom out".

The earlier report that measured `24.42 x 33.86` (army) and `29.29 x 38.50`
(scout) as "constant and bounded" took those numbers at **`ZOOM_MAX`** (the
exact same values reproduce at zoom 40 in this run), where a marker is genuinely
small (0.15 of a region). Its conclusion that the markers "were already
screen-constant" was correct but answered the wrong question: constant *pixels*
while the map shrinks is exactly the growth the player sees.

## 2. Files changed

| File | Change |
|---|---|
| `apps/web/src/pages/map/unitArt.ts` | `markerScreenFactor` replaced with a zoom-proportional power law; `MARKER_FIT_SCREEN_FACTOR` 0.42 -> 0.22; new `MARKER_ZOOM_EXPONENT = 0.45`; docs corrected to the measured numbers. |
| `apps/web/src/pages/map/MapUnitLayers.tsx` | Prop comment updated (0.42 -> `MARKER_FIT_SCREEN_FACTOR`); no behaviour change. |
| `apps/web/src/pages/map/markerZoomScaling.test.ts` | **New** regression test file (5 tests). |
| `docs/PROGRESS_ARMY_SCOUT_ZOOM_SCALING_FIX.md` | This report. |
| `qa/evidence-marker-zoom/*.json`, `*.png` | Real-browser measurement JSON and before/after screenshots. |

No server, schema, Prisma, shared-package, gameplay or geometry file was
modified.

## 3. Exact scaling/transform correction

`apps/web/src/pages/map/unitArt.ts`:

```ts
// before
export const MARKER_FIT_SCREEN_FACTOR = 0.42;
export function markerScreenFactor(zoom, fitZoom, maxZoom) {
  const fit = ...fitZoom...;
  const max = ...maxZoom (>= fit)...;
  if (max <= fit * 1.000_001) return 1;
  if (z <= fit) return MARKER_FIT_SCREEN_FACTOR;
  if (z >= max) return 1;
  const t = Math.log(z / fit) / Math.log(max / fit);          // log vs fit
  return MARKER_FIT_SCREEN_FACTOR + (1 - MARKER_FIT_SCREEN_FACTOR) * bounded(t);
}

// after
export const MARKER_FIT_SCREEN_FACTOR = 0.22;   // was 0.42
export const MARKER_ZOOM_EXPONENT = 0.45;       // new
export function markerScreenFactor(zoom, fitZoom, maxZoom) {
  const z   = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const max = Number.isFinite(maxZoom) && maxZoom > 0 ? maxZoom : z;
  const fit = Number.isFinite(fitZoom) && fitZoom > 0 ? Math.min(fitZoom, max) : 0;
  if (max <= fit * 1.000_001) return 1;                 // degenerate viewport
  if (z <= fit) return MARKER_FIT_SCREEN_FACTOR;        // zoom-out limit
  const ratio = Math.min(1, Math.max(0, z / max));
  const scaled = Math.pow(ratio, MARKER_ZOOM_EXPONENT); // power law, monotonic
  return Math.min(1, Math.max(MARKER_FIT_SCREEN_FACTOR, scaled));
}
```

Properties:

* **Strictly monotonic in zoom.** `(zoom / maxZoom) ^ 0.45` can only grow when
  the map is zoomed in, so zooming out can never increase a marker. The old
  log-vs-fit rule had the same direction but almost no effect.
* **Unchanged at maximum zoom** (`factor = 1`), so working-zoom appearance is
  preserved exactly: army `24.42 x 33.86`, scout `29.29 x 38.50` px.
* **Bounded at fit** (`0.22`): the army is ~1.3 regions tall instead of 2.46.
* **One shared factor** already drives every layer, so figures, formation
  offsets, the stationary-army screen offset, the selection ring and the hit
  radius all scale together; nothing can grow independently.
* Degenerate/invalid input still returns a finite value, and a viewport with
  `fit == max` still returns 1.

No transform was added or removed: the markers were already positioned by
`translate(worldX worldY) scale(worldScale)` inside the shared map `viewBox`, so
their world anchor is unchanged. Only the bounded factor in front of
`unitsPerPx` changed.

## 4. Before / after measurements at every tested zoom level

Container 1040 x 664 (window 1500 x 900), scraped from the live DOM
(`getBoundingClientRect`, `getScreenCTM`) while walking the ladder with the
app's own Zoom buttons. "Map scale" is CSS px per world unit.

| Zoom level | Map scale | Army before -> after (px) | Scout before -> after (px) | Result |
|---|---|---|---|---|
| fit / minimum `1.0567` | `0.18093` | `10.25 x 14.22` -> `5.37 x 7.45` | `12.30 x 16.17` -> `6.44 x 8.47` | **-47.6%** height; 2.46 -> 1.29 regions tall |
| `1.59` | `0.27224` | n/m -> `5.72 x 7.93` | n/m -> `6.86 x 9.02` | shrinks monotonically |
| `2.39` | `0.40922` | `13.44 x 18.63` -> `6.87 x 9.53` | `16.12 x 21.19` -> `8.24 x 10.84` | **-48.8%** height |
| `3.59` | `0.61469` | `15.02 x 20.83` -> `8.25 x 11.44` | `18.02 x 23.69` -> `9.90 x 13.01` | **-45.1%** height |
| `5.39` | `0.92289` | `16.60 x 23.03` -> `9.91 x 13.74` | `19.92 x 26.18` -> `11.89 x 15.62` | **-40.3%** height |
| `8.08` | `1.38348` | n/m -> `11.89 x 16.49` | n/m -> `14.26 x 18.75` | shrinks monotonically |
| `12.12` | `2.07521` | n/m -> `14.27 x 19.79` | n/m -> `17.12 x 22.50` | shrinks monotonically |
| `18.18` | `3.11282` | n/m -> `17.12 x 23.75` | n/m -> `20.54 x 27.00` | shrinks monotonically |
| `27.27` | `4.66923` | n/m -> `20.55 x 28.50` | n/m -> `24.65 x 32.41` | shrinks monotonically |
| maximum `40` | `6.84889` | `24.42 x 33.86` -> `24.42 x 33.86` | `29.29 x 38.50` -> `29.29 x 38.50` | **unchanged** (working-zoom appearance preserved) |

("n/m" = not measured at that step before the change; the before run sampled
fit, 2.39, 3.59, 5.39 and 40. Every step was measured after the change.)

World footprint (army figure height in world units = rendered px / map scale):

| Zoom | before | after |
|---|---|---|
| fit `1.0567` | 78.6 | **41.2** |
| `2.39` | 45.5 | **23.3** |
| `3.59` | 33.9 | **18.6** |
| `5.39` | 25.0 | **14.9** |
| `40` | 4.9 | **4.9** |

Growth of the world footprint across the whole zoom range: **16.0x -> 8.4x**;
size relative to a 32-unit region at fit: **2.46 -> 1.29**.

## 5. Screenshots (same markers, same viewport)

| File | Content |
|---|---|
| `qa/evidence-marker-zoom/before-1-fit.png` | before, fit: markers at the top-right are large relative to the tiny regions |
| `qa/evidence-marker-zoom/before-2-mid-5.39.png` | before, zoom 5.39 centred on the player's regions: army 16.6 x 23.0 px, scout 19.9 x 26.2 px over 29.5 px regions |
| `qa/evidence-marker-zoom/after-fit-v2.png` | after, fit: the same markers are half the size and read as map tokens |
| `qa/evidence-marker-zoom/after-mid-5.39-v2.png` | after, same zoom/pan: army 15.8 x 17.7 px **including the selection ring**, scout 11.9 x 15.6 px |

Machine-readable measurements: `qa/evidence-marker-zoom/before.json`,
`after-fit.json`, `after-ladder.json`.

## 6. Proof the markers stay attached to world coordinates

* The marker element keeps `transform="translate(<worldX> <worldY>) scale(<bounded>)"`
  in the overlay SVG whose `viewBox` is string-identical to the map SVG's
  (measured `true`, including after a viewport resize).
* Pan test at zoom 5.39: dragging 120 x 80 px moved the army marker by
  `(-120, 0)` and its `region-5731` path by `(-120, 0)` — the same shift — while
  the marker's `transform` string and rendered size were unchanged
  (`15.83 x 17.65` before and after).
* The stationary army anchor `translate(2574.96, -376.90)` stayed constant across
  zoom changes; only its offset from the region anchor scales with the bounded
  factor (32/12 CSS px * factor), so the crown underneath stays visible.
* Resize `1500 x 900` (container 1260 x 844): zoom 5.39 preserved, army marker
  stayed `15.83 x 17.65` px, `army / region = 0.47`, overlay `viewBox` still
  equalled the map `viewBox`.
* No duplicate drawing: the only stationary/moving/scout marker elements in the
  DOM come from the single unit overlay; the main map SVG draws routes, crowns
  and buildings only.

## 7. Proof the markers remain selectable

At minimum zoom (fit) with `markerScale = 0.22`, hit radius =
`max(16, 26 * 0.22) = 16` CSS px:

1. Pressing empty sea cleared the selection (`selectedUnit = null`).
2. Pressing **8 px right / 6 px below** the visible army figure centre selected
   it: `selectedUnit = "stationary:66688c5d-..."`, and the unit panel opened
   showing "Your army — region-5731".
3. The selection ring's bounding box equalled the figure box exactly
   (`8.58 x 9.57` both), so the ring scales with the marker and cannot grow
   independently.

## 8. Test, type, lint and build results

| Check | Result |
|---|---|
| `apps/web` `npx tsc --noEmit -p tsconfig.json` | clean (exit 0) |
| `apps/web` `npx vitest run` (full) | **15 files, 201/201 tests pass** |
| Focused `vitest` (`markerZoomScaling`, `unitArt`, `mapUnits`, `regionWorld`) | **99/99 pass** |
| Focused ESLint (`unitArt.ts`, `MapUnitLayers.tsx`, `markerZoomScaling.test.ts`) | clean (exit 0) |
| `npm run build` (shared, server, web) | pass; only the pre-existing `>500 kB` web chunk warning |

No server file changed, so the server suite was not re-run and is not claimed.

## 9. Checkpoint location and SHA-256

Pre-change (created before any edit, not modified afterwards):

`E:\down\chrom\check points\checkpoint-army-scout-zoom-scaling-20261101-201552-pre`
- 486 files; `SHA256SUMS.txt` SHA-256
  `159a457007188683f1a649606bdade6d8cae632e2abc3f55e84ff3e37ff62c25`

Completion: `E:\down\chrom\check points\checkpoint-army-scout-zoom-scaling-20261101-203500-complete`
- full source snapshot + this report + the QA measurement JSON;
- `SHA256SUMS.txt` covers every file except itself and `CHECKPOINT_SHA256.txt`;
- `CHECKPOINT_SHA256.txt` contains the SHA-256 of `SHA256SUMS.txt` and is the
  authoritative manifest hash. It is not repeated inside this report because the
  manifest covers this file.

Restore: copy the checkpoint tree over the workspace, then run the normal
install / `prisma generate` steps. `node_modules`, `dist`, `.env`, Chrome
profiles and screenshots are intentionally absent.

## 10. Remaining limitations

* **Readability at fit zoom.** The army is now ~7.5 px tall at fit (was 14.2).
  That is the deliberate trade-off: a marker cannot be both "attached to the
  map" and large at fit when a region is 5.8 px wide. Clickability is preserved
  by the 16 px hit-radius floor and the figures are still drawn in full (tiered
  soldiers, banner, walk cycle).
* **Relative size still varies with zoom.** A 38x zoom range cannot keep a
  constant world footprint legible at both ends, so the rule is a 0.45 power law
  with a floor: ratio to a region is 0.15 at max zoom and 1.29 at fit. It is
  monotonic (zooming out only shrinks) but not pure world-space sizing.
* **One-frame resize lag (pre-existing, unrelated to zoom).** Immediately after
  a viewport resize the container-size state can lag one commit; during that
  frame markers rendered up to ~27% larger (observed 20.12 px, then 15.83 px
  once settled). It resolves without interaction.
* **QA database.** All QA ran against `the_realm_test` with the existing QA
  fixture; the production database, the live account and gameplay data were not
  touched and no army or scout order was issued. Moving armies and the returning
  scout were not separately re-traced in this run; they use the same
  `markerScreenFactor` call path (`MovingArmyLayer`, `ScoutLayer`,
  `movingMarchMarkers`) covered by the new unit tests.
* **Screenshots** were captured through the in-program Preview tab. Capture
  failed once while the host window was covered and was retried.

## Appendix: how the numbers were taken

```js
// inside the running preview page
const mb = window.__mapB;                    // dev-only read hook
const a  = document.querySelector('[data-testid="stationary-army"]');
const s  = document.querySelector('[data-testid="scout-marker"]');
const ctm = document.querySelector('svg[aria-label="World map"]').getScreenCTM();
const rect = a.getBoundingClientRect();      // rendered CSS px
const worldH = rect.height / ctm.a;          // world units
```

The ladder was walked with the app's own `Zoom in` / `Zoom out` buttons so every
sample is a real committed React state, and the view was centred on the player's
regions with a real `pointerdown` on the minimap.
