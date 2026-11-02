# THE REALM — overhaul progress checklist

## Phase A — Audit and preservation (done)
- Audited code, schema, migrations, tests, saved checklist. No git repo.
- Confirmed dev DB `the_realm` vs test DB `the_realm_test` (localhost:5432).
- Backup before reset: `pre-reset-backup-the_realm.sql` (1.9 MB, pg_dump
  --no-owner --no-privileges). Restore: `psql the_realm < pre-reset-backup-the_realm.sql`.
- Earlier worlds: 128×128 resize, desert biome, daylight palette, latitude frost,
  chunk-cache completeness, registration-bounce fix — all saved and green
  (server 160/160, web 43/43).

## Phase B — Controlled world reset (done, verified)
- Script: `apps/server/src/scripts/reset-world.ts` (compiled to dist).
  Guards: `--confirm=the_realm` flag + DATABASE_URL db-name must equal
  `the_realm`. Deletes game data child-before-parent; keeps tiles (clears
  ownership/capitals), keeps `world` row, keeps ledger except the landmark
  reseed entry, preserves ADMIN users (none existed).
- Result `RESET_OK`: 6 USER accounts + 6 players + armies/attacks/sessions/forts
  removed; 11 tiles released; tiles=16384, worlds=1, migrations 10→9.
- Reseeded via existing `seed-landmarks.js`: `SEED_LANDMARKS_OK`, 14 neutral
  landmarks, 0 players, 0 holdings. Targeted tests 28/28 pass.
- Restore path documented above; reset script never runs at app start.

Recovery audit: 2026-10-11. No git repo. No `prisma migrate reset` / `db push`.
Dev servers were down after the timeout; no listener on 3001/5173 and no node/vite/tsx process was running.

## Saved state verified on disk
- Phase A world resize is saved and applied:
  - `apps/server/src/game/config.ts`: `defaultSize: 128`, capital spacing retuned, desert thresholds.
  - `apps/server/src/game/world/terrain.ts`: desert biome + equatorial belt.
  - `apps/server/src/game/world/pathing.ts`, `apps/server/src/game/territory/conquest.ts`, `apps/server/src/modules/combat/service.ts`: desert movement/hold rules.
  - `apps/server/src/scripts/shrink-world.ts`: ledgered 256→128 shrink/remap/trim/reseed.
  - Logs: `SHRINK_OK`; rerun idempotent; `verify.json`: 16384 tiles, 0 OOB, desert present, holdings preserved.
  - `pre-shrink-backup.sql` exists.
- Phase A map root-cause fix is saved:
  - Bright natural palette, latitude-based frost, desert painter, reduced atmosphere overlays.
  - `worldSize` threaded into chunk layers; void background changed from near-black.
- New first-paint fix in this batch:
  - Chunk layers now carry `complete`; incomplete chunks are not cached.
  - Web tests updated: complete chunks cache once; sparse pre-tile chunks do not cache.

## Last verification actually run
- Web: 43/43 tests pass; `tsc --noEmit` clean; targeted ESLint clean.
- Server: `tsc --noEmit` clean after landmark rename.
- Previous logs: server 158/158; web build OK; lint clean.
- Browser (this session, real screenshots):
  - `/map` loads with zero console errors; main canvas paints illustrated terrain
    (forest canopy, river, hills), castle sprite, domain ring, territory borders.
  - Minimap reads `128×128 REALM` with an accurate viewport rect; hover coords live.
  - Selecting tile (65, 90) opens the real StrongholdPanel: `Dawnfen Keep`
    OUTPOST, Forest, Unclaimed, Fortification 2, 9-tile conquest domain; TilePanel
    shows live conquest assessment.
  - Tile API confirms size 128, capital (89, 99), and all six terrains including
    desert in live server data; all tile requests 200.
  - Environment note: the automation tab starts with ResizeObserver silent, so a
    synchronous initial-size fallback was added to MapViewport; canvas then
    sizes and paints.

