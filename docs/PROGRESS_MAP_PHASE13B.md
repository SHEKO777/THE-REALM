# Progress — Map Phase 13B (region gameplay wiring)

Status: **COMPLETE** — the Version B gameplay loop (march → battle → conquest →
footprint) runs end-to-end on the server-authoritative region graph. Awaiting
approval before Phase 13C (map UI).
Date: 2026-10-17 · Plan contract: `docs/VERSIONB_GAMEPLAY_ARCHITECTURE.md`
(§6.1, §7.2–§7.4, §8, §11; decisions D1–D7)

## What Phase 13B delivered

Existing march/combat/conquest machinery now executes against `main-b`'s real
`TileEdge` adjacency instead of grid coordinates. The legacy 50×50 world is
byte-identical: no grid caller changed behavior, and every payload a grid client
receives is unchanged.

### Addressing (`POST /api/attacks`)

One endpoint, two languages, validated by a single zod `superRefine` (not a
discriminated union — refine-on-union cannot see stripped keys):

- **Grid** (`fromX/fromY/toX/toY`) — unchanged, `GridAttackSchema`.
- **Region** (`fromRegion/toRegion`, regionKeys) — `RegionAttackSchema`; the
  attack row stores the tiles' synthetic coords (`x = 100000 + N, y = 0`,
  schema unchanged, no migration) and `path` as the regionKey[] Dijkstra route.
  `fromRegion/toRegion` are derived via one tile lookup.

Mixing styles → 400 `VALIDATION`. Region ruler + grid body or grid endpoint →
409 `NOT_AVAILABLE_IN_WORLD`. Grid/legacy ruler + region body or region
endpoint → 409 `NO_REGION_WORLD`. Unknown/foreign regionKey → 404 `NOT_FOUND`.
Disconnected route → 400 `NO_ROUTE` (thrown inside the launch transaction, so
escrow rolls back). Cross-world coordinates are structurally impossible: the
synthetic x fails the 50×50 grid bounds loudly (`OUT_OF_BOUNDS`).

### Routing (`game/world/regionRoute.ts` + `modules/world/regiongraph.ts`)

Pure Dijkstra over `TileEdge` (per-terrain `TERRAIN_MOVE_COST`, own MinHeap,
deterministic ordering by region index) with a cached per-world graph
(`regionGraphFor`, keyed by world uuid; `clearRegionGraphCache()` in `cleanDb`).
`TileEdge` is immutable after seeding, so the cache never invalidates mid-run.

### Marches (costs/timing preserved verbatim)

Same escrow, same formula (minimum + cost×msPerCost/speed, 6h cap), same
archetype speed multipliers (warden 0.9, militia 1), same cancel/refund, same
`staleClaimMs` reclaim. `MOVE` relocates the garrison along the region route:
no combat, no escrow burn, no ownership change — payloads now carry
`fromRegion/toRegion` only in region worlds (grid payloads byte-identical).

### Conquest (server-side rules, region graph substrate)

- **Adjacency** = real edge-adjacency (`anyNeighbourOwned`), checked at BOTH
  launch and resolution. `checkConquerable` gained an optional `adjacent?`
  flag: omitted → legacy Chebyshev (pure tests untouched); region callers pass
  edge adjacency explicitly and fail closed (inert NaN coordinate args) if the
  flag is ever omitted by mistake.
- **Capital immunity**: capital regions cannot be conquered, at launch and
  re-checked at resolution. Capital landmark footprint is radius 0 (D7) —
  capitals never sweep.
- **48h new-player protection** for region players, enforced server-side at
  launch and re-validated at resolution.
