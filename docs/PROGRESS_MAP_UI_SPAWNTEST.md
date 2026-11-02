# Progress Report — Map UI + Ten-Spawn Test (2026-10-17)

Commissioned work package: **compact region panel, independent map-layer
toggles, Version B as the only main map, dev-DB reset, nine test accounts
through the real registration flow.** All tasks complete; no roadmap phase
started.

---

## 1. Checkpoint (rollback point)

- Path: `E:\down\chrom\checkpoint-map-ui-spawn-test-20261017`
- Contents: 8 pre-edit file copies + `SHA256SUMS.txt` + `RESTORE.md`
- Integrity re-verified at end of task: **8/8 files hash-identical, 0 mismatches**
- `RESTORE.md` lists the new files this task created (delete-on-restore) and the
  exact restore procedure. Not a git repo — this checkpoint is the only
  rollback path.
- Phase 13A/13B/13C checkpoints (`checkpoint-map-phase13-*`): untouched.

## 2. Files changed (this task)

| File | Change |
|---|---|
| `apps/web/src/pages/map/RegionInfoPanel.tsx` | Rewritten compact: accordion sections, collapse pill, `w-72` content-sized card, internal scroll |
| `apps/web/src/pages/map/MapLayerPanel.tsx` | **New** — interactive collapsible layer panel + legend (replaces static legend) |
| `apps/web/src/pages/map/regionWorld.ts` | `LayerKey`/`LayerFlags`/`withLayerFlag`/`DEFAULT_LAYERS`, `MINE_TINT`, `rulerSwatches`, layer metadata (`LAYER_DEFS`) |
| `apps/web/src/pages/MapPageB.tsx` | Layer gating of the four overlay layers, panel host `items-start`, legend swap, `__mapB.layers` probe hook |
| `apps/web/src/App.tsx` | `/map` always renders `MapPageB` (version selector removed; comment reworded) |
| `apps/web/src/pages/MapPage.tsx` | **Deleted** (old map — import audit showed only App.tsx used it) |
| `apps/web/src/pages/map/mapLayers.test.tsx` | **New** — 6 layer tests |
| `apps/web/src/pages/map/oldMapRemoved.test.ts` | **New** — 5 source-scan tests |
| `apps/web/src/pages/map/regionPanel.test.tsx` | Extended — 16 compact-panel tests |
| `apps/web/src/pages/map/regionWorld.test.ts` | Extended — 22 tests (layer helpers, MINE_TINT, swatches) |
| `apps/server/src/scripts/create-test-accounts.ts` | **New** — guarded harness that created the nine accounts via production `register()`+`createPlayer()` |
| `apps/server/src/scripts/tenth-claim-proof.ts` | **New** — scratch-copy-only rehearsal of the tenth claim / eleventh refusal |
| `apps/web/src/index.css` | Unchanged (checkpointed for safety) |

## 3. Compact region panel (Task 1)

- Footprint: `w-72` (288 px) content-sized card, host `items-start` — was
  384 px wide and full-height. Measured live: **288 × 337 px** for a selected
  capital.
- Three accordion sections — **Region info** (open by default), **Buildings**
  and **March** (collapsed; closed sections are unmounted, not just hidden).
- Header summaries while collapsed: `Buildings — 0/6 slots`,
  `March — region-5781 · 10`.
- Full collapse to a small pill (`panel-expand`, shows the region key);
  expand returns to the previous section state.
- Internal scrolling; no horizontal overflow at 416 px viewport (panel right
  edge 360 px).
- All server behavior preserved: slot counts, build/march costs, ownership
  checks, and the server-confirmation step (`March ordered (server confirmed)`)
  are unchanged — only the container is compact.

## 4. Independent map-layer toggles (Task 2)

Six independent flags, all default ON, each gating exactly its own drawing:

| Toggle | What it gates | Verified effect (live DOM) |
|---|---|---|
| Spawns | `spawn-layer` group | element unmounts/remounts |
| My regions | my 6 fills (fixed `MINE_TINT #7fb069` blend) | ownership paths 54 → 48 → 54 |
| Others' regions | rivals' 48 fills (stable heraldic tints, distinguishable per ruler) | 54 → 6 → 54 |
| Capitals | 9 capital marker circles | circles 9 → 0 → 9, fills untouched |
| Armies/garrisons | `army-layer` markers | element unmounts/remounts |
| March routes | `march-layer` route + endpoints | element unmounts/remounts |