## Checklist
- [x] Phase A: 256×256 → 128×128 actual world, data-safe shrink, desert biome, palette/frost fix.
- [x] Phase A follow-up: incomplete chunk layers are never cached; viewport sizes without RO.
- [x] Phase A: browser re-verification of terrain, zoom, panels, minimap sync.
- [x] Registration blocker fixed: creation response seeds the `["player-me"]` cache
  (no more bounce-back to leader selection); `PLAYER_EXISTS` retries recover via
  refetch instead of dead-ending. Backend one-character rule untouched (unique
  `userId`/`displayNameLower`); regression tests for retry-after-success and
  name-taken-no-partials. Full suites: server 160/160, web 43/43, tsc + eslint clean.
- [x] Map visual upgrade: conifer silhouettes (snow only when frosty), ridge facets,
  rotated canopy masses, water glints; paint.test.ts (13 tests). Verified
  in-browser per-biome: forest green, temperate mountain snow-free, water blue,
  desert sand. (Screenshots unavailable in headless env; pixel-readback used.)
- [x] Phase D nations: 5 nations (pyre/mistral/bulwark/gilt/keystone) with identity,
  heraldry, validated profiles (verbatim Phase 16 math + scout axis on Mistral),
  signature starting-hero templates. Archetypes shimmed (legacy branding + stats
  preserved for old rows; ancient class ids rejected at creation, resolve on read).
  `/api/nations` live; selection UI shows nation cards; browser-verified
  register → Mistral → enters game. Suites: server 169/169 (32 files), web 56/56,
  tsc + eslint clean.
- [x] Phase D heroes (model): additive migration `20261012000000_phase_18_hero_model`
  (new `Hero` table only; applied via reviewed SQL + ledger rows with true
  sha256 checksums on dev AND test — `migrate dev` is unusable here because the
  PRE-EXISTING phase_17 file drifted post-apply; that file was NOT touched).
  Starter created inside signup tx (exactly-once via unique key; aborted-tx
  fallback reads outside the tx); ledgered backfill granted FreshLord his
  Dunric Stonehelm; `GET /api/heroes` live. heroes.test.ts (5 tests).
- [x] Phase D heroes (warfare): migration `20261013000000_phase_19_hero_warfare`
  (`InventoryItem.equippedHeroId`, `Army.commanderHeroId`, applied dev+test with
  matching ledger checksums). Hero gear (slot-checked per hero, locked/foreign
  rejected, no double-count in ruler power), commander assignment (ownership +
  ACTIVE + existing army validated), command bonuses in battle resolution
  (stats/gear/abilities; charge/volley/formation/shield/rally documented),
  hero XP + levels from real battles. command.test.ts (9) + heroes equipment/
  commander tests (7/7 file). Full suite 184/185 — one timestamp-precision
  flake in army upkeep (passes isolated; unrelated).
- [x] Phase D heroes UI: `/heroes` page (cards, XP bars, abilities, per-slot gear,
  wearer-targeted equip with power comparison, unequip, take-command) + nav +
  route; army view exposes commander. Browser-verified with FreshLord: equip
  Iron Sword on Dunric, take command, Commanding badge — zero console errors.
- [x] Army upkeep test precision 4→3 (wall-clock flake, math still pinned).
- [x] Phase D scouting + fog + difficulty: `ScoutMission`/`ExploredTile` tables
  (migration `20261014000000_phase_20_scouting`, both DBs, checksums match);
  distance-based durations quickened by nation scoutMult; conditional-claim sweep
  in the worker; discoveries (terrain/holder/landmark/army bands/danger) +
  explored radius persisted exactly once; per-tile `explored` flag feeds a fog
  veil on the main map; TilePanel ScoutSection + `/scouting` page with live
  countdown + reports. Pure difficulty gradient (OUTER→CORE) with tests.
  Verified LIVE: launch 201 → countdown → sweep COMPLETE → report (MID danger)
  → tile explored. Suites: server 196/196 (36 files), web 58/58.