- **Footprint** = BFS depth over `TileEdge` with the same filters as grid
  `footprintTiles` (holdable terrain, not capital, not the requester's, only
  the defender's or neutral; no trade castles in v1). The legally conquered
  region plus landmark footprint transfers — nothing else; no capital-radius or
  spawn spillover.
- **Concurrency**: conquest writes stay conditional
  (`ownerPlayerId = defender` CAS); racing marches cannot duplicate or corrupt
  ownership; resolution-time ownership/capital revalidation preserved.
- **Resolution** re-resolves the world from `Attack.worldId` (legacy rows fall
  back to `main`) and picks the grid vs region substrate by `world.kind`.

### Endpoints

- Combat routes: `NO_REGION_WORLD` → 409; region launches validated end-to-end.
- Conquest routes: two new read-only GETs —
  `GET /api/world/regions/:regionKey/conquest-info` and
  `GET /api/world/regions/:regionKey/stronghold` — computed from the region
  graph (conquerable flag, protection, BFS-depth footprint preview, fortification).
- `GET /api/attacks` region rows expose `fromRegion`/`toRegion` and regionKey
  paths; grid rows unchanged. `battle.resolved` realtime payloads gained
  `fromRegion`/`toRegion` (region worlds only).

### Bug fix required by the new end-to-end path (documented, not a rule change)

`quests/service.ts recordProgress` swallowed a P2002 mid-transaction; the
aborted Postgres transaction then failed every later statement with 25P02.
Any ruler crossing two achievement thresholds in one resolution (e.g. first
battle win while owning 10+ tiles — reachable in the grid world today) crashed
battle resolution. Fixed with `createMany(skipDuplicates: true)` + `count`
check: idempotent grant semantics unchanged, gems still granted exactly once.
This is an idempotency bug fix, not a gameplay/balance change.

## Rules reused vs changed

**Reused verbatim**: march cost/timing formula, 6h cap, army validation and
escrow, cancel refunds, upkeep settlement, battle math (`resolveBattle`),
stale-claim reclaim, conditional conquest CAS, resolution-time revalidation,
terrain move costs, achievement/quest XP flow, error codes and HTTP statuses.

**Changed/added (13B)**: adjacency substrate for region worlds (edge-based,
not Chebyshev); footprint substrate (BFS depth, not Chebyshev box);
region-keyed addressing + the mismatch-mapping error codes above; region
payload fields on MOVE/battle events/listAttacks; the `recordProgress` fix.

**Documented, not invented**: trade castles do not exist in region worlds v1
(`isCastleTile` naturally false — no `TradeCastle` rows); region tiles are all
`plains` terrain (13A note stands).

## DB changes

**None.** No schema edit, no migration. Region marches reuse the existing
NOT NULL `Attack` fromX/fromY/toX/toY via synthetic coords; `Attack.worldId`
was already stamped by 13A.

## Tests — `npm run test --workspace=@the-realm/server`: **45 files / 245 tests, all green** (automated)

New suite `tests/region-marches.test.ts` (8 tests, isolated fixtures per test —
cleanDb + fresh region-world seed, no dev-account resets):

1. Happy path: new player owns exactly six regions → legal march → conquest
   once; regionmap shows the garrison on the conquered region.
2. Rejections: non-adjacent target, disconnected route (escrow rolled back),
   unknown/foreign regionKey, grid-coords body from a region ruler.
3. Capital immunity + 48h protection at launch, and both re-checked at
   resolution (target made capital mid-march → `CAPITAL_IMMUNE`, owner intact);
   cancel refunds escrow.
4. Footprint = BFS depth: landmark domain (radius 2) sweeps exactly the
   depth≤2 defender-owned/neutral regions — third-party regions spared, depth-3
   stays neutral; capital anchors never sweep (radius 0).
5. Two simultaneous marches → exactly one conquest, no lost update, loser
   resolves cleanly.
6. MOVE: garrison relocates via the region route; no combat, no escrow burn,
   no ownership change.
7. World isolation: region ruler refused on grid surfaces (and vice versa),
   mixed bodies rejected, legacy (worldId NULL) ruler refused on region
   surfaces, a normal grid march still works in the same database, and region
   synthetic coords fail the grid bounds loudly.
8. Worker crash mid-resolution: stale `RESOLVING` claim is reclaimed after an
   app "restart" and the march resolves normally.

Full-suite regression: all pre-existing suites green (237 → 245 with the 8 new).
Server `tsc --noEmit` clean; shared package rebuilt. ESLint: only the
pre-existing errors remain — none in any 13B file.

**Manual browser verification: none performed.** 13B is server-side; the web UI
still predates region addressing (see limitations). Automated tests above are
the verification of record.

## Rollback

Checkpoint `E:\down\chrom\checkpoint-map-phase13b-20261017` (12 pre-edit files +
SHA256SUMS.txt + RESTORE.md; hash-verified). New files to delete are listed in
RESTORE.md. No DB rollback needed (no migration). 13A checkpoint untouched.
Two deltas recorded in RESTORE.md Notes: `quests/service.ts` (pre-edit copy
added before its fix) and `tests/region-world.test.ts` (post-checkpoint
one-line `orderBy` determinism fix, revert instructions included).

## Known limitations / notes for 13C

- **BattlesPage shows synthetic coordinates** (x = 100000+N) for region-world
  rows until the 13C map UI renders `fromRegion/toRegion`; the data is already
  in the payloads.
- The web client cannot yet launch region marches (no UI); the API is fully
  exercised by tests.
- Region worlds have no trade castles/caravans/scouting (13D+); those routes
  keep returning `NOT_AVAILABLE_IN_WORLD` for region rulers.
- `prisma migrate dev` remains forbidden (phase_17 checksum drift); 13B needed
  no migration at all.
- Pre-existing lint errors (pathing.ts whitespace, reset-world-to-50.ts,
  seed-castles.ts, caravan `gameConfig`, trading.test.ts vars) untouched.
- First full-suite run after heavy region seeding can transiently exceed the
  5s default timeout in legacy caravan/trading tests (they pass on rerun; the
  suites share one test DB serially). If this recurs, consider raising their
  per-test timeouts — deliberately left untouched as out of 13B scope.
