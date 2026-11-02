# Phase 25 — Fog of War, Frontier Scouts, 30s Region Armies (investigation + verification)

Date: 2026-10-26. Status: **complete, verified; stopping here as requested.**

Scope: the existing Version B region world only. Additive data, additive
migration, no geometry/gameplay redesign. Grid scouting and grid marches remain
untouched.

## 1. Checkpoint and safety

- Pre-edit checkpoint: `E:\down\chrom\checkpoint-fog-scout-army-20261026`
- 47 pre-existing candidate files copied, plus `SHA256SUMS.txt` and
  `RESTORE.md` (49 files total). All 47 hashes compared after copy: **0
  mismatches**. Earlier checkpoints were not modified.
- Migration `20261026000000_phase_25_region_fog_scouts` is additive
  (`CREATE TABLE`/indexes/foreign keys only). Applied to dev `the_realm` and
  `the_realm_test` without reset. No accounts, kingdoms, regions, buildings,
  armies, marches or resources were deleted.
- Version B remains the only map: 7,482 regions, unchanged region ids,
  adjacency, spawns, capitals and production data. `/map?map=a` still renders
  Version B.

## 2. Investigation findings that drove the design

1. The frozen region world already provides everything scouting needs:
   region ids, polygon geometry, polygon interior anchors, and `TileEdge`
   adjacency. No new geometry or synthetic radius was justified.
2. The existing `ScoutMission`/`ExploredTile` system is tile/grid based and
   cannot express region frontiers. It was left untouched; separate region
   models avoid changing grid behaviour.
3. A hidden region leaks through many surfaces, not just the base map:
   owner/capital rows, building icons, armies, spawn reservations, stronghold
   and building endpoints, and conquest info. Filtering only the visible SVG
   would not be enough; the API had to be authoritative.
4. “Sequential frontier exploration” is a graph rule, not an animation rule.
   It needs real adjacency: route through discovered regions, end on exactly
   one undiscovered region, and never step over another fogged region.
5. Refresh recovery requires persisted route, route index, origin and absolute
   server timestamps. Client-computed progress cannot survive a reload or be
   trusted for discovery.
6. Region marches previously used the grid travel formula. They needed a
   region-only `steps × 30s` clock while leaving combat, composition, conquest,
   capital protection, garrisons, attack resolution and grid timing alone.

## 3. Implemented behaviour

### Per-player discovery and fog

- Additive `RegionDiscovery` keyed by `(playerId, worldId, regionKey)` with a
  unique constraint.
- Seeding is narrow and real: every region the ruler actually owns/spawns in,
  plus at most four deterministic regions sharing a real `TileEdge` boundary
  (ordered by region index). No ring/radius reveals.
- Existing region-world rulers are initialised lazily on their first
  authenticated map/scout read; newly owned regions are synchronised into the
  set so conquest never hides the ruler’s own land.
- `GET /api/world/regionmap` filters sparse owner/building rows and armies to
  discovered regions and returns `discoveredRegionKeys`. Hidden spawn
  reservations are redacted until at least one region of that spawn is known.
- Stronghold, buildings and conquest-info reads reject hidden regions (own
  regions always readable). A fogged region returns no ruler, capital,
  building, garrison or army data.
- Fog is one combined SVG path painted **above every gameplay and unit layer**
  (`#070b10`, opacity 0.93, `pointer-events: none`), so no owner tint, crown,
  building, army or scout can show through. A fogged selection opens only the
  minimal `FrontierPanel`, which has no props for hidden gameplay intel.
- Spawn outlines are clipped to discovered regions, and march routes are drawn
  only across segments whose endpoints are both discovered.

### Scout headquarters and missions

- New real building `scout_hq` (“Scout Headquarters”):
  **150 gold, 100 wood, 50 stone**, max level **1**, **one per ruler**, only in
  the region world, built on an owned region through the existing construction
  route. Construction creates the ruler’s persisted scout row in the same
  transaction. It produces nothing and grants no army capacity; its only effect
  is unlocking scouting.
- Additive `RegionScout` (one per player, persisted current region/status) and
  `RegionScoutMission` (origin, target, route, route index, absolute timestamps,
  status, completion/cancellation times).
- The client submits only `{ targetRegionKey }`. The server resolves the
  scout’s persisted region, validates ownership/HQ/one-active-mission, and
  rebuilds a BFS route over real adjacency using only discovered intermediates.
  Routes through water/impassable terrain, already-discovered targets, and
  targets not on the one-edge frontier are refused.
- Lifecycle: `MOVING` → `DISCOVERING` → `COMPLETE` (or `CANCELLED`), at
  **10 seconds per adjacent edge** and **5 seconds of survey**. Discovery is
  inserted only when the server-confirmed survey completes; the target stays
  fogged while `MOVING`/`DISCOVERING`.
- A 1-second worker sweep plus lazy advancement on scout/regionmap reads keeps
  completion timely. Completion and cancellation are idempotent and
  owner-scoped. A refresh returns the persisted route/index/status/timestamps.
  Recall returns the scout to its origin and never reveals the destination.