- Data is **server-authoritative only** (regionmap/spawns/stronghold/march
  endpoints); nothing synthesized. Through 12 consecutive flips the data
  counters (`owned=54, spawns=10, marches=1, armies=1`) never changed —
  presentation-only confirmed.
- Legend: `MapLayerPanel` lists every layer with a swatch + hint, plus a
  rulers section (mine first) showing each ruler's **actual render tint**.
  Collapsible; hiding layers never hides legend color explanations.
- Selection/gameplay with layers hidden: verified live — with spawns+mine
  hidden, clicking owned region-6427 still opened the panel with `Yours`.

## 5. Version B is the only main map (Task 3)

- `/map` always renders `MapPageB` for every account; `MapPage.tsx` deleted;
  `MAP_DEFAULT`, the `?map=` selector, and all old-map links removed.
- Grid banner text retained; its `/map?map=a` link removed.
- Legacy grid-world **server systems retained** (tiles, grid routes, pathing,
  conquest-by-coordinate services) — not deleted; region rulers are refused
  there with 409 (covered by `spawns.test.ts`).
- Live check: `/map?map=a` renders Version B (7,482 regions, region world,
  layers panel present; zero old-map markers).
- Enforced by `oldMapRemoved.test.ts` source scans.

## 6. Dev DB: identity, backup, reset (Task 4)

- Database: PostgreSQL 17.11, `the_realm` on localhost:5432 (dev server
  default). Verified `current_database()` + localhost in every harness run.
- Backup before deletion: `pg_dump -Fc` →
  `E:\down\chrom\backups\the_realm-20261017-pre-spawn-test.dump`
  (1,422,469 bytes; restore-tested into a scratch DB — all 45 counters
  matched). A second dump of the post-9 state exists as
  `the_realm-20261017-post-9-accounts.dump`.
- Reset scope (one transaction + one cleanup): deleted 5 users, 3 CAPITAL
  landmarks, 3 stale capital flags, 1 orphan territory building, 0 alliances.
- **Preserved**: 2 worlds, 9,982 tiles (7,482 region + 2,500 grid), 19,980
  tile edges, 10 spawn definitions, 60 spawn tiles, 7 neutral landmarks, 5
  trade castles, 32 data migrations, 8 world events — geometry byte-identical
  to the approved layout.

## 7. Nine test accounts (created through the real flow)

All created by production `register()` + `createPlayer()` (random spawn pick,
CAS reservation) — no direct DB inserts of players. Credentials (emails +
random passwords) are in `E:\down\chrom\test-accounts-spawn-20261017.json`
(local-only, outside the repo, never printed here). Email pattern
`testrulerNN@example.com`, display names `TestRulerNN`.

| Spawn | Ruler | Player ID | Castle | Six approved starting regions (frozen order) |
|---|---|---|---|---|
| 1 | *(FREE — reserved for your manual 10th registration)* | — | region-6085 | region-5731 region-6085 region-6421 region-6641 region-6946 region-7427 |
| 2 | TestRuler04 | 5f7b2b9b-9176-40ac-bf03-7dd0c39f21ef | region-4258 | region-4208 region-4258 region-4549 region-4666 region-5490 region-7057 |
| 3 | TestRuler06 | b31c3eb7-2895-4733-a398-d6fe1b7156b3 | region-282 | region-219 region-282 region-976 region-2605 region-2933 region-3398 |
| 4 | TestRuler08 | 4756a0c6-a626-4931-8b3a-b7cd1582f994 | region-4980 | region-4182 region-4264 region-4306 region-4794 region-4980 region-6228 |
| 5 | TestRuler09 | 3779e447-dd08-41c2-999f-0fbada2a85df | region-5158 | region-4963 region-5158 region-5345 region-6404 region-6923 region-7014 |
| 6 | TestRuler02 | 640be0e2-a89a-4a4c-806b-7f1ce87beadc | region-4662 | region-4003 region-4212 region-4662 region-5872 region-5914 region-7099 |
| 7 | TestRuler07 | dd243671-c5b6-4a3d-ba67-d93169ba2388 | region-6842 | region-5480 region-5499 region-5536 region-5747 region-6586 region-6842 |
| 8 | TestRuler03 | 3675d30d-29bd-4f04-90b9-ad1cc314f36c | region-6416 | region-4040 region-4200 region-4957 region-5838 region-6416 region-7160 |
| 9 | TestRuler05 | a502234d-08e9-4533-94ec-b685f456a5de | region-6683 | region-4087 region-6109 region-6253 region-6376 region-6683 region-6911 |
| 10 | TestRuler01 | fece018d-4551-4466-9156-46954037653c | region-5781 | region-5474 region-5592 region-5781 region-6198 region-6427 region-7465 |

