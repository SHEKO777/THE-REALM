# Recall destinations, army-return handoff and low-zoom viewport - fix report (2026-10-29)

Date: 2026-10-29; final verification 2026-10-30.

Status: **complete and verified; stopping here as requested. No Phase 29 was
started.**

Scope: Version B is the only active map. The SVG map/route architecture is
unchanged. No production region geometry, region id, adjacency, spawn, capital,
kingdom, account, ownership, building, army, scout or resource was reset,
deleted or wiped. No production database reset and no destructive migration was
performed. The
production database and the live account were not touched. All mutations and
all browser QA used the isolated `the_realm_test` database, the QA API on
`:3003`, the QA Vite app on `:5174` and a dedicated Chrome profile on CDP
`:9223`.

The four reported issues were first reproduced in the real running
application. The Phase 28.1 timed-return fixes and the map performance/zoom
fixes were preserved. The low-zoom marker-size report could not be reproduced:
measurements show the markers were already screen-constant and bounded, so no
marker-size code was changed. That negative result is documented below rather
than being replaced with an invented fix.

## 1. Result at a glance

| Reported issue | Real reproduction | Result |
|---|---|---|
| Scout recall does not offer "previous region" | After a real mission `region-6254 -> region-5265`, the panel offered only the Scout camp. `GET /api/world/scout` had no previous-region data. | **Fixed.** Two explicit choices: **Return to Previous Region** and **Return to Scout Camp**. The previous region is derived from the scout's authoritative mission history, never from the client, camp, spawn or a waypoint. |
| Army return teleports instead of walking | Server-side return was already a real 30 s `MOVE`, but the drawn marker jumped about **34 px** at launch and again at arrival. | **Fixed.** The moving marker now blends the stationary marker's screen-space offset over 700 ms at launch and arrival. The server march, route, timing and world position are unchanged. |
| Army/scout markers too large at low zoom | Not reproducible. Army `24.42 x 33.86` CSS px and scout `29.29 x 38.50` CSS px at fit, and the same at intermediate, high and maximum zoom. Selection rings enlarge the box but stay bounded. | **No change needed.** Existing screen-constant sizing and 24/26 px hit radii already satisfy the bound. Zoom-out clamps at fit. |
| Extreme zoom-out leaves empty/black space | At `2200 x 900` the world covered only **45.5%** of the map width, leaving **534.1 px** near-black bars on each side (RGB `13,15,20`). The sea was painted only over the fixed world rect while the live viewBox was wider. | **Fixed.** Both opaque sea layers now cover the live viewBox. The former bars are sea (RGB `8,38,48` / `12,53,63`); the world remains undistorted and the geometry is unchanged. |

## 2. Reproduction details

### 2.1 Scout recall had no previous destination

The QA fixture placed the scout on `region-6254` with a Scout HQ on
`region-4662`. A real mission was launched to the adjacent `region-5265`.
After the mission completed and the scout stood idle on `region-5265`:

- `GET /api/world/scout` reported `previousRegionKey: null` and no ability to
  return to the region the scout had come from;
- the unit panel showed only the camp recall action;
- the previous region (`region-6254`) was not selectable anywhere.

The old recall endpoint also accepted an empty body, so an omitted destination
implicitly meant "camp". That made a client mistake look like a valid order.

### 2.2 Army return looked like a teleport

`POST /api/attacks/return` was already creating a real server-authoritative
`MOVE` row (`region-4003 -> region-4662`, 30 seconds). The bug was visual:

- the stationary army is drawn at a constant screen-space offset from its
  region anchor (`+32, +12` CSS px);
- `movingMarchMarkers` drew the moving formation on the raw route anchor;
- therefore the figure jumped ~34 px at launch and ~34 px back at arrival,
  even though the authoritative position moved continuously along the route.

This was not a server teleport: the march row existed, persisted and arrived
on time. It was a handoff discontinuity between two renderers.

### 2.3 Marker size at low zoom

Measured in the real browser at fit, intermediate (`5.39`), high (`27.27`) and
maximum (`40`) zoom:

