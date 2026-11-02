# Phase 28.1 — Timed Returns and Zoom-Stable Indicators

Date: 2026-10-28. Status: **complete and verified; stopping here as requested.
No Phase 29 was started.**

Scope: Version B is the only active map. Region geometry, region ids,
adjacency, spawns, capitals, kingdoms, accounts, ownership, buildings, armies,
scouts and resources were not reset, deleted or wiped. No database reset and no
destructive migration was performed. Phase 26 opaque fog, per-player discovery,
server-side visibility enforcement and development-only infinite resources
remain in force, as do the Phase 27/28 movement, selection, combat-visual and
gameplay rules.

The Phase 28 automated suite was not treated as proof. Every defect below was
reproduced through the real browser against an isolated `the_realm_test`
server, fixed in the authoritative model, and re-measured in that browser. The
live account was not used for any mutation.

## 1. Defects reproduced in real usage

| Defect | Real reproduction | Root cause |
|---|---|---|
| Army return always failed | The UI's Return to Kingdom action ended in HTTP **400 `VALIDATION`**. The real march/return client sent `units: {}` to mean “the whole garrison”. | `UnitsPayloadSchema` required a **non-empty** unit record, so `LaunchAttackSchema.safeParse` rejected the request before the service could apply its per-kind rules. Server tests passed because they omitted `units` entirely instead of sending `{}`. |
| Scout recall teleported | An active recall made the marker jump to the mission origin; an idle recall made it jump to HQ. No travel time, no interpolation, no RETURNING mission. | Active recall reused the **cancel** endpoint, which set `regionScout.regionKey = origin` immediately and marked the mission `CANCELLED`. The idle recall path wrote `regionKey = HQ` immediately. |
| Crown grew with zoom | The own crown was ~2.5 px at fit and ~153 px at maximum zoom; at maximum it swallowed the 24.42 px army marker. | `CrownLayer` authored the crown in **world units**, so it scaled with the map transform. Its halo strokes scaled too. |
| March route endpoints grew with zoom | Endpoint circles were authored as world-unit radii (5 / 7), so their rendered diameter multiplied with zoom. | `MapMarchLayer` converted nothing through `unitsPerPx`; strokes were scaling strokes. |
| Garrison disappeared at fit | At fit, the 32 px stationary-army offset could leave the tiny capital footprint and land over a fogged neighbour; the overlay fog copy then covered the garrison. | The stationary layer was painted **before** `FogLayer`. The 32 px offset (introduced to clear the crown) made the old layer order visibly wrong. The host was in a discovered region; the fog copy belonged to the neighbour. |

The fog-order diagnosis used a controlled pair: `fit-cluster-fog-on-x4.png`
(garrison hidden) versus `fit-cluster-fog-off-x4.png` (garrison visible), plus
`live-fit-cluster-x5.png`.

## 2. Root causes and fixes

### 2.1 Authoritative army return

- `UnitsPayloadSchema` now accepts an **empty composition of known unit
  types**; `validUnits` still rejects empty units for `ATTACK`, so attacking
  rules are unchanged. A real `units: {}` MOVE now reaches the service.
- New `POST /api/attacks/return` (`RegionArmyReturnSchema`, optional `armyId`).
  The command carries no destination. The server derives the ruler's owned
  capital in the army's own region world, the standing army's current region,
  the real region route and the timing from the game model.
- The return is a normal `MOVE` march through the existing authoritative
  movement pipeline — no teleport, no second movement system, no client
  destination.
- Guards, in order: active return wins (idempotent `RETURNING`); any other
  outgoing march is an honest `MARCH_BUSY`; already at capital is idempotent
  `AT_CAPITAL`; otherwise `LAUNCHED`.
- Concurrent double-clicks are serialized by a Player-row lock inside the
  launch transaction (`lockPlayer: true`, `requireArmyAt`,
  `requireNoActiveMarch`). The loser re-reads and reports the same march
  instead of creating a duplicate.
- Only `/api/attacks/return` maps `NO_ROUTE` to 409; normal march launches keep
  their Phase 13 `400 NO_ROUTE` contract.
- The client sends only the army id for a stale-click check; the panel shows
  the real server result/error and disables return at the capital.

### 2.2 Timed scout recall

Recall and cancel no longer teleport or reuse the cancel write path:

- **Active `MOVING` mission:** the scout keeps its exact interpolated position.
  The new route continues to the next region of the old segment, retraces the
  known outward path to the mission origin, then joins the discovered-only leg
  to HQ. `startFraction` records the fraction of the new route already covered.
- **Active `DISCOVERING` mission:** the scout walks the outward route in
  reverse, then the known-only leg to HQ, with `startFraction = 0`.
- **Idle scout away from HQ:** one fresh `RETURNING` mission is created over a
  discovered-only route. No second movement system is used.
- **Idle scout at HQ:** idempotent `IDLE` no-op.
- **Already `RETURNING`:** returned as-is. Repeated clicks never reset progress
  or create a duplicate row.
- Timing is server-side:
  `(E - startFraction × E) × msPerEdge` remaining travel, where `E` is the
  number of route edges. `departsAt`/`arrivesAt` are persisted.
- On arrival the mission becomes `RETURNED`, the scout becomes `IDLE` at HQ,
  `scout.region.returned` is logged, and **no discovery is granted**.
- The route uses `findKnownRegionRoute` (discovered-only BFS). A return can
  never cross or reveal unknown regions.
- The client interpolates from `startFraction`, so the marker begins exactly
  where the old outward interpolation ended; the panel shows `RETURNING` /
  “Returning to HQ”.
- Conditional `updateMany` claims plus the returned-row path make concurrent
  recall/cancel requests idempotent. A cancel of a `MOVING` mission is itself
  converted to the same timed `RETURNING` trip.

### 2.3 Zoom-stable indicators

- `CrownLayer` now converts its intended CSS-pixel size through
  `screenSpaceScale(unitsPerPx, sizePx)`. Detail tiers are intentional:
  `15px compact → 19px medium → 24px full`, own-crown scale ×1.18. Halo strokes
  are non-scaling; dash lengths are screen-space.
- `MapMarchLayer` now uses real CSS-pixel endpoint radii: start **5 px**, end
  **7 px**, with non-scaling strokes. Route geometry and world coordinates are
  untouched.
- The stationary army offset is now **32 px X / 12 px Y** in screen space
  (was 16/12), which clears the largest crown halo: gap 10.94 px at fit,
  8.58 px at medium and 5.63 px at max.
- `StationaryArmyLayer` is painted **after** `FogLayer` (Phase 28.1b). This is
  safe because `stationaryArmyMarkers(..., isVisible, ...)` already excludes
  hosts whose own region is hidden; visibility is decided before rendering.
  Moving armies, the scout and battle vignettes remain beneath the fog copy,
  because a marching host can interpolate through hidden territory.
- No map coordinates or route geometry were scaled to compensate, and no
  duplicate transform was introduced.

## 3. Authoritative model

### Scout

`RegionScoutMission` now persists `startFraction Float @default(0)`; the
additive migration is
`prisma/migrations/20261027090000_phase_28_1_timed_returns/migration.sql`.
Mission statuses used by the map are `MOVING`, `DISCOVERING`, `RETURNING` and
terminal `RETURNED` (plus the existing `COMPLETE`/`CANCELLED`). The scout's
location is only committed at the authoritative completion of a return, or by
normal mission advancement. Client rendering is interpolation between persisted
route points and server timestamps.

### Army

The standing army remains the existing `Army` row; a return is an ordinary
`Attack` row with `kind = MOVE`, `status = MARCHING`, `fromRegion`/`toRegion`,
path and server timestamps, resolved by the existing scheduler. The army row's
location is updated by the normal arrival resolution, not by the return
command. No parallel march table or client route exists.

## 4. Browser verification and measurements

Environment: Windows desktop Chromium, Vite `http://localhost:5174` proxying
`/api` and `/socket.io` to the isolated server on `:3003`, database
`the_realm_test`, fixture account C (`phase281browserc@example.com`). The live
account was untouched. The map SVG and the unit-motion overlay were composed
page-side at 2× and visually inspected; the composite excludes the 56 px page
header, so crop coordinates are `(screen − SVG origin) × 2`.

### 4.1 Artwork (real browser bounding boxes)

