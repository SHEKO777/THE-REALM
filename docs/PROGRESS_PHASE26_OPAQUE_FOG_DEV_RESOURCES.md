# Phase 26 — Opaque Unexplored Fog + Development-Only Infinite Resources

Date: 2026-10-26. Status: **complete and verified; stopping here as requested.**

Scope: the existing Version B region world and the existing economy. No world
geometry, region ids, adjacency, spawns, capitals, accounts, kingdoms, armies,
resources or databases were reset or deleted.

## 1. Fog root cause

Two separate leaks made unexplored land look translucent:

1. `FogLayer` painted the combined path with `fill="#070b10"` at
   `fill-opacity="0.93"` and a `#1a2530` border at `0.55` opacity. The
   remaining 7% of the underlying layer was visible, so biome fills, ownership
   tints, building chips and unit colours could bleed through, and the dark blue
   fog changed the apparent colour of every biome.
2. The hidden base region paths still carried their real biome `fill` in the
   DOM beneath the overlay. Even after making the overlay opaque, the DOM alone
   still published the hidden biome colour.

The gameplay API was already authoritative: `GET /api/world/regionmap` only
returns sparse owner/building/army rows for discovered regions and a
player-specific `discoveredRegionKeys` set. The visual defect was presentation,
not a missing server filter.

## 2. Exact fix

- Fog constants are now `FOG_FILL = "#343434"` and `FOG_STROKE = "#4a4a4a"` in
  `apps/web/src/pages/map/regionWorld.ts`.
- `FogLayer` (`apps/web/src/pages/map/MapUnitLayers.tsx`) paints one combined,
  pointer-transparent path with:
  - `fill="#343434"` (`rgb(52, 52, 52)`)
  - `fill-opacity="1"`
  - `stroke="#4a4a4a"` at `stroke-opacity="0.9"` (subtle neutral border)
  - `fill-rule="evenodd"` so holes/islands stay correct.
- The fog path remains the **last child of the main map SVG**, above terrain,
  ownership, crowns, spawns, buildings, marching/standing armies, scouts and the
  selection highlight. It cannot be clicked through, and it can never be hidden
  behind a gameplay layer.
- `fillForRegion()` neutralizes a hidden base path's fill to the same
  `#343434` while preserving its exact `id` and `d`. Discovered paths keep their
  real biome colour. `MapPageB` passes a stable `fogSig` (joined fogged ids), so
  the memoized 7,482-path geometry layer re-renders only when the discovered set
  actually changes, not on every 20-second map poll.
- No region geometry, region ids, adjacency, spawn coordinates, capitals or
  Version B component structure changed. Pan/zoom, selection, and all eight
  layer toggles are untouched.

## 3. Normal reveal evidence

Reveal is still the Phase 25 server-authoritative flow; no client-side reveal
was added.

- `apps/server/tests/region-fog-scouts.test.ts` (**6/6 passed**) drives the real
  authenticated routes and server clock:
  - travel is 10 s per edge and the survey is 5 s
    (`gameConfig.regionScouting.discoveryMs === 5_000`);
  - at `discoveryEndsAt - 1 ms` the mission is still `DISCOVERING` and the
    target is absent from `discoveredRegionKeys`;
  - at `discoveryEndsAt + 1 ms` the mission completes, the target is inserted
    idempotently and the next `/api/world/regionmap` includes it;
  - a client-supplied route/timing/`discovered: true` payload is ignored.
- Live authenticated map: **10 discovered regions**, **7,472 fogged** of
  **7,482** base region paths. The 10 discovered paths kept real terrain fills;
  all 7,472 hidden paths had `fill="#343434"`.
- Live `/api/world/regionmap`: 10 `discoveredRegionKeys`, only 6 sparse
  gameplay region rows, and every returned row was within the discovered set.
  The hidden regions were not present in `regions`, `armies` or `players`.
- No fresh live 5-second survey was run in this phase; the timing is covered by
  the deterministic server-clock test above. The live discovered set is the
  state left by Phase 25.

## 4. Player isolation

- `RegionDiscovery` is keyed by `(playerId, worldId, regionKey)`; discovery rows
  are per ruler, not global.
- `GET /api/world/regionmap` filters owner/building/army rows and the returned
  discovery list by the authenticated `playerId`.
- `region-fog-scouts.test.ts` proves ruler A's newly discovered region is absent
  from ruler B's `regionmap`, that B cannot read A's scout state, and that a
  foreign region id is refused.
- `regionWorld.test.ts` proves two different confirmed sets produce different
  fog sets, so one ruler's client cannot reveal another ruler's land.
- Live verification used one authenticated session (TESTO); its API returned
  only its own 10 discovered keys and 6 visible gameplay rows.

## 5. Server-side enforcement of development resources

The feature is a single server policy, never a request option:

- `apps/server/src/config/devResources.ts` exposes a pure
  `evaluateDevResourcePolicy()` and the runtime `devResourcesEnabled()`.