| Marker | Fit | Intermediate | High | Maximum |
|---|---|---|---|---|
| Stationary army | `24.42 x 33.86` px | `24.42 x 33.86` | `24.42 x 33.86` | `24.42 x 33.86` |
| Scout | `29.29 x 38.50` px | `29.29 x 38.50` | `29.29 x 38.50` | `29.29 x 38.50` |
| Moving army | `30.31 x 39.18` px | - | `32.42 x 38.94` at `12.12` | - |

Selected figures gain the dashed selection ring: scout `32.40 x 50.65` px,
army `39.0 x 43.5` px. These remain bounded. Hit radii are 24 CSS px for
stationary army/scout and 26 CSS px for a moving army. A click 20 px from the
scout anchor still selects it at fit.

The markers were therefore already screen-constant and bounded. The minimum
zoom is the fit zoom, so they cannot shrink at extreme zoom-out. No marker
scale, model, stats or world coordinate was changed.

### 2.4 Extreme zoom-out used only part of the viewport

At `2200 x 900` the map container was `1960 x 844`; the world was `45.5%` of
the container width and `94%` of its height. Each side had a `534.1 px` bar
whose pixels sampled RGB `13,15,20` (the page background showing through).

Root cause: the live viewBox is forced to the container aspect
(`preserveAspectRatio="xMidYMid slice"` on the map layer), so at a wide aspect
it is wider than the world. The two opaque sea rectangles were still authored
as `x=0,y=WORLD_MIN_Y,width=WORLD_W,height=WORLD_SPAN_H`. The extra viewBox
area therefore had no sea behind it.

At the default `1264 x 805` the same bug existed but was smaller: `77.3%`
world width and `116.3 px` bars each side.

## 3. Root causes and fixes

### 3.1 Previous region from authoritative state

`apps/server/src/modules/world/scouts.ts` now derives the previous region from
the scout's own persisted missions, not from a request field:

- if a mission is `MOVING` or `DISCOVERING`, the previous region is its
  `originRegionKey`;
- if the scout is idle/at the field, the previous region is the
  `originRegionKey` of the latest terminal `COMPLETE`/`RETURNED` mission whose
  `targetRegionKey` is the scout's current region;
- if a mission is already `RETURNING`, the persisted `targetRegionKey` is
  authoritative; the destination is `hq` when that target is the HQ region and
  `previous` otherwise.

No schema migration was needed: the mission table already stores the origin and
target of every leg. The derivation rejects camp, spawn, arbitrary client
regions and the current region.

`recallOptionsFor` now exposes:

```ts
{
  previousRegionKey: string | null;
  canReturnToPrevious: boolean;
  previousReason: string | null;
  canReturnToHq: boolean;
  hqReason: string | null;
  returningTo: "hq" | "previous" | null;
}
```

Reasons are specific and the UI displays them: no previous region, previous
region not discovered, no known land route, already returning elsewhere, no
HQ, already at HQ, already at the destination.

### 3.2 Explicit destination contract

`packages/shared/src/regionworld.ts` adds:

```ts
const RegionScoutRecallDestinationSchema = z.enum(["hq", "previous"]);
const RegionScoutRecallSchema = z.object({ destination: ... });
```

Both active-mission cancel and idle recall require this body. A missing or
invalid destination is HTTP **400 `VALIDATION`**; there is no implicit camp
fallback. Acknowledgements now carry `destination` and `targetRegionKey` so
the client and QA can prove which trip was actually planned.

Server error mapping (`apps/server/src/modules/world/routes.ts`):

| Code | HTTP | Meaning |
|---|---|---|
| `NO_PREVIOUS_REGION` | 409 | The mission history has no previous occupied region. |
| `NO_PREVIOUS_ROUTE` | 409 | Previous exists but is not discovered/reachable by known land. |
| `SCOUT_RETURN_LOCKED` | 409 | The scout is already returning to the other destination. |
| `NO_ROUTE` / `NO_SCOUT_HQ` / `NOT_ACTIVE` | 409 | Existing rules preserved. |
| `VALIDATION` | 400 | Missing/invalid destination or mission id. |

Return behaviour:

- Active mission: the server builds a real return route from the current
  frontier position, reverses the traversed route, then follows a known-only
  leg to the destination. Discovery is **not** granted on the return, and the
  current frontier segment grants no new discovery.
- Idle scout: the server plans a known-only route from the current region to
  the destination.
- The trip is persisted as a `RETURNING` mission with route, departure and
  arrival times, so a page refresh or a viewport change cannot cancel or
  re-time it. A mid-return server restart was not separately traced in this
  run; the mission is database-persisted, but no restart trace is claimed (see
  limitations).
- Repeating the **same** destination is idempotent and returns the same
  mission. Requesting the **other** destination while `RETURNING` is refused
  with `SCOUT_RETURN_LOCKED`; it is never silently re-routed.
- Arrival is applied once by the authoritative clock. The scout ends idle at
  the destination, and that arrival becomes the new "previous" for the next
  order.
- Ownership is checked before any destination/HQ precondition, so another
  player's mission id is an opaque `NOT_FOUND` (404), not a 409 that reveals
  HQ state.

### 3.3 UI

`UnitPanel.tsx` and `FrontierPanel.tsx` show two distinct actions:

- **Return to Previous Region** (`data-testid="unit-return-scout-previous"`),
  with the previous region key badge and the server reason when disabled;
- **Return to Scout Camp** (`data-testid="unit-return-scout-camp"`), disabled
  with its own reason (at camp, no HQ, no route, already returning).

While returning, the panel states whether the scout is returning to its
previous region or the camp. The generic "recall" wording that implied a
single camp destination was removed. `regionWorldApi.ts`, `useRegionWorld.ts`
and `MapPageB.tsx` pass the explicit destination through the hooks; no request
is sent without one.

### 3.4 Army-return visual handoff

`apps/web/src/pages/map/regionWorld.ts`:

- `movingMarchMarkers` accepts `unitsPerPx` and, for outgoing marches, blends
  the stationary marker offset (`STATIONARY_ARMY_OFFSET_X_PX = 32`,
  `STATIONARY_ARMY_OFFSET_Y_PX = 12`) by weight over
  `MARCH_HANDOFF_MS = 700` at launch and at arrival;
- the offset is screen-space (converted with `unitsPerPx`), so it is constant
  at every zoom;
- the marker's authoritative world position, route progress and arrival time
  are untouched. Only the drawn screen offset is blended.

`MapUnitMotionOverlay.tsx` and `MapPageB.tsx` pass `unitsPerPx` to the same
function used for drawing and hit-testing, so the click target follows the
drawn marker.

The server side was already correct: `POST /api/attacks/return` creates one
`MOVE` row with the exact composition, a real route and a 30 s travel time.
No server timing change was needed.

### 3.5 Marker size

No code change. The QA evidence proves the existing renderer is
screen-constant and bounded at every reachable zoom; the old report of
low-zoom growth is not reproducible. The only visual growth is the selection
ring, which is a deliberate affordance and is bounded.

### 3.6 Sea viewport

`apps/web/src/pages/MapPageB.tsx` now paints both opaque sea layers over the
live viewBox:

```tsx
<rect x={vbX} y={vbY} width={viewW} height={viewH} fill={SEA_COLOR} />
<rect x={vbX} y={vbY} width={viewW} height={viewH} fill="url(#b-sea-depth)" />
```

The wave layers and the world clip remain world-sized, so the artwork,
coastline, fog, geometry and clickability are unchanged. `viewW/viewH` are
already derived from the live container aspect, so the sea follows resizes.
The new `viewportSea.test.ts` pins both facts: opaque layers use the live
viewBox, while the wave clip still uses the unchanged world rect.

This does not stretch the world. At ultrawide aspect the whole world is still
fit by height (45.5% of the container width at `2200 x 900`); the remaining
area is now intentional sea, not an empty/black viewport. Filling it with world
geometry would require cropping or distorting the world, both explicitly
forbidden.

## 4. Behaviour and invariants

### Scout return

- Destination is explicit: `hq` or `previous`; missing is 400.
- Previous is authoritative mission history; never camp/spawn/waypoint/client
  input.