| State | Fit (`zoom 1.0567`) | Medium (`zoom 1.59`, ratio 1.505) | Max (`zoom 40`) |
|---|---|---|---|
| Own capital crown | **17.70 px** | **22.42 px** | **28.32 px** |
| Stationary army | **24.42 × 33.86 px** | **24.42 × 33.86 px** | **24.42 × 33.86 px** |
| Crown → army gap | **10.94 px** | **8.58 px** | **5.63 px** |
| Stationary scout | **29.29 × 38.50 px** | **29.29 × 38.50 px** | **29.29 × 38.50 px** |
| Returning scout | **29.14 × 39.16 px** | **29.14 × 39.16 px** | **29.14 × 39.16 px** |
| Marching army | **28.25 × 38.15 px** | **27.42 × 38.22 px** | **28.46 × 37.57 px** |

Before/after:

| Indicator | Before Phase 28.1 | After Phase 28.1 |
|---|---|---|
| Crown artwork | World-scaled: ~**2.53 px** at fit, ~**153.5 px** at max | **17.70 / 22.42 / 28.32 px** at fit / medium / max |
| March endpoints | World-unit radii **5 / 7**; grew with zoom (the old code comment records 140 px+ circles at maximum) | **5 px / 7 px** screen radii, non-scaling strokes |
| Stationary army offset | **16 px** X / 12 px Y | **32 px** X / 12 px Y |
| Army artwork | Already screen-space **24.42 × 33.86 px** | Unchanged; no regression |
| Fog order | Garrison could be painted under the overlay fog copy at fit | Garrison above fog; hidden hosts still filtered before render |

### 4.2 Click targets

Hit testing uses the same screen-space constants as the artwork, so the maximum
zoom is the decisive case for a world-scaled regression. Probes in the real
browser at max zoom:

- Stationary army anchor `(431.98, 330.76)` selects; `+24 px` still selects;
  `+40 px` misses. Clicking the artwork centre also selects.
- Selected stationary army ring bbox inflates to **39 × 43.5 px**, but the
  dashed ellipse visually clears the crown at max (`max-selected-restored-x5.png`).
- Returning scout anchor selects; `+20 px` still selects; `+40 px` misses.
- The scout marker's hit box was also exercised after panning the minimap to the
  marker, so the target follows the marker and is not a stale fixed rectangle.

The artwork boxes above were measured at fit, medium and max; the hit radius is
derived from the same `unitsPerPx` conversion at every zoom and is therefore
constant in CSS pixels.

### 4.3 Pan, resize, refresh and restart

- **Pan:** the minimap was used to centre the returning scout and the capital
  cluster. Measurements and hit probes were repeated after the pan; marker and
  crown sizes were unchanged.
- **Resize:** window `1296×808 → 1100×800` (viewport height only), then
  `1700×950` (viewport `1060×796`, map `820×740` at x=240). At the resized fit
  layout: crown 17.70 px, army 24.42 px, gap 10.94 px; at max: crown 28.32 px,
  army 24.42 px, gap 5.63 px. The window was restored to `1296×808` at
  `(225,124)`.
- **Refresh during RETURNING:** routeIndex advanced 1 → 3 while
  `departsAt`/`arrivesAt`, route, `startFraction` and `RETURNING` stayed the
  same; discovered count stayed 16. The browser recovered the same timed return,
  not a new one.
- **Server restart during RETURNING:** the mission survived, completed at
  `02:29:26.002Z`, status `RETURNED`, routeIndex 5. The browser then showed
  `IDLE` at HQ and discovered count 16.
- **Army march across a restart:** march `287b6f75-…` (`MOVE`
  `region-4087 → region-6683`) survived and resolved as `RESOLVED`; the army was
  at the capital with strength 5 and no troop loss.
- **Real army return:** `POST /api/attacks/return` created a normal `MOVE`
  march `region-4087 → region-6683`, status `MARCHING`, stored units
  `{ roster: {}, mercenary: {} }`, ~30 s travel, then resolved; army at capital,
  strength 5, no loss. The panel refreshed and disabled return at the capital.
- **Real scout recall:** idle recall from `region-6674` created a 60 s
  `RETURNING` mission over
  `region-6674 → region-5768 → region-6651 → region-6146 → region-7445 →
  region-6605 → region-6683`; routeIndex advanced, mission completed `IDLE` at
  HQ with discovered count unchanged at 16.

### 4.4 Screenshots inspected

