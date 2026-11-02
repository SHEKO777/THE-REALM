# Version B Gameplay Architecture — Real Kingdoms on the Traced Map

**Status: analysis + plan only. Nothing implemented. Spawn geometry, coordinates and the blue-outline
design are frozen (per approval). This document answers the six architecture questions and waits for
explicit approval before any code, migration, database or UI change.**

**Revision 2 (review round 2).** D1–D6 are accepted as recorded in §13. This revision adds the two
clarifications required before sign-off:

- **§6.1 — exact capital-domain behaviour.** The existing capital "radius 3" is not an ownership
  grant and never transfers land (capital anchors are unconquerable); a kingdom's initial ownership
  is exactly the six approved regions, written only by six conditional claims. One new one-line
  decision, **D7** (capital landmark radius metadata in region worlds), carries a recommended
  default for confirmation.
- **§6.2 — initial construction is playable immediately.** Verified against the real building
  rules: 21 usable slots on the six regions, and the starting purse (400 gold / 200 wood / 200
  stone) covers a full first-minute build set under the existing validation — no new building
  types, no bypasses, no auto-placed starters (D5).

Scope: make a new player's kingdom genuinely occupy its six outlined Version B regions — real
ownership rows, real castle and buildings on those regions, real expansion by the existing military
march mechanic — while the legacy world, the 3 existing accounts and all approved spawn geometry
stay untouched.

---

## 0. Executive answers (the six questions)

1. **Will the player actually own the six Version B region ids on spawn?**
   Yes — exactly the six approved regions, and no more. Each Version B region becomes a real server
   row (a "region tile" in a new world, see §4) and the six tiles are owned with the *same* atomic
   mechanism the game already uses for all territory: `Tile.ownerPlayerId` written with conditional
   `updateMany` (compare-and-swap). Spawn performs exactly six ownership writes and nothing else; the
   capital landmark's radius never grants territory (§6.1), and no other mechanic runs at spawn. The
   map renders exactly what the server stores, keyed by the same `region-N` ids.

2. **Will castle and starting buildings be associated with those same regions?**
   Yes. The main castle **is the castle region itself** — the seat, not a constructible structure
   (the game has no castle building type and none is added): `Tile.isCapital = true` plus a
   `CAPITAL` landmark anchored on that region (fortification 12, immunity, name — same mechanics as
   today; stored radius per D7, §6.1). Buildings are normal `TerritoryBuilding` rows whose `tileId`
   FK points at region tiles — identical constraints (`@@unique([tileId, type])`), slots, costs and
   upgrade rules. There are no auto-placed starting buildings today and none are added (decision
   D5), but the player can construct any of the 7 existing building types immediately from the
   starting purse on the six regions — verified numbers in §6.2 (21 usable slots; a first-minute set
   of farm + sawmill + quarry + gold mine + barracks costs 270 gold / 160 wood / 120 stone against a
   400 / 200 / 200 purse).

3. **Do build / claim / expand operate on Version B or on the 50×50 grid?**
   On Version B — for players whose kingdom lives in the region world. Expansion is the *existing*
   mechanic, not a new one: military marches (`POST /api/attacks`; the gold "claim" endpoint was
   removed in Phase 16). On the region world a march is routed over the region adjacency graph
   (19,980 region-neighbour pairs), travels with the same time formula, resolves in the same worker,
   and conquers with the same conditional write and footprint transfer (radius reinterpreted as BFS
   depth; as in the legacy world this transfer is only ever triggered by a conquerable landmark
   anchor, so capitals never sweep a domain — §6.1). The legacy 50×50 world stays live and untouched
   for the 3 existing accounts; the world is resolved per player (`Player.worldId`), with legacy
   players resolving to `main` exactly as today.

4. **How does the server validate ownership, adjacency, building placement, costs, conflicts
   against real region ids?**
   Exactly as it does today, with region-aware spatial lookups behind the same rules — see §7.2 for
   the full validation chains. Highlights: ownership = conditional CAS on `ownerPlayerId`, never a
   client claim; adjacency = shared-edge neighbour set ∩ owned tiles (grid keeps Chebyshev 8-dir);
   buildings = owner check + unique(tile,type) + slot count + config cost + `spendResourcesAtomic` in
   one transaction; conflicts = DB unique indexes + conditional writes (`MARCHING→RESOLVING` claim,
   owner-predicated conquest, unique spawn-tile reservation) + launch-time checks re-run at
   resolution ("the tx re-runs these against fresh DB state and never trusts this output" — existing
   design property).