- Real route, real duration, persisted mission, one arrival.
- No discovery is granted on a return leg.
- Same destination is idempotent; a different destination while returning is
  409 `SCOUT_RETURN_LOCKED`.
- A page refresh does not move the scout early; its drawn position is derived
  from the persisted mission clock. Pan/resize use the shared map transform;
  those two were not separately traced for the returning scout (the army
  return pan/resize and the idle-scout resize were traced).
- Unavailable/unreachable previous is explained and the button is disabled; it
  is never silently redirected to camp.

### Army return

- Real server `MOVE` with the exact composition (`militia: 5` in QA).
- Route/time are persisted; refresh keeps the same arrival time.
- Exactly one new `MOVE` row per order; resolved once at arrival.
- The drawn marker stays continuous at launch and arrival
  (`7.39 px` first sample, `0.77 px` arrival gap, max frame step `4.58 px`,
  versus ~`34 px` before).
- Pan and resize move the marker with the world, not with the screen.
- Invalid/unauthorized returns keep the existing validation and ownership
  rules.

### Map viewport

- The map SVG, sea SVG and opaque sea base all match the container box at
  every tested size.
- `viewBox` aspect equals the container aspect; the world's own aspect stays
  `~1.124` and is never stretched.
- Zoom-out clamps at the fit zoom; zoom/pan survive resize.
- World geometry, fog and clickability are untouched; the sea is a background
  layer only.

## 5. Real-browser verification (isolated QA app)

Visible Chrome over CDP, real mouse/keyboard input, real network requests and
authoritative server/database reads. The three QA records are recorded in:

- `qa/evidence-phase291/recall-qa.json` - **40/40 checks pass**
- `qa/evidence-phase291/army-qa.json` - **26/26 checks pass**
- `qa/evidence-phase291/viewport-qa.json` - **99/99 checks pass**

### 5.1 Scout recall (40/40)

Fixture: scout on `region-6254`, HQ on `region-4662`, real mission to
`region-5265`.

| Step | Observed |
|---|---|
| Initial state | `previousRegionKey: null`, previous disabled with an explanation, camp available. |
| Missing destination | `POST /api/world/scout/recall {}` -> **400 `VALIDATION`**. |
| Empty history | `POST .../recall {"destination":"previous"}` -> **409** with `NO_PREVIOUS_REGION`. |
| Real mission | Direct adjacent `region-6254 -> region-5265`; mission completed; discovery count 17 (exactly the target added). |
| New previous | `previousRegionKey: region-6254`, both actions enabled; panel shows the previous badge. |
| Trusted click | Request body exactly `{"destination":"previous"}`; ack `destination: "previous"`, `status: "RETURNING"`, target `region-6254`. |
| Route | Starts at `region-5265`, ends at `region-6254`; the marker walks over time. |
| Idempotency | Repeating previous returns the same mission id. |
| Lock | Requesting camp while returning previous -> **409 `SCOUT_RETURN_LOCKED`**. |
| Refresh | The returning mission and marker persist. |
| Arrival | Scout idle on `region-6254`; discovery count still 17 (no new region). |
| New previous | `previousRegionKey` is now `region-5265`. |
| Camp return | Camp body explicit, target `region-4662`, real route, marker walks, arrives at camp. |
| At camp | Camp action disabled with "already at the Scout camp"; previous remains available. |

Screenshots: `qa/evidence-phase291/20-*.png` through `26-*.png`.

### 5.2 Army return (26/26)

Fixture: army on `region-4003`, capital on `region-4662`, composition
`militia: 5`.

| Check | Observed |
|---|---|
| Panel | "Return to Kingdom" offered; real order sent. |
| Ack | `{ armyId, status: "LAUNCHED", attackId, fromRegion, toRegion, path, departsAt, arrivesAt }`. |
| Server row | Real `MOVE`, `region-4003 -> region-4662`, 30 s, outgoing, composition preserved. |
| Launch | Moving marker appears; first sample `7.39 px` from the stationary slot; max frame step `4.58 px` (old ~34 px). |
| Pan | Marker follows the world; pan changes the view but not the world position. |
| Resize | `1600 x 900` keeps the march, updates marker screen position, preserves map state. |
| Reload | Same march id, same arrival time, marker still en route. |
| Arrival | Stationary army on `region-4662`; exactly one new `MOVE` row; resolved once; composition `militia: 5`; arrival gap `0.77 px`. |