- Fog/order: `fit-cluster-fog-on-x4.png`, `fit-cluster-fog-off-x4.png`,
  `fit-cluster-fixed.png`, `fit-cluster-fixed-x4.png`,
  `live-fit-cluster-x5.png`.
- Crown/army at zoom: `medium-cluster.png`, `medium-cluster-x5.png`,
  `max-cluster-fixed.png`, `max-cluster-fixed-x5.png`,
  `max-cluster-selected.png`, `max-cluster-selected-x5.png`,
  `max-selected-restored.png`, `max-selected-restored-x5.png`.
- Resize/pan: `fit-resized.png`, `fit-resized-x5.png`,
  `max-marching-resized.png`, `max-marching-resized-x4.png`,
  `window-wide.png`, `desktop-full.png`.
- Returning scout: `returning-scout-fit.png`,
  `returning-scout-medium.png`, `returning-scout-max.png`,
  `returning-scout-max-x4.png`.
- Marching army: `fit-returning-scout.png`, `fit-marching-army.png`,
  `max-marching-army.png`.

The crown, HQ and four-soldier band are visible in the fit/medium/max cluster
composites. The max-selected composite shows the dashed selection ellipse
clearing the crown. No screenshot shows a fogged host or a scout route crossing
hidden land.

## 5. Tests, types, lint and build

| Check | Command | Result |
|---|---|---|
| Full server suite | `npm test` in `apps/server` | **48 files, 265/265 tests passed** |
| Full web suite | `npx vitest run` in `apps/web` | **13 files, 185/185 tests passed** |
| Focused web regression | `npx vitest run src/pages/map/regionWorld.test.ts src/pages/map/mapIcons.test.tsx src/pages/map/fogOpaque.test.tsx src/pages/map/mapUnits.test.tsx src/pages/map/mapLayers.test.tsx` | **5 files, 116/116 passed** |
| Focused server regression | `npx vitest run tests/region-fog-scouts.test.ts tests/region-marches.test.ts tests/combat.test.ts tests/spawns.test.ts tests/players.test.ts` | **5 files, 40/40 passed** |
| Server TypeScript | `npx tsc --noEmit -p tsconfig.json` in `apps/server` | **exit 0** |
| Web TypeScript | `npx tsc --noEmit -p tsconfig.json` in `apps/web` | **exit 0** |
| Focused ESLint | 27 Phase 28.1 runtime/test files | **exit 0** |
| Production build | `npm run build` at repo root | **exit 0**; only the pre-existing >500 kB advisory (main chunk 585.21 kB) |
| Repo-wide lint | `npx eslint .` | 145 pre-existing/QA-tooling `no-undef`/legacy errors; **no Phase 28.1 runtime/test source errors** |

New regression coverage includes: timed idle recall, active recall conversion,
cancel-to-return conversion, owner scoping, no discovery on return, idempotent
and concurrent recall, the real `units: {}` payload, `MARCH_BUSY`,
`AT_CAPITAL`, stale army, double-click return, return timing, no teleport/loss,
arrival at capital, `RETURNING` marker interpolation, constant crown size,
march endpoint geometry, unit-panel states, and the fog/stationary layer order.

One full-suite failure during verification exposed a deterministic pre-existing
ambiguity in `createPlayer`: when a retried creation violates both the
per-account and per-name unique indexes, PostgreSQL can report either index, so
the retry sometimes returned `NAME_TAKEN` instead of `PLAYER_EXISTS`.
`createPlayer` now checks the account explicitly before insert and rechecks it
in the P2002 fallback, so the account-level rule wins deterministically. No
gameplay semantics changed.

## 6. Limitations and known behavior

- The crown and the HQ building icon still overlap slightly at some zooms;
  this is pre-existing and intentionally not widened into a new layout change.
- After an army return resolves, the army panel can briefly show stale
  stationary data until polling refreshes it.
- A marching army panel shows `Troops: 0` because the march row's `units`
  payload is empty while the database army retains its 5 militia. This is a
  display-only pre-existing behaviour, not troop loss.
- The selection ring bbox can conservatively intersect the crown box at max
  zoom, but the dashed ellipse visually clears the crown and halo.
- Repo-wide lint errors remain in pre-existing/QA-tooling files; the Phase 28.1
  source and test files are clean under focused lint.