- [x] Phase E bosses (backend): 6 deterministic lairs (3 world on MID/INNER/CORE,
  3 blacksmiths with recipes) seeded on dev (`SEED_LAIRS_OK`, rerun no-op);
  lair detail gated by scouting everywhere (detail/hit/markers); hero command
  bonus on boss damage; difficulty damage reduction; recipe unlocks to ALL
  contributors exactly once; 7-day respawn sweep; locked-recipe craft gate.
  Map markers (explored-only feed) + HP-arc rendering + BossPanel with
  send-the-host + rewards. bosses.test.ts (5) green. LIVE verified: scout
  discovered Ember Smith → marker listed → detail (BLACKSMITH/runeblade) →
  hit 7 dmg, HP persisted. (Panel click-flow not browser-driven: no drag tool
  to pan 30 tiles; marker draw unit-tested + rendered live via app renderer.)
- [x] Caravans backend + markers + pages (see below).
- [x] Phase F castles: `TradeCastle` table (migration `20261017000000_phase_23_trade_castles`,
  both DBs, checksums match); 5 deterministic castles seeded on dev
  (Emberhold (64,23), Saltwind (104,64), Stonebridge (64,104), Thornfield (23,64),
  Crownmarket (64,64)); `CASTLE_PROTECTED` enforced at march launch, resolution,
  oracle, and footprint sweep (footprintTiles takes castle exclusions);
  castles.test.ts (4) green. Full suite 215/215 (40 files).
- [x] Phase F trading: caravan settlement on the Trade model (PROPOSED→ACCEPTED→
  IN_TRANSIT→DELIVERED→SETTLED + CANCELLED/EXPIRED/FAILED); escrow at
  propose/accept; forced castle destination; dual confirmations + inline
  settle with sweep backstop; exactly-once settlement; laden returns;
  unified exactly-once refunds (escrow vs cargo, never both); gold-only +
  gift sides supported. trading.test.ts (5) + market rewrite green. LIVE:
  TradeProbe→FreshLord 50g via Emberhold, both confirmed, SETTLED, balances
  exact (350/280). Probe removed after.
- [x] Final integrity: world 128×128/16384, FreshLord intact, 5 castles,
  15 landmarks, 6 bosses ACTIVE, 1 hero, 13 ledger rows. Orphan probe seats
  repaired (2 unowned-capital flags cleared, 2 orphan CAPITAL markers removed;
  FreshLord untouched).
- [ ] Phase E: world bosses, Blacksmith Bosses, recipes, crafting jobs, unified caravans,
  escorts, interception (33.3% capture + documented remainder).
- [ ] Phase F: exactly five protected trade castles; caravan two-party trading
  (escrow, atomic settlement, cancellation/refunds).
- [ ] Phase G: integration, balance, full verification.

## Exact next task (Phase C — map reconstruction on the fresh world)
- DONE (verified): registered `fresh@example.com`/`FreshLord`, capital at (64,20).
  Fresh-load canvas paints real terrain from server data: ~12.7k green / 5.1k
  blue / 261 gold-banner pixels at regional zoom; void share 0.18 → 0.09 after
  2x zoom-in. Zero console errors. Temporary `__mapDbg` probe removed; web
  43/43, tsc + eslint clean.
- Incident note: mid-verification the canvas read fully dark while data flowed
  (42 tile reqs, all 200) and no errors; vite dev server was found dead (502)
  right after. After restarting vite + reload, the same world paints correctly.
  Server data, paint pipeline, and drawMap were each proven correct in-browser
  during the incident, so the dead renderer process is the attributed cause.
  Watch item: if a dark canvas ever recurs with healthy servers, suspect stale
  cached layers (generation is still always 0) and investigate before assuming.
- NEXT: Phase D nations (replace archetypes; server-validated bonuses; Heroes
  UI comes in Phase E).