Screenshots: `qa/evidence-phase291/30-*.png` through `36-*.png`.

### 5.3 Viewport and markers (99/99)

Container/coverage table (fit/default views):

| Viewport | Map container | World width | World height | viewBox aspect = container | Sea base |
|---|---|---|---|---|---|
| `1024 x 700` | `784 x 644` | 86.8% | 94% | yes (`1.21739`) | exact |
| `1264 x 805` | `1024 x 749` | 77.3% | 94% | yes (`1.36716`) | exact |
| `1000 x 1000` | `1000 x 886.5` | 93.7% | 94% | yes (`1.12803`) | exact |
| `900 x 1000` | `900 x 886.5` | 94.6% | 85.5% | yes (`1.01523`) | exact |
| `1600 x 900` | `1360 x 844` | 65.6% | 94% | yes (`1.61137`) | exact |
| `2200 x 900` | `1960 x 844` | 45.5% | 94% | yes (`2.32227`) | exact |
| `2560 x 1080` | `2320 x 1024` | 46.6% | 94% | yes (`2.26563`) | exact |

World aspect stays `1.12405-1.12407` at all sizes (the true `3878/3450`
ratio). The sea SVG, sea base rect and map SVG all match the container box.

Resize while zoomed: zoom `12.12` survived `2200 x 900`, `900 x 1000` and back
to `1264 x 805`; the viewBox aspect matched each container and the scout
remained visible.

Marker checks: sizes and hit radii as in section 2.3; selection rings visible;
labels present; a 20 px-offset scout click selects at fit; zoom-out clamps at
fit. Screenshots: `40`-`47`, `50`-`53`.

### 5.4 Pixel evidence (before -> after)

The former ultrawide bars, sampled at the same points:

| Point `(x,y)` at `2200 x 900` | Before | After |
|---|---|---|
| `(500,400)` | RGB `13,15,20` | RGB `8,38,48` |
| `(760,400)` | RGB `13,15,20` | RGB `12,53,63` |
| `(2190,400)` | RGB `13,15,20` | RGB `8,38,48` |

Very-wide `2560 x 1080` edges are also sea: `(500,500)=8,38,48`,
`(2000,500)=12,51,61`, `(2550,500)=8,38,48`. No world layer color or geometry
was changed by this fix.

### 5.5 Screenshots inspected

- `01-baseline-fit.png`, `02-fit-1264x805.png`, `07-ultrawide_2200x900.png`
  (before);
- `20`-`26` (scout recall, return and arrival);
- `30`-`36` (army return launch, pan, resize, reload, arrival);
- `40`-`47` (markers at fit, intermediate, high, max; moving army);
- `50`-`53` (viewport sizes, resize while zoomed).

## 6. Tests, type checks, lint and production builds

All commands were run in the workspace after the final code edits.

| Check | Result |
|---|---|
| `apps/server`: `npx vitest run tests/region-fog-scouts.test.ts` | **11/11** tests pass |
| `apps/server`: `npx vitest run tests/region-marches.test.ts tests/combat.test.ts` | **18/18** tests pass |
| `apps/server`: full `npm test` | **48/48 test files, 268/268 tests pass** (final run) |
| `apps/web`: `npm test` | **14 files, 191/191 tests pass** |
| `@the-realm/shared` build / server `tsc --noEmit` / web `tsc --noEmit` | clean |
| Focused ESLint on all changed TS/TSX files | clean |
| Production builds: shared, server, web | pass; only the pre-existing web chunk-size warning (`>500 kB`) |

One intermediate full-suite rerun reported three unrelated failures
(`dev-resources`, `region-marches`, `trading`) with 45/48 files passing. All
three files passed when re-run together, and the next full run passed 48/48
(268/268). The failure did not reproduce and did not involve the changed
recall/pathing/viewport code; it is recorded as a test-run flake, not a code
change.

