# Map Phase 13C — Region World Map UI Integration (report)

Date: 2026-10-17. Status: **complete, awaiting approval before Phase 13D.**

Phase 13C wires the server-authoritative region world (13A geometry + 13B
march/conquest APIs) into the web map UI. Map and UI integration only: no new
combat/economy/building rules, no migrations, no map-geometry change.

## 1. Checkpoint

- Path: `E:\down\chrom\checkpoint-map-phase13c-20261017`
- Created before the first edit; `SHA256SUMS.txt` verified byte-identical against
  the live files at copy time (3/3 matched).
- Parent checkpoints untouched: `checkpoint-map-phase13-20261016` (13A),
  `checkpoint-map-phase13b-20261017` (13B).
- **Disclosure:** `packages/shared/src/regionworld.ts` was edited *after* the
  checkpoint (a one-line type correction, see §5). Its pre-edit content is
  recorded in `RESTORE.md` so rollback stays possible. Everything else the
  phase edits was checkpointed.

## 2. Changed / created files

Pre-edit copies (in the checkpoint):

| File | Why |
|---|---|
| `apps/web/src/pages/MapPageB.tsx` | The Version B map page gains the whole 13C integration: data hooks, ownership/spawn/march/army overlay layers, legend, world-status banners, selection panel, server-confirmed march notice. |
| `apps/web/src/pages/BattlesPage.tsx` | Region rows now render `fromRegion → toRegion` instead of coordinates (`marchEndpoints`). Grid rows keep coordinates. |
| `apps/web/package.json` | Declares the already-linked `@the-realm/shared` dependency so the web app can import the 13B view types. |

New files (delete to roll back):

| File | Why |
|---|---|
| `apps/web/src/pages/map/regionWorldApi.ts` | Typed fetchers for every region-world endpoint used; errors carry the server's own `code`/`status`. |
| `apps/web/src/pages/map/regionWorld.ts` | Pure logic (unit-tested): ownership/capital derivation, tints, spawn outline keys, march body builder, march-row projection (synthetic-coordinate choke point), route points, error copy. |
| `apps/web/src/pages/map/useRegionWorld.ts` | react-query wiring: world meta, spawns, region map, attacks, selected-region stronghold/buildings, mutations with shared invalidation. |
| `apps/web/src/pages/map/RegionInfoPanel.tsx` | Presentational selection panel (server views only). |
| `apps/web/src/pages/map/regionWorld.test.ts` | 18 pure-logic tests. |
| `apps/web/src/pages/map/regionPanel.test.tsx` | 11 static-render tests (`renderToStaticMarkup`). |
| `docs/PROGRESS_MAP_PHASE13C.md` | This report. |

## 3. APIs and response fields consumed

All shapes confirmed from server code (never guessed):

- `GET /api/world` → `{id, name, kind, ...}` — `kind` decides region vs grid
  (`"region"` enables everything; anything else shows the explicit banner).
- `GET /api/world/spawns` → `{world, spawns: SpawnView[]}` — `regionKeys`,
  `castleRegionKey`, `reservedBy.playerId` (my spawn via CAS reservation).
- `GET /api/world/regionmap` → `RegionMapView` — `myPlayerId`, `players`,
  sparse `regions[{regionKey, ownerId, isCapital, ...}]`, `armies`.
- `GET /api/world/regions/:k/stronghold` → `RegionStrongholdView` — terrain,
  `isCapital`, `landmark{footprint}`, `heldBy`, `fortification`,
  `strategicValue`, `intel`, `yourGarrison`, `garrisonMarch`, `conquest`.
- `GET /api/world/regions/:k/buildings` → `{tile, isOwner, slotsUsed, slots,
  buildings, available[{type, name, level, maxLevel, produces, ratePerHour,
  nextRatePerHour, nextCost{gold,wood,stone}}]}` — `slots` is the server's own
  6/3 limit; the client never recomputes it.
- `POST /api/world/regions/:k/buildings` + `/:type/upgrade` → `{type, level}`.
- `GET /api/attacks` → rows incl. `fromRegion`, `toRegion`, `path: string[]`
  (region ids). Coordinates exist in the payload for legacy readers but are
  dropped by `formatMarchRow` before anything renders.
- `POST /api/attacks` `{fromRegion, toRegion, kind, units}` → authoritative
  march ack (`arrivesAt`, `toRegion`, `status`).
- Socket `battle:resolved` → triggers refetch only (payload never trusted).

## 4. Behaviour

- **Geometry untouched.** The 7,482 traced region paths (Phase 8/12) render
  unchanged. Ownership/capital/army/march/spawn layers are sparse overlays
  keyed by real `region-N` ids, drawn above the base and pointer-transparent so
  the base region keeps handling selection by its DOM id.