- `apps/server/src/config/env.ts` now explicitly loads the repository-root
  `.env` (the workspace normally starts in `apps/server`, so dotenv missed it)
  and captures `rawNodeEnv` before the Zod default can be mistaken for an
  explicitly identified environment. An already-set process value always wins.
- Activation requires **both**:
  1. `NODE_ENV` explicitly loaded as exactly `"development"`; and
  2. `DATABASE_URL` is PostgreSQL, host is `localhost`/`127.0.0.1`/`::1`,
     port is `5432`, and the database name is exactly `the_realm`.
- Enforcement points:
  - `spendResourcesAtomic` (`economy/service.ts`): validates the five resource
    rows still exist, then skips affordability and deduction. It still writes
    the normal `economy.spend` event, marked `devInfiniteResources: true`.
  - Army upkeep (`army/service.ts`): advances `lastUpkeepAt`, clears famine and
    returns no desertion without touching food/gold. Turning the policy off
    restores normal starvation/desertion.
  - Crafting (`crafting/service.ts`): skips only the purse pre-check; recipe
    unlocks, blacksmith validity, job creation and caravan dispatch remain.
    The caravan's `spendResourcesAtomic` call is also bypassed in dev mode.
  - Trade (`trade/service.ts`): `deductGold`/`deductResources` still require the
    economy rows to exist, but do not decrement; item locking, partner checks,
    route and settlement validation remain.
  - Market (`market/service.ts`): buyer gold is not decremented, the seller is
    credited exactly as a normal sale, and item escrow/ownership checks remain.
- The same central spend path also covers building construction/upgrades,
  recruitment resource costs, mercenary hire fees, item purchases and generic
  caravan cargo. Equipment, slots, capacity, prerequisites, ownership,
  duplicate checks and route checks are not bypassed.
- No HTTP route, header, cookie, query parameter, request body or UI control can
  enable the mode. The forged-client test sends all of those and still receives
  `400 INSUFFICIENT` with no building and no balance change.
- `devInfiniteResources` is included in the economy response; TopBar renders a
  visible `DEV — Infinite Resources` badge and all five resource chips show
  `∞` without a fake balance or cap. The economy panel repeats the explanation
  that persisted balances are unchanged.

## 6. Production prevention

- `NODE_ENV=production` at runtime returns:
  `{"enabled":false,"reason":"NODE_ENV is production (only explicit \"development\" may enable it)"}`.
- `NODE_ENV=staging` refuses startup with the existing Zod enum error before any
  policy can enable anything (fail closed).
- `dev-resources-policy.test.ts` (**3/3 passed**) also covers missing/empty
  NODE_ENV, `test`, staging, missing/invalid database URL, remote host, port
  5433, `the_realm_test`, and a non-PostgreSQL URL — every case is disabled.
- The internal test override is reachable only when `process.env.NODE_ENV ===
  "test"`; it throws in production and is not wired to any HTTP surface.
- Production build does not embed a client switch; the badge and infinity chips
  only react to the server's economy response.

## 7. Live balance preservation

Live authenticated check as **TESTO** on the local dev database (`the_realm`),
with gold already `0`:

| Moment | Food | Gems | Gold | Stone | Wood |
|---|---:|---:|---:|---:|---:|
| Before | 336.043047 | 30 | 0 | 170.708512 | 95.826597 |
| After construction | 336.043047 | 30 | 0 | 170.708512 | 95.826597 |
| After upgrade | 336.043047 | 30 | 0 | 170.708512 | 95.826597 |
| Final DB read | 336.043047 | 30 | 0 | 170.708512 | 95.826597 |

- `POST /api/world/regions/region-5731/buildings` with `{"type":"warehouse"}`
  returned `201` and level 1, despite the 50 gold / 50 wood / 20 stone cost.
- `POST /api/world/regions/region-5731/buildings/warehouse/upgrade` returned
  `200` and level 2, despite the 152 gold / 152 wood / 61 stone cost.
- The two `economy.spend` rows record those costs with
  `"devInfiniteResources": true`; no balance was decremented.
- This intentionally added one warehouse (level 2) at TESTO's `region-5731`.
  No other live state was changed.
- TestRuler01's Phase 25 state is intact: Scout HQ level 1 at `region-5781`,
  five militia, and `region-4487` still discovered.
- The database was not reset; no account, kingdom, region, building, army or
  resource row was deleted.

## 8. Checkpoints and hashes

- Primary pre-edit checkpoint:
  `E:\down\chrom\checkpoint-opaque-fog-dev-resources-20261026`
  - 15 candidate files, 17 files including `SHA256SUMS.txt` and `RESTORE.md`.
  - Re-verified now: **15 files checked, 0 mismatches**.