Spawn assignment was the service's random pick (registration order ≠ spawn
order, visible above). Every account: world `main-b` (kind `region`),
`spawnIndex = layout n`, castle owned + `isCapital`, exactly its six approved
regions, nothing outside its spawn.

## 8. Ten-spawn acceptance proof

Independent SQL on the live DB: users 9, players 9 (all in `main-b`), spawns
reserved 9 by 9 distinct players, **free = 1 (spawn-1)**, owned tiles 54 = 9×6,
owned capital tiles 9, CAPITAL landmarks 9, tiles outside own spawn **0**.

Tenth-claim rehearsal (`tenth-claim-proof.ts`) ran against a scratch copy
(`the_realm_tenth_proof`, dropped afterwards) of the live post-9 state:

- Tenth registration (real flow) claimed **spawn-1**, castle region-6085,
  exactly its six approved regions.
- Eleventh registration: **`SPAWNS_FULL`**, user row kept, **no player, no
  tiles, no landmarks** — zero partial state.
- Final scratch state: 10/10 spawns reserved, 60 owned tiles, 10 capitals.

Live DB re-verified unchanged after the rehearsal (9 reserved, spawn-1 free).
Your manual 10th registration on `/register` will claim spawn-1 normally —
no reroll, no reset needed. **Do not create an 11th account on this dev DB.**

## 9. Verification results

- Web unit tests: **49/49 passed** (regionWorld 22, regionPanel 16, mapLayers
  6, oldMapRemoved 5)
- Server test suite: **245/245 passed** (45 files) — includes the spawn
  contract (six regions, 10-fill, eleventh refusal, concurrency, atomicity)
- Typecheck: shared ✓, server ✓, web (inside build) ✓
- Web production build: ✓ (`vite build`, only `MapPageB-*.js` chunk — old-map
  chunk gone; pre-existing >500 kB chunk warning unchanged)
- ESLint: **0 errors in every touched/new file**; repo-wide `eslint .` shows
  109 errors, all pre-existing in untouched files (legacy `qa/*.mjs`, root
  scratch `fix.*`, docs QA tools, and the known apps baseline: pathing,
  caravan config, reset-world-to-50, seed-castles, trading test)
- API verification (real HTTP, CSRF + session): login ✓, `/api/players/me`
  world/spawn assigned ✓, `/api/world` main-b region 7,482 ✓,
  `/api/world/spawns` 10/9/1 free with 9 distinct players ✓,
  `/api/world/regionmap` 9 players, 54 owned, 6 regions + 1 capital each ✓
- Browser (dev :5173, logged in as TestRuler01): map loads with all data;
  compact panel 288×337, defaults + summaries + collapse pill verified; all
  six toggles independent with live data (12 flips, data unchanged);
  selection works with layers hidden; recruited 10 militia and launched a
  server-confirmed MOVE march (real march route + garrison marker rendered);
  `/map?map=a` renders Version B; registration form renders (not submitted);
  416 px probe: legend 224 px, panel right edge 360 px, **no horizontal
  overflow**; **0 console errors**.

## 10. Limitations / notes

- The user's personal 10th account was **not** created (per instructions);
  spawn-1 awaits the manual registration.
- Browser screenshot capture was unavailable (desktop window not visible to
  the automation); all browser checks are DOM-measured instead.
- TestRuler01 now has 10 militia under a mercenary contract and one active
  MOVE march (region-5781 → region-5474, arrives ~2 h after launch) — real
  gameplay state created during verification, harmless on a test account.
- No schema migrations were needed. No geometry, spawn definitions, or
  gameplay balancing changed.
- `create-test-accounts.ts` and `tenth-claim-proof.ts` are kept, both hard-
  guarded (localhost + exact database name + fresh-state assertions); they
  abort rather than touch anything unexpected.