New server regressions in `tests/region-fog-scouts.test.ts` cover:

- no-history previous is refused with `NO_PREVIOUS_REGION`;
- previous is the real prior occupied region, not camp/spawn;
- previous return is a timed `RETURNING` mission on a valid route;
- idempotent repeat; different destination is `SCOUT_RETURN_LOCKED`;
- unreachable previous is refused with `NO_PREVIOUS_ROUTE`;
- return grants no discovery;
- foreign mission cancel is `NOT_FOUND`, not an HQ-state leak;
- arrival is applied exactly once.

Web regressions cover the two buttons, disabled reasons, explicit request body,
returning labels, marker screen sizes/selection, the 700 ms handoff, and the
live-viewBox sea fill (`viewportSea.test.ts`).

## 7. Files changed

Source:

| File | Change |
|---|---|
| `apps/server/src/modules/world/scouts.ts` | Previous-region derivation, recall options, destination-aware recall/cancel, idempotency/lock, known-only return routes, ownership-before-HQ fix. |
| `apps/server/src/modules/world/routes.ts` | `RegionScoutRecallSchema` validation; 400/409 mapping for `NO_PREVIOUS_*`, `SCOUT_RETURN_LOCKED`. |
| `packages/shared/src/regionworld.ts` | Recall destination schema/types; ack destination/target; recall options on the scout view. |
| `apps/web/src/pages/MapPageB.tsx` | Destination wiring; live-viewBox sea rectangles; `unitsPerPx` in moving-marker drawing and hit testing. |
| `apps/web/src/pages/map/UnitPanel.tsx` | Explicit previous/camp actions with reasons and returning state. |
| `apps/web/src/pages/map/FrontierPanel.tsx` | Same two explicit actions for the frontier panel. |
| `apps/web/src/pages/map/regionWorld.ts` | `MARCH_HANDOFF_MS` screen-space blend in `movingMarchMarkers`. |
| `apps/web/src/pages/map/regionWorldApi.ts` | Destination in recall/cancel requests; shared ack type. |
| `apps/web/src/pages/map/useRegionWorld.ts` | Destination through the mutation hooks. |
| `apps/web/src/pages/map/MapUnitMotionOverlay.tsx` | Pass `unitsPerPx` to the shared marker builder. |

Tests and QA:

| File | Change |
|---|---|
| `apps/server/tests/region-fog-scouts.test.ts` | New recall regressions. |
| `apps/web/src/pages/map/viewportSea.test.ts` | **New** viewport sea regression (46 lines). |
| `apps/web/src/pages/map/unitPanel.test.tsx` | Explicit-choice UI regressions. |
| `apps/web/src/pages/map/frontierPanel.test.tsx` | Explicit-choice UI regressions. |
| `apps/web/src/pages/map/regionWorld.test.ts` | Handoff/offset regressions. |
| `apps/web/src/pages/map/mapUnits.test.tsx` | Marker behaviour regressions. |
| `qa/phase291-recall-qa.mjs` | Reproducible real-browser scout recall QA. |
| `qa/phase291-army-qa.mjs` | Reproducible real-browser army return QA. |
| `qa/phase291-viewport-qa.mjs` | Reproducible viewport/marker QA. |
| `qa/phase291-chrome.mjs` | Visible Chrome/CDP launcher. |
| `qa/phase291-reset-user.mjs` | Isolated test-fixture reset helper. |
| other `qa/phase291-*.mjs` | Probe/state helpers used to capture the evidence. |

No package dependency, Prisma schema or migration file was changed.

## 8. Limitations and known behaviour

- **Marker-size issue not reproduced.** The evidence says the markers were
  already screen-constant and bounded. No marker-size change is claimed.
- **Ultrawide world coverage is still 45.5% at `2200 x 900`.** This is
  whole-world fit by height with the true world aspect. The fixed part is that
  the remaining viewport is painted sea instead of transparent/black. Filling
  it with world geometry would require cropping, stretching or adding geometry,
  all of which are out of scope. This is a design trade-off, not an unverified
  claim.