- **Selection** uses the region key end to end (DOM id = server region id).
- **Buildings**: server costs, server `slots` (6/3), server-authorized actions;
  panel refreshes after each successful mutation.
- **Marches**: garrison comes from the stronghold view; launch posts region
  keys only; the success notice appears only after the server confirms; a
  route line is drawn only when the server supplied a `path` (never invented).
- **Isolation**: a grid ruler sees an explicit banner with a *manual* link to
  `/map?map=a` (no silent fallback) and no region gameplay at all.
- **Synthetic coordinates** (`x = 100000 + N`) cannot reach the UI: the march
  projection drops coordinate fields, the march builder refuses non-region
  keys, and the panel refuses non-region keys.

## 5. Rules reused vs changed

Reused (server-authoritative, nothing duplicated client-side): march costs and
timing, army validation, adjacency/protection/capital immunity, conquest and
ownership writes, building costs/slots/limits, spawn reservation.

Changed: **no server rule.** One *type* correction in
`packages/shared/src/regionworld.ts`: `RegionAttackView.units` was declared
`{type,count}[]` but the endpoint has always served `Record<string, number>`
(`ArmyComposition`) — a documentation slip, not a payload change. Pre-edit line
recorded in `RESTORE.md`.

## 6. Database / server changes

None. No migration, no schema edit, no server source change. Dev-only artifacts
created during browser verification and then removed/reverted: two throwaway
accounts (`map13c.dev@example.com`, `grid13c@example.com` — normal registration,
no existing account touched); `grid13c`'s `worldId` was temporarily nulled to
exercise the grid-banner path and **restored** to `main-b`; the helper script
used for that flip was deleted.

## 7. Automated results

- Web: `npm run test --workspace=@the-realm/web` → **2 files / 29 tests passed**
  (18 pure-logic + 11 static-render).
- Web: `npm run build --workspace=@the-realm/web` → **success** (tsc + vite;
  the >500 kB chunk warning is pre-existing).
- Server: `npm run test --workspace=@the-realm/server` → **45 files / 245 tests
  passed** (regression guard; shared package changed).
- `npx tsc --noEmit` (server) → exit 0. Shared package rebuilt.
- ESLint on all 9 touched/new files → **0 errors**.

## 8. Manual browser verification (actual results)

Against the live dev stack (API :3001, web :5173), fresh region-world account:

1. Map loads, **zero console errors**; `__mapB` reports `kind=region`,
   6 owned regions, 1 capital, 10 spawn outlines, mySpawn=7.
2. Region selection verified on the capital (`region-6842`), a normal owned
   region (`region-5480`), and the march target (`region-6586`) — real ids,
   correct badges, server fortification/intel.
3. Ownership/capital/buildings match the API: capital **0/6 slots**, normal
   **0/3 slots**, server costs shown verbatim.
4. Built a Farm on `region-5480` through the panel → server confirmed → panel
   refreshed to **Farm Lv 1, 1/3 slots, +18 food/h** with the upgrade cost.
5. March: recruited 2 militia (ArmyPage), launched a **Move** from `region-6842`
   → `region-6586` through the panel → server-confirmed toast; the march layer
   drew 1 polyline + 2 endpoint dots from the server route; the march resolved
   server-side and the garrison relocated (API: `loc = 106586`, UI shows only
   `region-6586`). Battles page shows `region-6842 → region-6586` — **no
   synthetic coordinates anywhere**.
6. Grid separation: a second account with `worldId=NULL` saw the explicit
   banner ("Your realm lives in the legacy grid world…", manual link
   `/map?map=a`), no legend/panel/ownership/spawns, zero errors. The legacy
   grid map at `?map=a` still renders correctly (screenshot verified).
7. Viewports (same-origin iframe probes): **420px** — legend `display:none`,
   map SVG fills, no horizontal overflow. **1400px** — legend 279px, panel
   exactly 384px (`w-96`) with a 56px gap keeping the zoom controls clear, no
   overflow. Multi-ruler state (2 capitals, 12 owned regions) also rendered
   with distinct tints and no errors.

## 9. Known limitations

- The harness exposes no window-resize control; viewport checks used
  same-origin iframes at 420px/1400px rather than a real window resize.
- DOM interaction with the SVG map required dispatching synthetic pointer
  events (the harness clicks accessibility refs; 7,482 SVG paths are not
  individually addressable). `setPointerCapture` failure on synthetic events is
  already guarded in the pre-existing handler.
- The march panel shows the server's `garrisonMarch` estimate for the full
  garrison; for a partial unit mix the authoritative cost/ETA is only known
  after the server ack (shown in the confirmation notice). No estimate is
  invented client-side.
- The dev DB now contains two additional test accounts (`map13c.dev`,
  `grid13c`), both normal region-world rulers; no existing account was reset or
  modified.
- ArmyPage/other non-map pages still address the grid world for legacy players
  (unchanged, out of 13C scope).
