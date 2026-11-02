# THE REALM — 10 Coastal Kingdom Spawns & Multi-Tile Starting Areas

**Pre-implementation proposal — analysis and validation only. No game code changed. Status: awaiting approval.**

Date: 2026-10-16 (Phase 13 design study)
Map under study: final expanded Version B world (Phase 12 result, 7,482 presentation regions, Void centre (1928, 1146) wu)
Evidence: `docs/qa/spawn-layout-proposal/` (5 PNG previews, machine-readable `spawn-layout.json`, reproducible in-page scripts in `tools/spawn-layout-recon.mjs`)

---

## 0. Executive summary

- **Exactly 10 spawn areas** are proposed, evenly spaced at **36°** around the actual Void centre (1928, 1146).
- All 10 spawn **centres are exactly equidistant from the Void: R = 1642.0 wu** (measured spread ≤ 0.006 wu, i.e. rounding of the reported coordinates only). This is the **largest practical common radius**: every chosen bearing independently allows 1642–1664 wu, and the binding one (347°) is capped at 1642.25 wu by its coastline plus the enforced 30 wu shoreline clearance.
- Each spawn is a **reserved starting territory of 6 edge-connected regions** (the map's actual tiles), compact (all 6 tile centres within ≤ 53.5 wu of the spawn centre), with a designated **castle tile**.
- **No overlaps**: 60/60 distinct reserved region ids; the closest two areas are 894.6 wu apart (boundary-to-boundary), the closest two centres 1014.8 wu.
- The proposal is drawn on the **actual map geometry** and rendered in the previews using the exact reserved-region path data — the same `d` strings the live map renders (see §C).
- **One architectural decision is required before implementation** (§D): the live gameplay world (server, 50×50 tiles) and the Version B map (7,482 regions, the map players see) are currently **two disconnected systems**. The spawn reservation needs a documented bridge. Recommended: a new additive `KingdomSpawn` table keyed by the traced-map region ids + centre coordinates; new registrations are assigned a random free spawn atomically. No existing accounts, kingdoms or data are touched.

Stop condition respected: the geometry was not forced — the required equidistant 10-spawn layout exists on the real coastline with a clean margin (no artificial land, no map edits).

---

## 1. What was inspected (facts this proposal is built on)

### Map (Version B — the map players see)
- 7,482 regions (`region-0..region-7481`), of which **7,406 mainland** + **51 southern-islet chain** + **21 west island** + **3 rocks (1+2+1 regions)** — islands are separate connected components.
- The mainland is one polygon (`coastRing`, bbox `[241.9, −526.3, 3662.0, 2824.9]`); 6 water holes: the Void (centroid (1929.3, 1147.3), area 323,118 w²) + 4 lakes + the southern lagoon (area 581,091 w²).
- Region adjacency is exact edge-sharing (verified: 50,832 shared edges, median 6 neighbours/cell, 0 edges shared by 3+ regions).
- Region size: median area 986 w² (~31 wu across); p05 628 / p95 1,469.
- Radial coastline extent (32-ray, Phase-12 table, re-verified) ranges **1566.0 wu (112.5°) … 1699.7 wu (146.25°)**; beyond-sampling residual: the east-tip needle reaches r ≈ 1743 wu at ~96° (thin cells, avoided by design).

### Gameplay (server, inspected read-only)
- Live world: `World("main", size=50, seed "the-realm-test-world-v1")` — 2,500 tiles on the **50×50 grid**, 1,264 of them `void` (a disc of radius ≈ 20 at (24.5, 24.5)).
- Territory = per-tile `Tile.ownerPlayerId`; conquest requires 8-direction adjacency; conquerable terrains = plains/forest/hill/desert.
- "Kingdom" today = the player row + a capital tile (`Tile.isCapital`, `Landmark CAPITAL`, footprint radius 3, fortification 12). **No separate Kingdom table exists.**
- Buildings: 7 types (`farm, sawmill, quarry, mine, gem_mine, warehouse, barracks`), per-tile slots = **3 (6 on the capital tile)**, unique per (tile, type), costs `ceil(base·level^1.6)` in gold/wood/stone.
- Registration: `POST /api/players` → transaction creates player + resources + a homeland slot (`assignHomeland`, 5 legacy homelands, min-fill) + capital + hero.
- Existing data: **3 accounts** (FreshLord, SHEKO, ASAS); 1 owned tile, 1 capital, 0 territory buildings, 5 trade castles, 8 landmarks. All preserved by this proposal (no writes to them).

### The architectural gap (must be decided, see §D)
The web map has **no server data** (no ownership display, no claim UI), and the server world has **no rendering**. The traced region ids (`region-N`) are presentation-only today. The spawn system is the natural first bridge: it introduces server-side reservation keyed by traced-map tiles, plus a web overlay that renders those exact tiles.

---

## A. Map and spawn geometry

**Actual Void centre used for every measurement and constraint: `(1928, 1146)` wu** (the world module's Void centre; the measured void hole centroid is (1929.3, 1147.3), Δ ≈ 1.9 wu — the same centre used by all Phase 11/12 radial tables).

**Common proposed spawn-centre radius: `R = 1642.0 wu`** for all 10. Constructed exactly (each centre = Void centre + R·direction(bearing)); recomputed from the reported coordinates: 1641.998–1642.004 wu (spread 0.006 wu = 2-dp rounding). Documented tolerance: **±0.01 wu**.

### A.1 The 10 spawns

| ID | Bearing (from N, cw) | Centre (x, y) wu | Distance to Void | Coastline at bearing | Gap to coast | Castle tile |
|---|---|---|---|---|---|---|
| spawn-1 | 23°  | (2569.58, −365.47) | 1642.0 | 1683.25 | 41.25 | region-6085 |
| spawn-2 | 59°  | (3335.47, 300.31)  | 1642.0 | 1694.50 | 52.50 | region-4258 |
| spawn-3 | 95°  | (3563.75, 1289.11) | 1642.0 | 1722.50 | 80.50 | region-282  |
| spawn-4 | 131° | (3167.23, 2223.25) | 1642.0 | 1685.50 | 43.50 | region-4980 |
| spawn-5 | 167° | (2297.37, 2745.92) | 1642.0 | 1681.25 | 39.25 | region-5158 |
| spawn-6 | 203° | (1286.42, 2657.47) | 1642.0 | 1683.75 | 41.75 | region-4662 |
| spawn-7 | 239° | (520.53, 1991.69)  | 1642.0 | 1684.00 | 42.00 | region-6842 |
| spawn-8 | 275° | (292.25, 1002.89)  | 1642.0 | 1682.75 | 40.75 | region-6416 |
| spawn-9 | 311° | (688.77, 68.75)    | 1642.0 | 1694.00 | 52.00 | region-6683 |
| spawn-10| 347° | (1558.63, −453.92) | 1642.0 | 1672.25 | 30.25 | region-5781 |

Bearings = `23° + k·36°`. "Coastline at bearing" = outermost mainland land along that ray (measured, 0.25 wu resolution); "gap" = clearance between the centre and the sea.

### A.2 Why 1642 is the largest practical common radius

- For each of the 360 bearings the solver found the **maximum centre radius** at which a valid 6-region starting cluster exists **and** the centre keeps ≥ 30 wu clearance from the sea (exact segment distance to the coastline and all 6 water rings), scanning r = 1750 → 1150 wu (5 wu steps, 1 wu refine).
- The chosen 10 bearings independently allow **1642, 1653, 1664, 1658, 1655, 1651, 1653, 1654, 1652, 1664** wu — the common radius is their minimum, **1642** (binding bearing 347°, whose coast sits at 1672.25 wu; 1672.25 − 30 = 1642.25).
- All 36 possible rotations of the 36°-spaced bearing set were evaluated; offset 23° is optimal. Every alternative rotation forces at least one bearing into a tight coastal sector and lowers the common radius:
  - East sector 104–115° (the 112.5° dip): max centre 1436–1495 wu;
  - South-west sector 248–267°: 1325–1491 wu;
  - West-NW sector 284–292°: 1216–1487 wu;
  - 293–300° (deep WNW bay): no feasible centre ≥ 1150 wu at all.
- The full 360-value feasibility array is recorded in `docs/qa/spawn-layout-proposal/spawn-layout.json`.

### A.3 Spacing between spawn centres

- **Minimum centre distance: 1014.8 wu** (all consecutive pairs; equals the perfect-decagon chord 2R·sin 18° = 1014.84 — i.e. the even distribution maximises the minimum pairwise distance for 10 equal-radius points).
- **Average centre distance: 2303.8 wu**; maximum 3284.0 wu (= 2R, opposite spawns).
- **Minimum boundary-to-boundary distance between complete starting areas: 894.6 wu** (spawn-7 ↔ spawn-8), measured over all region boundary vertices.
- Context: a full starting area spans ~130 wu, so even the closest pair of territory walls is ~7 area-diameters apart.

### A.4 How the spawns cover the world

One spawn per 36° sector, on ten different coastal reaches of the real coastline:

| Sector | Spawns | Coast reached |
|---|---|---|
| N / NE | spawn-10 (347°), spawn-1 (23°), spawn-2 (59°) | north chain; NE reach |
| E / SE | spawn-3 (95°), spawn-4 (131°) | east tip (all-legacy flank); SE coast |
| S | spawn-5 (167°), spawn-6 (203°) | south coast east & west of the lagoon |
| SW / W | spawn-7 (239°), spawn-8 (275°) | west lobe and the west coast bulge |
| NW | spawn-9 (311°) | northwest coast |

No two spawns share a sector, a coastline reach, or a tile. The southern lagoon shore, the islet/rocks and the west island are untouched — areas are all on the mainland (island components are deliberately excluded: they are isolated from expansion adjacency).

---

## B. Starting territory layout

Every spawn = **6 edge-connected regions** reserved as one starting territory. Composition method (deterministic, documented): the region containing the spawn centre is the castle tile; the 5 additional tiles are the nearest adjacent regions (by tile centre) reachable through shared edges, rejecting sliver tiles (< 420 w² net) and heavy-vertex cells (> 150 vertices).

| Spawn | Reserved tiles (region ids) | Edges | Net area (w²) | Compactness (max centre dist) | Min area gap to other spawns |
|---|---|---|---|---|---|
| spawn-1 | region-5731, 6085, 6421, 6641, 6946, 7427 | 8 | 4,773 | 37.1 wu | 902.6 wu |
| spawn-2 | region-4208, 4258, 4549, 4666, 5490, 7057 | 9 | 4,781 | 39.2 wu | 899.7 wu |
| spawn-3 | region-219, 282, 976, 2605, 2933, 3398 | 8 | 5,776 | 45.6 wu | 899.7 wu |
| spawn-4 | region-4182, 4264, 4306, 4794, 4980, 6228 | 9 | 6,180 | 47.9 wu | 906.4 wu |
| spawn-5 | region-4963, 5158, 5345, 6404, 6923, 7014 | 9 | 5,015 | 35.9 wu | 906.4 wu |
| spawn-6 | region-4003, 4212, 4662, 5872, 5914, 7099 | 9 | 4,867 | 39.9 wu | 926.4 wu |
| spawn-7 | region-5480, 5499, 5536, 5747, 6586, 6842 | 9 | 5,718 | 38.1 wu | 894.6 wu |
| spawn-8 | region-4040, 4200, 4957, 5838, 6416, 7160 | 9 | 6,433 | 47.6 wu | 894.6 wu |
| spawn-9 | region-4087, 6109, 6253, 6376, 6683, 6911 | 9 | 5,918 | 40.6 wu | 908.6 wu |
| spawn-10 | region-5474, 5592, 5781, 6198, 6427, 7465 | 9 | 7,036 | 53.5 wu | 902.6 wu |

Per-spawn detail (all verified programmatically — see `spawn-layout.json`):

- **Castle tile** = the region containing the spawn centre (see the §A.1 column; e.g. spawn-1 → **region-6085**, tile centre (2587.26, −367.28), area 1,019.7 w²).
- **Connectivity**: each cluster's castle tile reaches all 6 tiles through shared edges (BFS = 6/6 for all ten spawns; internal shared-edge pairs per cluster: 8–9).
- **Full edge lists** (which tile touches which) are in `spawn-layout.json`, e.g. spawn-1: 5731–6085, 5731–6421, 5731–6641, 5731–7427, 6085–6421, 6085–6946, 6421–6641, 6421–6946.
- **Location of castle tiles**: spawn-3's tiles are all legacy (east flank kept as traced); the other 54 reserved tiles are Phase-12 extension regions. 54 + 6 = 60/60 unique ids.
- **Overlap check: none.** All 60 reserved region ids are distinct; minimum inter-area gap 894.6 wu (§A.3).
- **Min distance to other starting areas** per spawn (boundary-to-boundary): 894.6–926.4 wu (table above); the equivalent centre distances are all ≥ 1014.8 wu.

### B.1 Castle and initial buildings — fit under the current rules

Facts (server `game/buildings/config.ts`, `game/world/landmarks.ts`, `modules/buildings/service.ts`):

- The castle is the **capital anchor on its tile** (no separate multi-tile footprint is consumed); under the recommended region-tile model the castle occupies the castle-region tile. Reserved castle tiles here are 735–1,225 w² (≈ 27–35 wu across) — large, single-ring, clean cells.
- **Building slots**: capital tile 6, other tiles 3 → a 6-tile start offers **21 slots**, far more than the 7 existing building types.
- **Starting purse** (gold 400 / wood 200 / stone 200 / food 300 / gems 5) covers immediately: farm (60g, 40w), sawmill (60g, 30s), quarry (70g, 30w), gold mine (50w, 50s) and barracks (80g, 40w, 40s) = **270g / 160w / 120s** — resource extraction and an early military building are affordable from minute one; warehouse (50g, 50w, 20s) and gem mine (250g, 80w, 120s) follow from first income.
- **Expansion**: each cluster sits mid-coast with its full inland side abutting unclaimed mainland — territory growth by conquest is possible in every non-sea direction. The reserved tiles stay reserved to their kingdom.

**Caveat (the one open question, §D):** the above numbers are the *existing* server rules. They apply to the starting area once the spawn space is bridged to the gameplay layer as proposed; today the server grid is a different coordinate space, and this proposal deliberately does not move it.

---

## C. Visual preview

Preview images (in `docs/qa/spawn-layout-proposal/`, also shown in the Review pane):

| File | What it shows |
|---|---|
| `p13-spawns-fit.png` | Whole map, fit view. All 10 starting areas outlined in blue **following their exact reserved-region boundaries**, with centre dots and labels S1–S10; the dashed light-blue circle is the equal-distance ring at R = 1642 wu around the Void. |
| `p13-spawn-S3-east-tip.png` | Close-up: spawn-3 at the east tip (legacy cells; the dashed radius passes through the centre dot). |
| `p13-spawn-S5-south.png` | Close-up: spawn-5 on the southern coast. |
| `p13-spawn-S8-west.png` | Close-up: spawn-8 at the west coast bulge (west lobe). |
| `p13-spawn-S10-north.png` | Close-up: spawn-10 on the north chain (tightest centre-to-coast clearance). |

Rendering method (honest note): the desktop window is hidden in this QA session, so the images are in-page canvas rasterisations of the **live map SVG** (colours baked from CSS variables, sea `#0f3d47`) with the spawn overlay drawn from the **same region `d` path data the map renders** — i.e. the outlines in the previews *are* the reserved tile geometry, not an approximation. Blue outline = stroke `#2f8cff`, 3 px (zoom-invariant), 8 % fill tint, so terrain and borders stay visible. The dashed circle and dots/labels are preview annotations; the production overlay would keep the same outline pattern (vector-effect non-scaling stroke) so it stays crisp at all zoom levels.

How to read the previews: every blue polygon is one reserved tile; shared blue edges are shared tile borders; the dot is the spawn centre (= the equidistant point); the label is the spawn id. Islands, the lagoon, the islet, lakes and the Void are untouched and carry no spawn.

---

## D. Implementation plan (proposed — pending your approval)

### D.1 The bridge decision (required)

Today: **server world = 50×50 grid (gameplay)**; **Version B map = 7,482 regions (rendering)**, no data link. A spawn area must be one object that both layers agree on. Recommended bridge (minimal, additive, no legacy movement):

1. **New table `KingdomSpawn`** (one row per starting area, exactly 10 rows seeded from this proposal):
   - `id` (`spawn-1`..`spawn-10`), `worldId`, `centerX`, `centerY` (Version B world units), `radius` (1642.0), `castleRegionId`, `regionIds` (the 6 reserved ids), `reservedByPlayerId` (nullable, unique), `reservedAt`.
   - The traced-map ids become the **canonical reserved tile identifiers** stored server-side ("exact reserved tile IDs").
2. **Registration wiring** (`POST /api/players`, in the existing creation transaction):
   - Pick a random unoccupied spawn, reserve it with a single conditional update (`… WHERE reservedByPlayerId IS NULL`, check rowsAffected) — atomic; two concurrent registrations can never share a spawn.
   - Idempotent retries: if the player already holds a spawn, return it instead of reserving again (no duplicate castle/territory).
   - All 10 occupied → transaction fails with a clear `409` message ("All 10 starting areas are occupied").
   - The capital is created through the existing capital/landmark creation path, anchored to the spawn (castle region + centre coordinates recorded on the spawn). Existing 3 accounts and their rows are never written.
3. **Rendering**: `GET /api/world/spawns` (read-only) → the web map draws the blue outline layer from `regionIds` → resolved to region paths client-side (`world.regions` lookup). Unoccupied spawns show the outline only (no fake castle/ownership); occupied spawns keep the blue boundary. The outline layer is derived from the DB — it cannot disagree with the reserved ids.
4. **Not trusted from client**: the client never sends coordinates or tile ids; assignment is server-side only; no reroll (a second creation request for an existing account fails on the existing uniqueness rule).

Coordinate mapping note (implemented detail, documented): the spawn coordinates live in the Version B space (the map players see). The legacy 50×50 world is left intact for existing content; the planned world migration (a separate, larger project) will consume this same spawn table unchanged. Alternative (not recommended): mirror spawns onto the 50×50 grid now — it cannot satisfy the blue-outline-on-the-real-map requirement and would relocate existing homelands.

### D.2 Files that would change

| Area | File | Change |
|---|---|---|
| DB | `prisma/schema.prisma` + one migration | `KingdomSpawn` model (additive only; no changes to existing tables) |
| DB seed | new `apps/server/src/scripts/seed-spawns.ts` | seeds the 10 spawn rows from `spawn-layout.json` (deterministic, re-runnable) |
| Server | `apps/server/src/modules/players/service.ts` | spawn assignment inside the existing creation transaction; `409` when full; idempotency |
| Server | new `apps/server/src/modules/world/spawns*.ts` (+ router) | `GET /api/world/spawns` read-only endpoint |
| Server tests | new `apps/server/tests/spawns.test.ts` | assignment, atomicity (concurrent), exhaustion, idempotency, overlap-free, "existing accounts untouched" |
| Web | `apps/web/src/pages/MapPageB.tsx` (+ a small data hook) | spawn overlay layer (blue outlines from server ids), fetch + cache, no fake ownership |
| Docs | `docs/PROGRESS_MAP_PHASE13.md`, QA folder | report + evidence |

No changes to: `worldB.ts` / `worldBTraced.ts` (map geometry frozen), legacy map rendering, building/combat/economy rules, existing accounts/kingdoms.

### D.3 Tests required (before "done")

1. Server unit/integration (vitest): random-but-unique assignment; atomic reservation under two concurrent registrations (one wins, one retries or errors); 11th registration → clear 409; idempotent retry creates exactly one castle/territory; reserved id sets disjoint (60 unique); existing players/capitals unchanged (row snapshots).
2. Geometry guard (re-run of this study's assertions): 10 spawns, equal radius ±0.01 wu, 6 connected tiles each, castle tile in-cluster, all tiles mainland land, zero overlaps.
3. Web: overlay renders exactly `regionIds` (crisp at all zooms); unoccupied vs occupied states; tsc + eslint + `npm run build`.
4. Visual: re-render these preview frames from the implementation overlay and diff against this proposal's images (expect near-zero diff apart from annotation styling).
5. Regression: Phase-12 checks stay green (legacy FNV-1a 3543538630, 7,482 regions, interactions battery).

### D.4 Process & rollback

- Before the first code edit: create checkpoint `checkpoint-map-phase13-YYYYMMDD` (append-only, same format as Phase 12), not overwriting any older checkpoint.
- All changes are additive and revertible by restoring checkpoint files + dropping the new table.
- Map-level fallback `/map?map=a` remains untouched.

### D.5 Acceptance-criteria mapping (your §7)

| Requirement | Status in this proposal |
|---|---|
| Exactly 10 predefined spawn areas | ✓ 10 (spawn-1..spawn-10) |
| Largest practical common distance from the Void | ✓ 1642.0 wu; every alternative rotation lower (§A.2) |
| Distributed around the entire map, well separated | ✓ 36° apart, 10 sectors, min centre distance 1014.8 wu |
| 5–6 connected valid land tiles each | ✓ 6 edge-connected regions; BFS 6/6; all centroids on land |
| Castle + initial buildings fit under actual rules | ✓ §B.1 (21 slots; starter set 270g/160w/120s affordable) |
| Expansion beyond starting tiles | ✓ inland frontier open on all clusters |
| Blue outlines on the actual map | ✓ previews §C from exact reserved-tile path data |
| Outlines match real reserved ids | ✓ rendered from the same region `d` data; server stores those ids |
| Random atomic assignment, persistence, no duplicates | ✓ §D.1 plan (conditional-update reservation in the creation tx) |
| Existing accounts/kingdoms untouched | ✓ no writes; additive table only |
| Type check / lint / build / spawn tests | ✓ planned in §D.3 (to run during implementation) |

---

## Appendix — method, reproducibility, residuals

**Method.** All geometry computed in-page against the live world module (`getWorldB()`): region rings parsed from the shipped `d` strings; edge key = sorted, 2-dp-canonical segment endpoints (50,832 shared keys, adjacency exact); mainland = largest connected component (7,406 regions); validity = centre inside `coastRing`, outside all 6 holes, ≥ 30 wu from every water edge, containing a non-sliver region, and a valid 6-region cluster (greedy nearest-adjacent growth, centroid-distance cap 150 wu, net area ≥ 420 w², ≤ 150 vertices). Feasibility scan: 360 bearings × r = 1750→1150 wu. Rotation: all 36 integer offsets. Scripts: `docs/qa/spawn-layout-proposal/tools/spawn-layout-recon.mjs` (run order documented inside); raw data: `spawn-layout.json` (includes the full 360-value radius array, all tile ids and edges).

**Cross-checks performed.** 32-ray reconstruction vs the Phase-12 after-table: 30/32 bearings match within 0.5 wu; the 2 differences (258.75°, 292.5°) are exactly the bearings where Phase-12 counted island land (W island / W rock) that a mainland spawn must exclude. Bearing convention identical (0° = north, clockwise).

**Honest residuals / trade-offs.**

1. spawn-10's centre clearance is 30.25 wu — at the enforced 30 wu floor (its bearing is the binding constraint). Raising the floor to 45 wu would drop the common radius to ≈ 1627 wu.
2. Six bearings (293–300°) admit no feasible centre ≥ 1150 wu (deep WNW bay) — the chosen rotation avoids the whole sector; harmless but recorded.
3. The east-tip needle reaches r ≈ 1743 wu at ~96° (beyond the 32-ray table's samples, thin cells); spawn-3 sits 80.5 wu inside it by design.
4. Coastal clusters include coastal tiles whose outer edge lies on the shoreline (they are valid land; the blue outline touches the sea edge in the close-ups). Every castle-centre is ≥ 30 wu from water.
5. Tile sizes vary (clipped coastal cells are smaller); all reserved tiles ≥ 480 w² net.
6. The bridge (§D.1) is the one genuine architecture decision; implementation cannot start until it is chosen.
7. Current registration defect observed but not touched: the legacy starter-capital search can place capitals on `void` tiles (it skips only water/owned). This proposal replaces that path for new registrations once approved; existing accounts stay exactly as they are.

**No game code, no map geometry, no database, and no account was modified in this phase. Only files added: this document, the QA preview images, the JSON data and the reproducible scripts.**