- **QA ran on `the_realm_test`, not production.** The live account and the real
  database were never mutated.
- **Real-clock QA.** The army march is 30 s and the scout legs take tens of
  seconds; evidence timings are wall-clock. Server unit tests use controlled
  clocks; the browser uses the real server clock.
- **Returning scout pan/resize/restart.** The returning scout was
  browser-verified across a page refresh and continuous marker movement. Its
  exact screen position under a live pan or viewport resize, and a mid-return
  server restart, were not separately traced in this run. The mission is
  database-persisted and the shared transform/resize path was verified for the
  army return and the idle/zoomed scout, but no scout pan/resize/restart trace
  is claimed.
- **No stored scroll/selection persistence change** was introduced.
- **Login rate limit.** QA logs in once per run because the auth route allows
  30 requests per 10 minutes. Full server tests reset `the_realm_test`, so
  browser QA was finished before the final test run and the fixture was
  rebuilt afterwards.
- **No Phase 29 work was started.** The QA files keep the working `phase291`
  filename prefix; that is a naming leftover, not a Phase 29 implementation.

## 9. No destructive changes

- No production database reset, drop, truncate or destructive migration.
- The isolated `the_realm_test` database was wiped by the server test suite as
  designed and rebuilt from the seed and fixture; no production data was
  touched.
- No change to world geometry, region ids, adjacency, spawns, capitals,
  ownership, buildings, armies, scouts or resources.
- No change to the production `.env` or production accounts.
- Existing checkpoints were treated as read-only and were not modified.
- The QA fixture is isolated to `the_realm_test` and was rebuilt after the
  test suite wiped that database.

## 10. Checkpoints

- **Pre-change checkpoint (verified read-only):**
  `E:\down\chrom\check points\checkpoint-recall-pathing-zoom-viewport-20261029-035615-pre`
  - 314/314 files SHA-256 verified;
  - manifest `SHA256SUMS.txt` SHA-256
    `eac5b1f5ab22bc8ee4b32644558c6feb77df2e58a8adf8531b0f16598d015d11`;
  - this checkpoint was created before any source edit and was not modified
    afterwards.

- **Completion checkpoint (this change):**
  `E:\down\chrom\check points\checkpoint-recall-pathing-zoom-viewport-20261029-050000-complete`
  - **334/334 files SHA-256 verified**, with no missing, mismatched or extra
    files;
  - contains the verified pre-change source snapshot (all entries except the
    three historical run logs) plus the completed source, tests, new
    `viewportSea.test.ts`, this report and the QA scripts (their filenames
    retain the working `phase291` prefix);
  - excludes `.env`, `node_modules`, `dist`, Chrome profiles, screenshot
    evidence and run logs;
  - `SHA256SUMS.txt` covers every checkpoint file except itself and
    `CHECKPOINT_SHA256.txt`; `CHECKPOINT_SHA256.txt` contains the SHA-256 of
    `SHA256SUMS.txt` and is the authoritative manifest hash, also repeated in
    the final handoff. The manifest hash is deliberately not repeated inside
    this report because this report is itself covered by the manifest; a
    literal hash here would be self-referential and would change the manifest
    that produced it.

Restore: copy the checkpoint tree over the workspace (it contains the full
source snapshot, not a diff), then run the normal install/generate steps. Do
not copy `node_modules` or `dist`; they are intentionally absent.

## Appendix: reproducing the browser QA

1. Start the isolated API on `:3003` with
   `DATABASE_URL=postgresql://realm:realm_dev_password@localhost:5432/the_realm_test?schema=public`.
2. Seed the region world if the test suite wiped it, then run
   `qa/phase281-qa-fixture.mjs` with the QA email/name.
3. Start the QA Vite server on `:5174` and the visible Chrome profile on CDP
   `:9223` (`qa/phase291-chrome.mjs`).
4. Run `node qa/phase291-recall-qa.mjs`, `node qa/phase291-army-qa.mjs` and
   `node qa/phase291-viewport-qa.mjs`.
5. Compare the emitted JSON under `qa/evidence-phase291/` with the results in
   section 5. Screenshots are written alongside the JSON.