5. **If the current architecture cannot support this directly, what is the smallest safe change?**
   Today the gameplay engine and the map are *disconnected*: the server has no region rows, no region
   adjacency, no per-player world resolution for region ids, and the web map is presentation-only.
   The smallest safe change is an **additive "region world"** on top of the existing engine
   (recommended design R1–R6, §3): one new `World` row (`main-b`, kind `region`), region state stored
   as `Tile` rows with a new `regionKey` column (public identity = the map's `region-N`), one new
   `TileEdge` adjacency table (~19,980 rows), two spawn tables, three nullable columns
   (`Player.worldId/spawnId`, `Attack.worldId`), plus dispatch/gates in the affected entry points and
   an idempotent seed script. No existing table's meaning changes; no existing row is touched;
   combat math, economy numbers, building rules and the legacy world are untouched. The one genuine
   architectural choice (region-tiles vs a separate Region table) is D1 in §13.

6. **Can this be implemented additively, preserving the existing system, with map and server always
   in agreement?**
   Yes. Single source of truth = server rows; the client renders only fetched state and never invents
   ownership; region ids are the join key and are append-only (Phase 12 invariant: the first 4,000
   ids are byte-identical, new ids continue the sequence — so the map can never disagree about
   identity). All migrations are additive with defaults + backfill; the seed is ledgered and
   idempotent; the legacy world can even keep serving registrations if the region world is absent
   (fallback), so nothing hard-fails.

---

## 1. What exists today (verified in code — "already works")

| System | Where | Today's behaviour (works, unchanged) |
|---|---|---|
| Worlds / tiles | `prisma/schema.prisma` (`World`, `Tile`) | One world row `main` (50×50, 2,500 tiles) with immutable `seed`/`size`; tiles keyed `@@unique([worldId,x,y])`, `Tile.id` is a UUID. |
| Ownership primitive | `Tile.ownerPlayerId` | The **only** ownership truth. All writes are conditional CAS (`updateMany … where ownerPlayerId: expected`). |
| Territory change | `apps/server/src/modules/combat/service.ts` | Military marches only: `POST /api/attacks` → unit escrow → A* route (`game/world/pathing.ts`) → `Attack` row → worker claim `MARCHING→RESOLVING` (`apps/server/src/jobs/worker.ts`, 10 s sweep) → battle (`game/combat/resolve.ts`) → conditional conquest + footprint transfer → garrison moves conditionally. |
| Conquest rules | `apps/server/src/game/territory/conquest.ts` | Pure `checkConquerable`: terrain ∈ {plains,forest,hill,desert}, not own target, capital immune, castle protected, adjacent (8-dir) to owned land. Re-run at launch **and** at resolution. |
| Protection / immunity | `game/config.ts` → `combat/service.ts` | Defender-only 48 h new-player protection (from `User.createdAt`); capitals never conquerable. (`conquest.cooldownMs` / `maxOwnTileSearch` exist in config but are **not enforced anywhere** — dead values, noted.) |
| Buildings | `apps/server/src/modules/buildings/*`, `game/buildings/config.ts` | 7 types (no "castle" type — the seat is a flagged tile + landmark); slots 3/tile, 6 on capital; cost `ceil(base·L^1.6)`; atomic resource spend; `@@unique([tileId,type])`; ownership-only placement (no adjacency gate, no level gate); routes `/api/world/tiles/:x/:y/buildings[…]`. (Pre-existing quirks, flagged, out of scope: `construct`/`upgrade` enforce *base* slots and charge the *undiscounted* cost, while `listBuildings` reports the archetype slot bonus and discounted price.) |
| Economy | `modules/economy/service.ts` | `spendResourcesAtomic`, Decimal(20,6), production from summed building levels. World-agnostic. |
| Registration | `modules/players/service.ts` | One transaction: player + stats + resources + homeland slot (one of 5 seed-derived areas, least-loaded) + **one** capital tile + `CAPITAL` landmark + starter hero. A new ruler therefore owns exactly **one tile** today. (Pre-existing defect: `assignHomeland` only rejects water, so a capital can land on void/mountain — untouched; region worlds simply never use this path.) |
| Armies | `modules/army/service.ts` | One per player; `locationX/Y` (nullable); placed at capital when created; lazy upkeep/desertion. World-agnostic except position columns. |
| Landmarks | `game/world/landmarks.ts` | Anchor tile + Chebyshev `radius` = domain transferred on conquest; fortification + intel from kind. No owner stored (reads the anchor tile). |
| Scouting / fog | `modules/scout/service.ts` | Grid-box based: `ScoutMission` (has `worldId`), `ExploredTile` per (player, world, x, y), Chebyshev distances. |
| Caravans / trade castles / bosses | `modules/caravan`, `modules/trade`, `modules/events` | Coordinate- and route-bound to the grid world (`findRoute`, castle tiles, boss/lair positions). |
| Realtime | `apps/server/src/realtime/socket.ts` + `apps/web/src/features/realtime/socket.ts` | Rooms `player:<id>`; `battle:resolved`, boss events; client refetches authoritative state on reconnect. |
| Web client | `apps/web/src/**` | Full game client for player-level systems (army, heroes, market, quests, …) with fetch + CSRF (`lib/http.ts`) + react-query. |
| Web maps | `pages/MapPage.tsx` (A), `pages/MapPageB.tsx` (B), `pages/map/worldB.ts` | **Purely local geometry.** Version B: 7,482 regions (`region-0…region-7481`, stable/append-only), pan/zoom, drag-threshold selection, minimap — but nothing from the server. `apps/web/src/app/navigation.ts` states the intent: *"Territory and Buildings remain server-side game systems with no standalone nav entry until the new map grows them."* |
| Tests | `apps/server/tests/**` (44 suites) | Vitest + Postgres test DB guard (`setup.ts`/`dbGuard.ts`), CSRF cookie helpers (`helpers.ts`), `cleanDb()` order. |

**The gap** is exactly one missing bridge: the map's 7,482 ids and the server's spatial engine do not
know about each other. Everything else — ownership, marches, combat, buildings, economy, protection,
worker, realtime, tests — already exists and is proven.

### 1.1 Relevant existing files (quick reference)

| File | Role | Planned status |
|---|---|---|
| `prisma/schema.prisma` | All models | **Additive change** (§4) |
| `apps/server/src/modules/combat/service.ts` | Launch + resolution + conquest writes | Small dispatch changes (§7.3) |
| `apps/server/src/game/territory/conquest.ts` | Pure conquest rules | 1-signature change (adjacency passed in) |
| `apps/server/src/game/world/pathing.ts`, `coords.ts` | Grid A* / 8-dir helpers | Unchanged (grid); new region router alongside |
| `apps/server/src/modules/buildings/*` | Place/upgrade | Region-keyed routes added (§8) |
| `apps/server/src/modules/players/service.ts` | Registration | Spawn assignment added (§6) |
| `apps/server/src/modules/{world,conquest,scout,caravan,trade,events}/service.ts` | World resolution (`name:"main"` hardcodes — 13 runtime sites across 9 modules) | Swept to per-player resolution / gated (§7.1) |
| `apps/server/src/jobs/worker.ts` | Sweeps | Unchanged (resolution reads the attack's world) |
| `apps/server/src/scripts/seed-world.ts`, `expand-world.ts` | Seeding patterns (ledger, idempotency, snapshots) | Template for the new seed script |
| `apps/web/src/pages/MapPageB.tsx`, `pages/map/worldB.ts` | Map rendering + selection + local geometry | Extended (ownership layer + actions) (§9) |
| `apps/web/src/lib/http.ts`, `features/realtime/socket.ts` | POST/CSRF + realtime | Reused |
| `packages/shared/src/{combat,conquest,buildings,world}.ts` | Zod schemas | Extended with region variants (§8) |
| `docs/SPAWN_LAYOUT_PROPOSAL.md`, `docs/qa/spawn-layout-proposal/spawn-layout.json` | Approved geometry (frozen) | Consumed as-is by the seed script |

---

## 2. Requirements the bridge must satisfy

From the approval + this review round:

- R-A Real ownership of the six listed `region-N` ids; the map's blue outlines correspond to real
  server territory, not a decorative overlay.
- R-B Castle + buildings genuinely on those regions, under the current rules (no new building types,
  no new economy).
- R-C Expansion using existing mechanics, operating on the visible map.
- R-D Server-side validation of ownership, adjacency, placement, costs, conflicts against region ids.
- R-E Smallest safe change; additive; existing accounts/kingdoms/gameplay preserved; map and server
  always agree.
- R-F Spawn geometry, coordinates, radius, tile groups, outline design: **unchanged**.

---

## 3. Target architecture — "one more world, the same engine"

### 3.1 Design rules

- **R1 — Single source of truth.** The server is the only authority for ownership/state; the client
  renders fetched state keyed by region id and never invents ownership (no optimistic ownership
  writes; refetch/invalidate after actions and on `battle:resolved`/reconnect).
- **R2 — Same ownership primitive.** Region ownership uses `Tile.ownerPlayerId` and conditional
  writes, exactly like the legacy world. No second ownership system exists anywhere.
- **R3 — Public identity is `regionKey`.** The `region-N` string (already the map's id) is the API
  and storage identity of a region. Coordinates are internal only.
- **R4 — Fail-loud internals.** Region tiles carry synthetic, deliberately out-of-grid coordinates
  (`x = 100000 + index`, `y = 0`). Any un-ported grid math touching a region tile fails bounds checks
  loudly (or returns no route) instead of silently computing nonsense.
- **R5 — Append-only ids.** Phase 12 invariant: existing region ids never change; new map work
  appends ids. This is what guarantees map ↔ server agreement about *identity* forever.
- **R6 — Additive only.** New tables/columns with defaults, backfills only, no row rewrites of
  meaning, no deletions, no change to combat math/economy/rules.

### 3.2 The one architectural choice (D1)

**Recommended: regions are rows in the existing `Tile` table of a second world (`main-b`, kind
`region`).** Rationale: buildings FK them, capitals are `Tile.isCapital`, landmarks anchor on them,
ownership uses the identical CAS writes, armies/marches store their position in the existing integer
columns, and every rule (`checkConquerable`, slots, costs, fortification, footprint filters) is reused
rather than re-implemented. Result: *one* ownership mechanism and *one* set of rules — the strongest
possible "map and server always agree" story.

Alternative considered: a standalone `Region` gameplay table. It avoids synthetic coordinates but
requires a parallel ownership path, a parallel/polymorphic building FK, a parallel landmark anchor,
and duplicated validation logic — i.e. two systems that can drift. Not recommended; listed for a fair
decision (D1 in §13).

### 3.3 Region-tile convention (the only "trick", heavily boundary-tested)

| Property | Value | Why |
|---|---|---|
| World | `name: "main-b"`, `kind: "region"`, `size: 7482` (documented: region count for region worlds) | One world row per spatial model |
| `Tile.regionKey` | `region-N`, `N = 0…7481` | The map's own id |
| `Tile.x,y` | `100000 + N`, `0` | Unique per world; **out of any grid bound** (grid math fails loudly) |
| `Tile.terrain` | `"plains"` (v1, decision D2) | Conquerable, cost 1; authorable later with zero schema change |
| `Tile.ownerPlayerId` | player | Same ownership primitive |
| Coordinates in `Landmark` / `Army` / `Attack` | The region tile's synthetic x,y | Zero schema churn; region-aware code always resolves via `regionKey` |

---

## 4. Data model additions (exact)

One additive migration folder (pattern of `20261014000000_phase_20_scouting`: `migration.sql` +
`presence.sql`), e.g. `prisma/migrations/20261019000000_phase_13_region_world/`.

1. **`World.kind`** — `TEXT NOT NULL DEFAULT 'grid'` ∈ {`grid`,`region`}. Existing rows default to
   `grid`; nothing reads it until the new code paths do.
2. **`Tile.regionKey`** — `TEXT NULL` + `@@unique([worldId, regionKey])` (Postgres treats NULLs as
   distinct, so all legacy grid tiles are unaffected).
3. **`TileEdge`** (new) — `id UUID PK`, `worldId FK→World`, `aTileId FK→Tile`, `bTileId FK→Tile`,
   `@@unique([aTileId,bTileId])` (canonical `a<b` by the seed), `@@index([bTileId])`.
   Seeded: **19,980 pairs** (measured: 7,482 regions, 39,960 directed half-edges, symmetric, no
   self-loops; degree min 1 / avg 5.36 / max 10 on the 7,406-region mainland).
4. **`KingdomSpawn`** (new) — `id UUID PK`, `worldId FK`, `spawnIndex INT`, `name TEXT`,
   `centerX/centerY/radius DOUBLE` (Version B world units — informational + assertion anchor),
   `castleTileId FK→Tile UNIQUE`, `reservedByPlayerId UUID? UNIQUE FK→Player (SetNull)`,
   `reservedAt TIMESTAMPTZ?`, `createdAt`; `@@unique([worldId, spawnIndex])`.
5. **`KingdomSpawnTile`** (new) — `spawnId FK`, `tileId FK` **UNIQUE** (DB-level no-overlap guarantee
   across spawns), `ord INT`; PK `(spawnId,tileId)`. 60 rows (10 × 6, frozen).
6. **`Player.worldId`** — `UUID NULL FK→World (SetNull)`, **`Player.spawnId`** — `UUID NULL UNIQUE
   FK→KingdomSpawn (SetNull)`. Legacy players: NULL ⇒ resolve to `main` (byte-identical behaviour).
7. **`Attack.worldId`** — `UUID NULL FK→World (SetNull)`; migration backfills existing rows to
   `main`; new marches always set it. This removes the two `name:"main"` resolutions inside the
   combat service (§7.1) and lets the worker serve both worlds.
8. **No changes** to `Landmark`, `Army`, `TerritoryBuilding`, `ScoutMission`, `ExploredTile`,
   `TradeCastle`, `Caravan`, `WorldBoss`, `PlayerResource`, `Hero`, … — region worlds either reuse
   them via the conventions in §3.3 or are explicitly gated (§7.4).

**Backfill:** `UPDATE "Attack" SET "worldId" = (SELECT id FROM "World" WHERE name='main') WHERE
"worldId" IS NULL;` — idempotent, additive. Nothing else is backfilled.

---

## 5. Seeding the region world (idempotent, ledgered)

- **Export artifact** (new, committed): `apps/server/src/scripts/data/region-world.json` — 7,482
  region ids (index order) + 19,980 `[a,b]` edge pairs, generated once from the *same* live geometry
  the map uses (`worldB.ts` via the existing in-page recon pipeline in
  `docs/qa/spawn-layout-proposal/tools/spawn-layout-recon.mjs`, which already parses all regions and
  edges), plus a SHA-256 hash and counts.
- **`apps/server/src/scripts/seed-region-world.ts`** (template: `expand-world.ts` — `DataMigration`
  ledger `phase13-region-world`, before/after snapshots, batch `createMany skipDuplicates`):
  1. Upsert `World` `main-b` (`kind:"region"`).
  2. Insert 7,482 region tiles (`regionKey`, synthetic coords, `terrain:"plains"`).
  3. Insert 19,980 `TileEdge` rows.
  4. Insert the 10 spawns + 60 spawn tiles **exactly as approved** (`spawn-layout.json`: centers,
     radius 1642, member lists, castle region per spawn; S1…S10 by ascending bearing).
  5. Verify invariants (fail non-zero otherwise): counts match the artifact hash; 60 unique tiles;
     each spawn's 6 tiles edge-connected; each castle ∈ its member list; every member on the
     mainland component; spawn ids/centers equal the approved values.
  6. Snapshot assertion: users/players/resources/owned tiles/capitals/buildings in ALL other worlds
     unchanged.
- **Drift guard:** a server test re-verifies artifact counts/hash/… and a web-side QA re-run of the
  export asserts an identical hash (both trivial, cheap).
- Re-running is a no-op after the ledger entry (or a safe continuation if interrupted).

Spawn geometry source of truth remains `docs/qa/spawn-layout-proposal/spawn-layout.json`
(unchanged, approved).

---

## 6. Spawn assignment at registration (real ownership)

`POST /api/players` keeps its contract; when the region world exists (production after seeding), new
characters are created **in it**; when absent (e.g. bare dev/test DBs) the legacy homeland flow stays
as a harmless fallback (R6), so no environment hard-fails.

Inside the existing single registration transaction (after player + stats + resources + starter hero):

1. **Reserve a spawn — atomic CAS, exactly-once:**
   `UPDATE "KingdomSpawn" SET reservedByPlayerId=$player, reservedAt=now()
   WHERE id=$picked AND reservedByPlayerId IS NULL` → `count=1` wins; on `0`, re-pick and retry
   (bounded, e.g. 3 attempts); if none free → error `SPAWNS_FULL` → HTTP 409 *"All 10 starting areas
   are occupied."* (rolls back: no player row is created).
   The `UNIQUE(reservedByPlayerId)` index is the backstop; a retried signup aborts earlier on
   `UNIQUE(userId)` (`PLAYER_EXISTS`) and the transaction rollback releases the reservation — i.e.
   **idempotent retries** for free.
2. **Claim the six tiles:** `UPDATE "Tile" SET ownerPlayerId=$player WHERE id IN (six) AND
   ownerPlayerId IS NULL` → expect exactly 6. (They can only be non-NULL if data was tampered with;
   then abort — no partial kingdoms.)
3. **Castle:** `UPDATE "Tile" SET isCapital=true WHERE id=$castle AND ownerPlayerId=$player`.
4. **Landmark:** upsert `CAPITAL` at the castle region ("<Name> Keep", fortification 12, capital
   immunity — same mechanics as today). Stored radius: per decision D7 (§6.1); recommended **0** in
   region worlds, making the domain-transfer path structurally unreachable for capitals. Either way
   no land is ever transferred by this landmark (§6.1).
5. **Player links:** `worldId = main-b`, `spawnId = the reserved spawn`. `startRegionIndex` stays
   NULL (it belongs to the legacy 5-homeland model); the legacy `assignHomeland` is not called.
6. Army: created lazily by existing code — `ensureArmy`/`capitalOf` find the capital region tile and
   store its (synthetic) coordinates, so **no army schema or code change is needed** for the
   spawn-time garrison placement.

After registration, `GET /api/world/regionmap` shows the six regions owned by the player, the castle
flag and the landmark; the map's blue outline for that spawn stays (it now sits on real, owned
territory — outline + owner tint coexist; outline design unchanged).

### 6.1 What the capital "radius 3" controls — exactly (review point 1)

**Today (verified in code, not assumed).** `Landmark.radius` has exactly two consumers that act on
it in the entire server (every other reference only stores it or serves it for display):

1. **Conquest domain transfer** (`modules/combat/service.ts`, resolution): *if* an attacker conquers
   the very tile a landmark is anchored on, holdable tiles within Chebyshev `radius` of that anchor —
   and belonging to the defender just defeated — transfer with it (filters: holdable terrain, never a
   capital tile, never a third party's land, never the requester's own, never trade-castle tiles;
   the write stays conditional on the pre-battle owner).
2. **The stronghold panel** (`modules/conquest/service.ts`, `strongholdInfo`): a *read-only preview*
   of that same footprint. It writes nothing.

Nothing else reads it. In particular:

- **Capital protection never used the footprint.** Capital immunity comes from the `isCapital` flag
  plus `conquest.capitalImmune` / `combat.capitalImmune` (both `true`), enforced in three
  independent places: launch (`combat/service.ts` rejects capital targets outright), the pure
  `checkConquerable` (`CAPITAL_IMMUNE`), and resolution (re-checked before any write).
- **The capital's radius-3 domain therefore never transfers to anyone** — the anchor cannot be
  conquered, so consumer (1) is unreachable for capitals. The +12 fortification comes from the
  landmark *kind* spec (`CAPITAL: { radius: 3, fortification: 12 }`), not from the stored radius.
- **The 48 h new-player protection** is attributed to `User.createdAt` and gated on the attacker; it
  is unrelated to landmarks, radius or footprint size.
- The 25–34 figure quoted earlier was a **size-parity measurement** for re-interpreting this same
  transfer path as BFS depth on the region graph — it describes what *would* sweep *if* a capital
  anchor were conquerable. It was never an ownership grant, and spawn does not run the footprint
  code at all.

**In Version B (proposed behaviour, explicit).**

- Initial ownership is written by exactly one mechanism: the six conditional claims in step 2
  (`expect exactly 6`); step 3 flags the castle region `isCapital`. No preset, no domain sweep, no
  other writer. A spawn-time assertion plus test (§6.3) locks this in.
- The capital landmark keeps `fortification: 12`, the seat name, and capital immunity — parity with
  the legacy world's *mechanics*.
- **D7 (recommended): store `radius: 0` for region-world `CAPITAL` landmarks.** Consequence: the
  domain-transfer path is structurally dead even if capital immunity were ever toggled, and the
  stronghold panel can never display an impossible footprint. Nothing else changes — fortification,
  immunity, naming and map rendering never read the stored radius. Observable difference today:
  none (in the legacy world the radius-3 capital domain is already unreachable; the only visible
  effect is the enemy-capital stronghold panel omitting a preview that could never happen).
  *Alternative:* keep `radius: 3` (also safe — the two guards above are independent), if literal
  spec parity is preferred. Either way this is a one-line choice; please confirm with D7.
- Conquerable seats (FORTRESS / STRONGHOLD / OUTPOST / MINE_SITE, if ever authored onto regions)
  keep the **domain-comes-with-the-seat** rule unchanged — on the region graph the domain is BFS
  depth `radius` over `TileEdge`, same filters (13B). That is the *only* mechanic that ever moves
  more than one region per conquest, exactly as in the legacy world.
- A rival can later take one of the six regions only through normal march rules: adjacency to
  *their* land on the region graph, holdable terrain, not the castle region (immune forever), and
  never while the defender's 48 h protection runs. One region per conquest unless a landmark seat is
  involved. The castle region itself can never be conquered.

| Mechanic today | Source | On Version B spawn |
|---|---|---|
| Initial ownership | 1 capital tile (legacy) | **Exactly the 6 approved regions** (six CAS claims, test-asserted) |
| Capital immunity | `isCapital` + config flags (3 enforcement sites) | Unchanged (castle region immune from day one) |
| Capital fortification | landmark kind spec (+12) | Unchanged |
| 48 h new-player protection | `User.createdAt` (attacker-gated) | Unchanged |
| Domain transfer (`radius`) | conquest of a landmark anchor only | Unchanged rule; capital anchors unreachable; D7 makes it structural |
| Expansion | military marches only | Same mechanic on the region graph (§7.3) |

*Flagged pre-existing quirk (not changed):* the stronghold panel computes a footprint preview for
any anchored landmark including capitals, even though capital conquest is blocked in the same
payload. Region worlds inherit current semantics; D7 removes the misleading case by construction.

### 6.2 Initial construction is playable immediately (review point 2 — verified)

All numbers below are read from the code (`game/buildings/config.ts` costs; `STARTING_BALANCES` in
`game/economy/config.ts`; `construct` in `modules/buildings/service.ts`).

**Surface facts.**

- **The main castle is not a constructible building.** The catalogue is exactly 7 types (farm,
  sawmill, quarry, gold mine, gem mine, warehouse, barracks); there is no castle type and none is
  added. The castle is the seat — castle region flagged `isCapital` + `CAPITAL` landmark — placed at
  spawn exactly as today's capitals are (steps 3–4 above). It needs no build action because it is
  not built; it is established. (If a *player-built* castle action were ever wanted, that is a new
  building type and a separate approval; it is not part of this plan.)
- **Slots per region:** 3 on normal regions, **6 on the castle region** → the six-region start has
  **21 usable slots** (versus **6** on today's one-tile start — strictly roomier). `construct`
  enforces the base numbers (pre-existing quirk: the archetype `buildSlotsBonus` is displayed by
  `listBuildings` but not enforced by `construct`; unchanged, out of scope).
- **Placement rules:** ownership-only (no adjacency or distance requirement), one building per type
  per region (`@@unique([tileId,type])`), no player-level gate, atomic resource spend, quest hook
  (`build`). Buildings are slot-based and have **no map footprint** — they never consume geometry,
  so six regions impose no spatial conflict.
- **Starting purse:** 400 gold, 200 wood, 200 stone, 300 food, 5 gems — and *no passive income*
  until production buildings exist (Phase 16), which is exactly why the first builds must be
  affordable. They are.

**Costs to level 1 (charged, i.e. the undiscounted `costFor` — pre-existing quirk: the archetype
build-cost discount is displayed but not charged; unchanged):**

| Building | gold | wood | stone | level-1 effect |
|---|---|---|---|---|
| Farm | 60 | 40 | 0 | +18 food/h per level |
| Sawmill | 60 | 0 | 30 | +14 wood/h per level |
| Quarry | 70 | 30 | 0 | +12 stone/h per level |
| Gold mine | 0 | 50 | 50 | +8 gold/h per level |
| Gem mine | 250 | 80 | 120 | +0.4 gems/h per level |
| Warehouse | 50 | 50 | 20 | +20% storage cap per level |
| Barracks | 80 | 40 | 40 | +10 army capacity per level |

**First minute, concrete:** farm + sawmill + quarry + gold mine + barracks =
**270 gold / 160 wood / 120 stone** → affordable immediately, leaving **130 gold / 40 wood /
80 stone** spare (army base capacity is 30; the barracks raises it). All 7 types together cost
**570 gold / 290 wood / 260 stone** and intentionally wait for first income; the gem mine (the
"expensive" one) is affordable but rationally comes after the core set. No territory beyond the six
regions is needed: all 7 types fit on the castle region (6 slots) + one normal region (3 slots),
with 4 untouched regions (12 slots) still free — and *duplicating* producers on further regions is
the standard growth path (production = summed levels across every owned tile).

**Limitations caused by the six-region layout:** none material. The constraints are the same
economic pacing as the legacy world (resources, not space). The castle region is one of the six and
the other five are ordinary land; building on any of the six is the identical code path.

**No new building types; no validation bypassed.** Region-keyed routes call the same `construct` /
`upgrade` chains (§7.2): same costs, same slots, same atomic spend, same unique constraints, same
event log and quest hook.

### 6.3 Consistency guarantees (server ↔ visible map) and spawn assertions

- The server rows are the only truth (R1): the map renders `/api/world/regionmap` + `/api/world/spawns`
  and never invents ownership; the blue outlines are drawn from the regions' own paths, keyed to the
  six stored ids.
- Spawn-time invariants (enforced inside the registration transaction and re-asserted by tests):
  exactly six tiles claimed; all six belong to the registered spawn (frozen lists from
  `spawn-layout.json`); the castle region is one of the six; the player owns nothing outside the
  six in any world; no other tile anywhere changes ownership.
- Every later change (conquest, footprint sweep) uses the same conditional-write discipline and is
  re-checked at resolution, so what the map fetches after any action is exactly what the database
  holds.

**11th kingdom:** registration is blocked with the clear message above (decision D3; product-level
impact flagged, capacity expansion is a follow-up content phase — the architecture supports N
spawns, nothing hardcodes ten).

---

## 7. Gameplay wiring, system by system (works / small change / new / gated)

### 7.1 World resolution sweep (small, mechanical)

13 runtime sites resolve the world by hardcoded `name:"main"` across 9 modules: `world/service.ts`
(1), `conquest/service.ts` (3), `combat/service.ts` (2), `buildings/service.ts` (1), `scout` (1),
`caravan` (2), `trade` (1), `events` (1), `players/service.ts` (1 — the spawn bootstrap). New helper
`worldOfPlayer(tx, player)` (player.worldId → world; NULL ⇒ `main`) replaces them. Legacy players
resolve to `main`, so **behaviour for existing accounts is byte-identical**. Scripts (offline tools)
are out of scope.

### 7.2 Validation chains (answers Q4 concretely)

- **Ownership** — `Tile.ownerPlayerId`; every state change uses a conditional write
  (`where ownerPlayerId: <observed>`), so concurrent writers can never double-apply. Clients send
  *intent + region id*, never ownership.
- **Adjacency** — pure `checkConquerable` currently computes `isAdjacent(target, owned)` internally
  (8-dir Chebyshev). Change: the caller supplies `adjacent: boolean` (one signature param). Grid
  callers pass exactly today's computation (verified by existing tests); region callers pass
  `neighbourSet(target) ∩ ownedTileIds ≠ ∅`, where `neighbourSet` is one indexed `TileEdge` query
  (≤10 rows). No rule changes: same terrain allowlist, same live-dead checks, same order.
- **Building placement** — existing chain, reused verbatim per region: `ownedTile(regionTileId,
  player)` (`NOT_FOUND`/`NOT_OWNER`) → duplicate check `@@unique([tileId,type])`
  (`DUPLICATE_BUILDING`) → slot count (3 / 6 on capital) (`NO_SLOT`) → `def.costFor(level)` →
  `spendResourcesAtomic` (all-or-nothing Decimal spend) → insert → event log + quest hook. One
  transaction, identical to today.
- **Resource costs** — unchanged; region worlds spend/earn through the same economy service (food/
  gold/wood/stone/gems, Decimal(20,6), atomic).
- **Conflicts/races** — existing layered guards, inherited by region worlds: conditional
  `MARCHING→RESOLVING` claim (exactly-once resolution even with overlapping workers), owner-predicated
  conquest `updateMany`, state re-checked at resolution (adjacency/ownership/terrain/capital/locks
  may all have changed en route), DB uniques (`worldId,x,y`; `tileId,type`; spawn-tile unique;
  one-spawn-per-player), spawn reservation CAS. Nothing trusts launch-time state or the client.

### 7.3 Marches on the region graph (the largest single change — "expansion works")

- **Router** (new `game/world/regionRoute.ts`): Dijkstra over `TileEdge` with per-region terrain cost
  (v1 all plains ⇒ uniform; formula identical `TERRAIN_MOVE_COST` scale). Adjacency cached in-process
  per world (`Map<tileId, tileId[]>`, ~20k pairs ≈ 1–2 MB, immutable after seeding — documented
  invariant; deterministic neighbour ordering for reproducible paths). Cost is returned in the same
  units `marchDurationMs` already consumes, so **travel time formula, minimum, and 6 h cap are
  unchanged** (sanity figures: graph diameter 107 steps; a full cross-map march of militia ≈
  30 s + 107×20 s ≈ 36 min).
- **Launch** (`combat/service.ts` dispatch by world kind): resolve region tiles instead of x/y;
  skip grid `inBounds`; everything else identical — level gate, staging tile must be yours, target
  not own, castle/capital/terrain checks, **adjacency via edges**, protection check, upkeep settle,
  unit escrow with conditional decrements, `Attack` row with `worldId`, path stored as the sequence
  of `regionKey`s, garrison pinned to the staging region.
- **Resolution** (worker, same sweep): load `Attack.worldId`; region branch resolves tiles via
  `regionKey`; fortification = building levels + landmark fortification (same);
  `isCastleTile` short-circuits false for region worlds (no trade castles there in v1); battle math
  unchanged; survivors refunded; **conquest** = same conditional write; **footprint** = BFS depth
  `landmark.radius` over `TileEdge` with the *same* filters (holdable, not capital, owner ∈ {null,
  defeated defender}, never requester, trade-castle set empty). This transfer path only ever runs
  on a conquerable landmark anchor — capitals are immune, so a capital domain is never swept
  (§6.1; radius policy D7). The 25–34 region figures (S1…S10: 32, 34, 28, 30, 29, 29, 30, 34, 33,
  25) remain footprint-size parity measurements only — never an ownership grant at spawn. Garrison
  conditional move on conquest, event log and the same `battle:resolved` emit close the resolution
  exactly as today.
- **MOVE marches, cancel, attack list** — same code paths; list payload returns `fromRegion/toRegion`
  and path as region ids for region-world attacks (grid payload unchanged).
- **conquest-info / stronghold** — region-keyed variants of the existing read-only guidance
  (`GET /api/world/regions/:regionKey/…`), same response semantics (conquerable, reasons, adjacency,
  staging region, route estimate, intel band, footprint preview).

### 7.4 Status matrix (works today / small change / new / deferred)

| Subsystem | Status for region worlds |
|---|---|
| Ownership, capitals, conditional writes, protection, capital immunity | **Works unchanged** |
| Buildings (rules, costs, slots, upgrade) | **Small change**: region-keyed routes + tile resolution |
| Marches (escrow, travel formula, worker, resolution, conquest, footprint) | **Small change + new router** (§7.3) |
| Economy, army recruit/upkeep/mercenaries, quests hooks, heroes, items, market, chat, alliances, rankings, achievements, auth, admin | **Work unchanged** (player-level) |
| Registration/spawn, region map/spawn reads | **New** (§5, §6, §8) |
| Realtime | **Works**; region payload fields added to `battle:resolved` |
| Scouting + fog of war | **Deferred** (v1: region world fully visible — D4). Scouting stored grid-box discovery; porting = BFS-based reveal, own phase |
| Caravans, trade castles, trade settlement | **Deferred** (coordinate/route/castle bound) |
| World boss / lairs | **Deferred visibility** in region world (spawned/positioned on the grid world) |
| Minimap (string-grid) | **Deferred** for region world |
| Legacy `/api/world/tiles` viewport + `/api/world/landmarks`/`armies`/`minimap` | **Gated** for region players with a clear `NOT_AVAILABLE_IN_WORLD` message (replaced by `/api/world/regionmap`) |

No deferred item can break the new world: every one of them either has no region-world data (reads
return empty/gated) or is not invoked; the region gameplay loop (own → build → march → expand) is
complete without them.

---

## 8. API surface

**New (all auth-guarded, CSRF on mutations — same conventions):**

- `GET /api/world/spawns` → the 10 approved spawns: `{spawnIndex, name, center, radius,
  regionKeys[6], castleRegionKey, reservedBy: {id,displayName}|null}`. Powers the outline layer
  including *occupied* spawns (outlines retained, per the approved design).
- `GET /api/world/regionmap` → `{ world:{name, kind, regionCount}, myPlayerId, owners:[…],
  regions:[{regionKey, ownerId|null, isCapital, buildings:[{type,level}], landmark?:{kind,name}}],
  armies:[{regionKey, playerId, strength}] }` — **sparse**: neutral regions with no state are
  omitted; payload grows only with actually-played state (≤7.5k small records late-game).
- `GET /api/world/regions/:regionKey/conquest-info` and `GET /api/world/regions/:regionKey/stronghold`
  (region-keyed equivalents of the existing guidance endpoints).
- `GET/POST /api/world/regions/:regionKey/buildings`, `POST …/buildings/:type/upgrade`.
- `POST /api/attacks` — `LaunchAttackSchema` becomes a discriminated union: the existing
  `{fromX,fromY,toX,toY,kind,units}` shape (unchanged, grid) **or** `{fromRegion,toRegion,kind,units}`
  (region worlds; mixing rejected server-side).
- `GET /api/attacks` — region-world rows expose `fromRegion/toRegion/path: regionKey[]`.

**Extended shared schemas** (`packages/shared/src/regionworld.ts` new + edits): `RegionKeySchema`
(`/^region-\d+$/`), `RegionBuildSchema`, `RegionAttackSchema`, spawn/region-map response types.

**Explicitly gated for region players (v1, clear error message):** `GET /api/world/tiles`,
`/api/world/minimap`, `/api/world/landmarks`, `/api/scout*`, trade/caravan/boss entry points, legacy
`GET /api/world/regions` (the 5-homeland list).

**Unchanged:** every grid-world contract (x/y endpoints keep working exactly as today for the legacy
world and its 3 accounts).

---

## 9. Web plan (MapPageB becomes the playable world map)

- **New feature folder** `apps/web/src/features/world/{api.ts,types.ts}` — regionmap/spawns/
  conquest-info/buildings/attacks clients; react-query keys `["regionmap"]`, `["spawns"]`,
  `["attacks"]`; invalidate after actions; refetch on `battle:resolved` and reconnect (pattern
  already used by `useSocketEvents`); light 30 s polling fallback.
- **Ownership layer** (new component under `pages/map/`, e.g. `RegionOverlayB.tsx`): owner tint fill +
  strokes per region, capital glyph, building pips, army strength markers at region centroids, march
  lines as polylines through the path's region centroids — drawn after the terrain/decoration groups
  and before the existing selection highlight (same render order discipline as the selection ring).
  All geometry reuses the regions' own `d` paths via an id→path map — one stroke/fill pass, no
  invented shapes: **the outlines ARE the real territory shapes**.
- **Spawn outlines (approved design, unchanged):** blue 3 px non-scaling stoke, 8% fill; dashed
  equal-radius circle; S1–S10 labels; drawn from reserved regions' own paths; **retained after
  occupation** (occupancy state comes from `/api/world/spawns`), so the blue outline + owner tint
  coexist.
- **Selection panel:** region info (owner, terrain, buildings, landmark, spawn affiliation); actions
  based on server guidance: build/upgrade on own regions (list + costs), march (ATTACK/MOVE) with
  unit picker, conquest-info reasons + estimated arrival, "Starting area, unclaimed" for free spawns.
  Every action → server → invalidate + refetch (R1).
- **No other page changes**; nav already points at the map ("until the new map grows them" — this is
  that growth).
- QA: visual evidence via the existing in-page render pipeline (Phase-12 pattern), plus scaling/zoom
  checks for outline thickness and overlay legibility.

---

## 10. Additivity, preservation and rollback

- **Never touched:** spawn coordinates/geometry (`spawn-layout.json`), all `worldB*` files, the 3
  existing accounts and their tiles/buildings, the `main` world data, combat math
  (`game/combat/resolve.ts`), economy numbers, building rules/costs, grid-world API contracts, all
  other web pages. No account resets; no deletions.
- **Additive migration** with defaults + one-attack backfill; `presence.sql` companion; documented in
  `docs/PROGRESS_MAP_PHASE13x.md`.
- **Rollback:** previous server build ignores the new tables/columns (all defaults keep legacy
  behaviour); not seeding `main-b` reverts registration to the legacy homeland path with no
  redeploy; the web map rollback switch (`?map=a`) is untouched. A checkpoint directory
  (`checkpoint-map-phase13-<date>`, append-only pattern) is created before the first edit.
- **Idempotency:** seed ledger; reservation CAS; `PLAYER_EXISTS` retry semantics; duplicate seed
  inserts skipped — a crash mid-run is always a safe continuation.

---

## 11. Phased implementation plan (each phase ends with tests + `tsc`/eslint/build + progress doc)

**13A — Region world core + real spawn ownership (server).**
Migration §4; export artifact + `seed-region-world.ts` §5; world-resolution sweep §7.1; spawn
assignment §6; `GET /api/world/spawns` + `regionmap`; region-keyed buildings routes + dispatch;
capability gates §8.
*Tests:* `spawns.test.ts` (exclusive reservation under concurrency, 11th → 409, retry idempotency,
exactly-6 claims and **nothing else owned** (no domain/footprint grant of any kind; D7 radius policy
asserted), castle+landmark present, castle region capital-immune, geometry equals approved lists),
`region-world.test.ts`
(seed idempotency + counts/hash, edge symmetry, mainland connectivity of spawns 6/6, regionmap
payloads), buildings region cases, full legacy regression suite.
*Outcome:* new kingdoms genuinely own their six regions; castle and construction are real; the map
can render authoritative state.

**13B — Expansion on the region graph (server).**
`regionRoute.ts` (cache + Dijkstra), combat dispatch (launch/resolution/MOVE/list/cancel),
`checkConquerable` adjacency param, footprint BFS, conquest-info/stronghold region routes,
`Attack.worldId` usage, realtime payload fields.
*Tests:* `region-marches.test.ts` — launch→arrival→conquest happy path; adjacency rejection; capital
immunity; new-player protection; footprint domain = BFS depth for conquerable landmarks only, and
capital anchors never sweep a domain (D7);
two marches race one target (one winner, no lost update); MOVE semantics; worker restart-mid-flight
(Postgres-persisted); NO_ROUTE for disconnected targets.
*Outcome:* a region kingdom expands exactly like a legacy kingdom.

**13C — Map B playability UI (web).**
§9: ownership layer, spawn outlines (unchanged design), selection panel, build & march dialogs,
march lines, army markers, realtime refetch; visual QA evidence.
*Outcome:* the approved "real playable kingdom occupying its six outlined regions" experience.

**13D — Deferred parity (separate approvals, later).**
Scouting + fog on the region graph; caravans/trade castles/trade settlement for region worlds; world
boss visibility; B minimap; legacy-map retirement/porting of the 3 accounts; spawn-capacity content
expansion beyond 10 areas.

---

## 12. Acceptance mapping (original requirements → design)

| Requirement | Where satisfied |
|---|---|
| 10 coastal spawns, equal Void distance, etc. (approved) | Frozen; consumed verbatim by §5/§6 |
| Kingdom really owns the 6 region ids (Q1) | §3.3 + §6 (CAS writes) |
| Castle + buildings on the same regions (Q2) | §3.3 + §7.2 (same FK/rules) |
| Build/claim/expand on the visible map (Q3) | §7.3 (marches on the region graph) |
| Server validates ownership/adjacency/placement/costs/conflicts (Q4) | §7.2 |
| Smallest safe change (Q5) | §3/§4 (additive block + dispatch + gates) |
| Additive; map and server always agree (Q6) | R1–R6, §10 |
| Blue outlines = real boundaries, persistent, not fake ownership | §9 (outlines from region paths keyed to server state) |
| Initial territory = exactly the six approved regions; capital radius never grants ownership (review 2, point 1) | §6.1, §6.3, D7 |
| Immediate player-built construction under existing rules and starting purse; no new building types; no auto-starters (review 2, point 2) | §6.2, D5 |
| Existing accounts, kingdoms, geometry untouched | §10 |
| No implementation before approval | Status line + §13 |

---

## 13. Decisions (D1–D6 settled per your review round 2; D7 recommended — one line to confirm)

- **D1 — Storage model: region-tiles in `Tile` (§3.2).** Confirmed — it supports the approved
  Version B regions as the authoritative gameplay territory.
- **D2 — Terrain v1: uniform plains.** Confirmed — political map colours remain purely visual and
  are never represented as gameplay terrain.
- **D3 — 10-spawn limit kept for this phase, with a clear response when all spawns are occupied**
  (HTTP 409, "All 10 starting areas are occupied."). Confirmed; capacity expansion beyond 10 is a
  later content phase (the architecture supports N).
- **D4 — Fog of war deferred.** Confirmed.
- **D5 — No automatically placed starter buildings; immediate player-built initial construction
  mandatory.** Confirmed — feasibility verified against the real rules in §6.2 (21 usable slots;
  first-minute set 270/160/120 against a 400/200/200 purse; same validation, no new building types).
- **D6 — Deferred features stay gated (§7.4), provided they do not block the core loop**
  (registration → six-region ownership → construction → marches → conquest → expansion). §7.4
  verifies nothing gated can block it. Confirmed.
- **D7 — Capital landmark radius in region worlds (new; recommended default).** Store `radius: 0`
  for the region-world `CAPITAL` landmark so the domain-transfer path is structurally unreachable
  for capitals; fortification 12, immunity, naming and rendering are unaffected (§6.1 states exactly
  what changes and what does not — nothing observable today, where the capital domain is already
  unreachable because capital anchors are unconquerable). Alternative: keep `radius: 3` with the
  existing guards. **Unless you say otherwise, implementation will follow the recommendation.**

---

## 14. Risks & mitigations

- **Un-ported grid math touching region tiles** → fail-loud synthetic coordinates (§3.3), explicit
  capability gates (§8), the §7.1 sweep checklist, and the 13A/13B regression suites.
- **Id drift between map and server** → committed export with hash guard; append-only id invariant;
  seed verifies against the approved spawn lists.
- **Overlapping/partial spawn ownership** → three independent guards: spawn-tile unique index,
  reservation CAS, all-6-tiles-must-claim check.
- **Resolution races** → inherited conditional-claim architecture; explicitly tested in 13B.
- **Path cache staleness** → TileEdge is immutable per seeded world; cache keyed by world id;
  documented invariant.
- **Payload/rendering size** → sparse regionmap (only non-neutral state); the B map already renders
  all 7,482 region paths today — the overlay adds one fill/stroke pass.
- **Product risk of the 10-player cap** → surfaced as D3 before implementation.
- **Pre-existing quirks inherited, not changed** (flagged only): `construct`/`upgrade` ignore the
  archetype slot bonus and the archetype build-cost discount that `listBuildings` reports;
  `assignHomeland` (legacy path only) can place a capital on void/mountain;
  `conquest.cooldownMs`/`maxOwnTileSearch` are dead config.
- **Concept risk "capital domain = 25–34 owned regions"** → disproven in §6.1 (capital anchors are
  unconquerable; spawn writes six CAS claims only), locked by the §6.3 spawn assertions and by D7's
  structural radius choice.
- **"Can a new kingdom build from minute one?"** → verified in §6.2 against real costs and the
  starting purse; 13A adds region-keyed construct/upgrade tests on top of the legacy suite.

---

*Prepared as a read-only analysis. No code, schema, database, account or map data was modified.
Spawn geometry and outline design remain exactly as approved. D1–D6 are settled (§13); D7 carries a
recommended default for a single final confirmation. Implementation begins only after explicit
approval.*