- Supplemental checkpoint for the later DOM-fill change (MapPageB was not in
  the primary candidate list):
  `E:\down\chrom\checkpoint-opaque-fog-region-fill-20261026`
  - 1 file (`apps/web/src/pages/MapPageB.tsx`) plus `SHA256SUMS.txt` and
    `RESTORE.md`; hash re-verified **true**.
- Files created after the primary checkpoint are not in its manifest:
  `apps/server/src/config/devResources.ts`,
  `apps/server/tests/dev-resources-policy.test.ts`,
  `apps/server/tests/dev-resources.test.ts`,
  `apps/web/src/pages/map/fogOpaque.test.tsx`,
  `apps/web/src/components/ui/ResourceChip.test.tsx`, and this report.
  Delete them manually only if a full rollback is required.
- No migration was added or applied.

## 9. Tests, type checks, lint and build

| Check | Result |
|---|---|
| Server suite (`npm test`, 48 files) | **260/260 passed** |
| Region fog/scout suite | **6/6 passed** |
| Dev resource policy | **3/3 passed** |
| Dev resource integration | **6/6 passed** (activation, new/existing accounts, build/upgrade/recruit/Scout HQ, upkeep, trade/market, forged input, disable/fail-closed) |
| Web suite (10 files) | **129/129 passed** |
| Server TypeScript (`npx tsc -p tsconfig.json --noEmit`) | passed, no output |
| Web TypeScript (`npx tsc -p tsconfig.json --noEmit`) | passed, no output |
| ESLint on all touched files | passed, no output |
| Production build (`npm run build`, all workspaces) | passed |

The production build retains the pre-existing Vite warning that the main
client chunk is 585.21 kB (over the 500 kB advisory). It is not a build failure.

## 10. Live SVG/API/DOM observations

- Main map SVG: **7,482** region paths, **7,472** fogged, **10** discovered.
- Fog layer: `fill="#343434"`, `fill-opacity="1"`, `stroke="#4a4a4a"`,
  `stroke-opacity="0.9"`, `pointer-events="none"`.
- Fog is the last child (index **7495 of 7496**; no children after it).
- All **7,472** hidden base paths report neutral `#343434`; **0** hidden paths
  report a biome colour. All **10** discovered paths report their real terrain
  colours.
- `/api/world/regionmap` returns **10** discovery keys, **6** gameplay region
  rows (all discovered), **1** army and **1** player. No hidden region is in the
  response.
- DOM: **0** `[data-region-key]` elements reference a fogged region; **0**
  ownership overpaint paths are for hidden regions; no hidden crown, building,
  army or scout marker is present.
- The only SVG `<title>` tooltips were 4 visible ones (TESTO's capital and three
  visible building icons); none belonged to a fogged region.
- TopBar showed the `DEV — Infinite Resources` badge and five `∞` chips from the
  live economy response (`devInfiniteResources: true`).

## 11. Limitations / not independently re-verified live

- No fresh 5-second live scout survey was timed in this phase; the server-clock
  tests prove the exact before/after boundary and reveal behavior.
- Multi-browser live isolation was not repeated; the authenticated integration
  test proves ruler A/B isolation, and the single live session showed only its
  own data.
- Trade, market, crafting and upkeep were exercised in the test database, not
  against live accounts this phase.
- A new local account was created in tests, not in the live dev database.
- Verification was DOM/SVG/API/computed-value based; no pixel-level screenshot
  comparison was used.
- The production policy was checked by loading the built policy under
  `NODE_ENV=production`/`staging` and by unit tests; a full production
  deployment was not booted.
- The static Version B geometry is still a client asset and necessarily contains
  the public polygon ids/shapes/colours used to render discovered land. Hidden
  live DOM paths are neutral, and no hidden gameplay data is returned by the API.

## 12. Files changed

- `apps/server/src/config/env.ts`
- `apps/server/src/config/devResources.ts` (new)
- `apps/server/src/modules/economy/service.ts`
- `apps/server/src/modules/army/service.ts`
- `apps/server/src/modules/crafting/service.ts`
- `apps/server/src/modules/trade/service.ts`
- `apps/server/src/modules/market/service.ts`
- `apps/server/tests/dev-resources-policy.test.ts` (new)
- `apps/server/tests/dev-resources.test.ts` (new)
- `apps/web/src/pages/MapPageB.tsx`
- `apps/web/src/pages/map/regionWorld.ts`
- `apps/web/src/pages/map/MapUnitLayers.tsx`
- `apps/web/src/pages/map/mapUnits.test.tsx`
- `apps/web/src/pages/map/regionWorld.test.ts`
- `apps/web/src/pages/map/fogOpaque.test.tsx` (new)
- `apps/web/src/features/economy/api.ts`
- `apps/web/src/features/economy/Panel.tsx`
- `apps/web/src/components/layout/TopBar.tsx`
- `apps/web/src/components/ui/ResourceChip.tsx`
- `apps/web/src/components/ui/ResourceChip.test.tsx` (new)