- Browser evidence comes from the isolated `the_realm_test` fixture, not the
  live account. QA tooling is test-database guarded.

## 7. No destructive changes

- No database reset, account deletion, ownership change, destructive migration
  or production-data mutation was performed.
- The only schema change is additive:
  `RegionScoutMission.startFraction Float @default(0)`, in
  `prisma/migrations/20261027090000_phase_28_1_timed_returns/migration.sql`.
  It was applied to `the_realm` and `the_realm_test`; Prisma Client was
  regenerated and the shared package rebuilt.
- The live account was not mutated. All browser mutations used the isolated test
  database. The test world was re-seeded only for QA (7,482 regions, 19,980
  edges, 10 spawns, hash `8901670c…`).
- Version B remains the only active map. Phase 26 fog security, per-player
  discovery and Phase 27/28 movement, selection, combat visuals and gameplay
  rules were preserved and re-tested.
- No client teleport or parallel movement system was added.

## 8. Files changed

Changed existing files (25):

- `apps/server/src/game/world/scoutRoute.ts`
- `apps/server/src/modules/combat/routes.ts`
- `apps/server/src/modules/combat/service.ts`
- `apps/server/src/modules/players/service.ts`
- `apps/server/src/modules/world/routes.ts`
- `apps/server/src/modules/world/scouts.ts`
- `apps/server/tests/region-fog-scouts.test.ts`
- `apps/server/tests/region-marches.test.ts`
- `apps/web/src/pages/MapPageB.tsx`
- `apps/web/src/pages/map/FrontierPanel.tsx`
- `apps/web/src/pages/map/fogOpaque.test.tsx`
- `apps/web/src/pages/map/frontierPanel.test.tsx`
- `apps/web/src/pages/map/mapIcons.tsx`
- `apps/web/src/pages/map/mapIcons.test.tsx`
- `apps/web/src/pages/map/MapUnitMotionOverlay.tsx`
- `apps/web/src/pages/map/mapUnits.test.tsx`
- `apps/web/src/pages/map/regionWorld.ts`
- `apps/web/src/pages/map/regionWorld.test.ts`
- `apps/web/src/pages/map/regionWorldApi.ts`
- `apps/web/src/pages/map/UnitPanel.tsx`
- `apps/web/src/pages/map/unitPanel.test.tsx`
- `apps/web/src/pages/map/useRegionWorld.ts`
- `packages/shared/src/army.ts`
- `packages/shared/src/regionworld.ts`
- `prisma/schema.prisma`

New files (8):

- `apps/web/src/pages/map/MapMarchLayer.tsx`
- `apps/web/src/pages/map/mapMarchLayer.test.tsx`
- `prisma/migrations/20261027090000_phase_28_1_timed_returns/migration.sql`
- `qa/phase281-qa-fixture.mjs`
- `qa/phase281-qa-probe.mjs`
- `qa/vite.phase281.config.mjs`
- `qa/capture-server.mjs`
- `docs/PROGRESS_PHASE28_1_TIMED_RETURNS_ZOOM.md`

Evidence is in `qa/evidence-phase281/`. `qa/phase281-state.mjs` remains the
read-only pre-change QA helper.

## 9. Checkpoints and hashes

- Pre-change checkpoint:
  `E:\down\chrom\check points\checkpoint-phase281-timed-returns-zoom-20261027-084933`
  — 21 entries, **21/21 SHA-256 verified**. Manifest:
  `SHA256SUMS.txt`, SHA-256
  `5147e0916c0b2ac133cc7a78c453a0369b5b81a8dacaef7ea83fdb643305fd1e`.
- Completion checkpoint:
  `E:\down\chrom\check points\checkpoint-phase281-timed-returns-zoom-20261028-063000-complete`
  — contains this report, the Phase 28.1 source/tests, the additive migration,
  the QA tooling and `players/service.ts`, with `RESTORE.md`,
  `WORKSPACE.txt`, `SHA256SUMS.txt` and a separate
  `CHECKPOINT_SHA256.txt` for the manifest's own hash. The manifest hash is also
  reported in the final handoff.
- Historical checkpoints, including the Phase 27 and Phase 28 checkpoints, were
  left untouched. No older checkpoint was modified or deleted.

Restore and verification commands are in each checkpoint's `RESTORE.md`.