- A mounted medieval scout is rendered in the owner kingdom colour, anchored to
  real region interiors, and moves with Version B pan/zoom. An independent
  `scouts` layer preserves the original seven toggles (eight total) and is
  presentation-only.

### Region armies

- Region march duration is now exactly `route.steps × 30_000 ms`; grid march
  duration and all combat/conquest rules are unchanged.
- Moving armies render as a recognizable medieval footman (distinct from the
  mounted scout) in the attacker’s owner colour, using the authoritative route,
  step count and `departsAt`/`arrivesAt` to reconstruct position after refresh.
- Attack rows optionally expose stable `attackerPlayerId`/`defenderPlayerId`
  for owner colours. Fog is painted above all units, so hidden units never
  appear.

## 4. Verification evidence

### Automated

| Check | Result |
|---|---|
| Server suite | **46 files / 251 tests passed** |
| Web suite | **8 files / 119 tests passed** |
| Server TypeScript | `tsc -p apps/server/tsconfig.json --noEmit` clean |
| Web TypeScript | `tsc -p apps/web/tsconfig.json --noEmit` clean |
| ESLint on touched files | clean |
| Production build | `npm run build` succeeds; only the pre-existing Vite >500 kB chunk warning |

New/expanded coverage includes fog seeding/adjacency/lazy recovery/owned sync,
spawn redaction, hidden-region API 404/no-leak, reveal behaviour, HQ
cost/uniqueness/scout creation, no-HQ refusal, sequential route validation,
deterministic 10s/5s progression with injected clocks, refresh persistence,
racing sweeps/idempotency, cancellation owner-scope/no-reveal, cross-player
isolation, forged payload rejection, 30s marches, fog/scout/army rendering,
zero-strength relocation copy, layer independence, frontier-panel rendering,
Version B geometry and regression suites.

### Live API (TestRuler01, dev database)

- Initial discovery: 10 regions (6 owned + 4 real adjacent); regionmap returned
  rows/armies only inside that set; a hidden region returned 404/NOT_FOUND for
  stronghold and buildings, with no owner/capital/march leak.
- Built `scout_hq` at `region-5781` (201): `hq {regionKey, level:1}`,
  `canLaunch:true`.
- Mission `region-5781 → region-5474 → region-4875 → region-4282 → region-4487`:
  4 edges, 40,000 ms movement + 5,000 ms survey. Route index advanced about
  every 10 s; target remained fogged through `DISCOVERING`; completion at about
  5 s revealed `region-4487` (fog 7,472 → 7,471). Scout finished IDLE there.
- Recall: mission CANCELLED, scout returned to its origin, target still hidden.
- After reveal, the formerly hidden region’s stronghold/buildings returned 200
  and conquest info no longer reported `NOT_FOUND`.
- Army: 5 militia recruited, then MOVE `region-5474 → region-5781`; one edge had
  `arrivesAt − departsAt = 30,000 ms`. After arrival the attack was RESOLVED and
  the standing army of 5 was at `region-5781`; the moving marker disappeared.

### Live DOM/SVG (isolated TestRuler01 session)

- 7,482 base region paths; one combined fog path with `data-fog-count=7471`,
  fill `#070b10`, opacity 0.93, `pointer-events="none"`, and the fog layer is
  the **last** child of the map SVG (after ownership/crown/spawn/building/
  march/army/scout/moving-army layers).
- Eight layer toggles. Turning `scouts` off removed only the scout marker/route;
  armies and marches stayed. Turning it back on restored the marker.
- Live scout marker: `data-status=MOVING`, `data-moving=1`, dashed route line,
  transform changed over 3 s. Recall restored an IDLE marker at the origin and
  the target stayed fogged.
- Clicking fogged `region-5807` opened only `frontier-panel` (no region-info
  panel): “Unexplored”, real frontier routes, launch action, no owner/building
  data. Network showed no stronghold/buildings requests for it.
- `scout_hq` appeared at high zoom as `data-building="scout_hq"`, title
  “Scout HQ · level 1”, on `region-5781`.
- `/map?map=a` still rendered Version B: 7,482 paths, `worldKind:"region"`,
  fog count 7,471, eight toggles.

## 5. Honest limitations / notes

- **No screenshot or raster visual evidence is available.** The browser
  screenshot tool refused because the tab was not considered visible. All visual
  claims above are DOM/SVG/API observations, not inspected pixels.
- The live army observation showed the pre-tweak title “Your host — 0 troops”.
  The final copy change (“Your host” when strength is zero) is covered by a new
  unit test, the full web suite and the production build, but was not
  re-observed in a second live march.
- Live verification intentionally changed dev-only test-account data:
  TestRuler01 now has a Scout HQ at `region-5781`, `region-4487` revealed, and 5
  militia relocated to `region-5781`. No production/account data was deleted.
- No unrelated UI redesign, combat/conquest change, geometry change, database
  reset, or new gameplay feature was started.
