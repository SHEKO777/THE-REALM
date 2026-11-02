# PROGRESS — Map "Complete Map Redesign" (Phase 8) — COMPLETE

Status: DONE and ACTIVATED (2026-10-16). Version B (reference-traced coast) is
the default map; Version A (verified Phase 7 map) remains one query-param away.

## Checkpoint / rollback

- Checkpoint: `E:\down\chrom\checkpoint-map-phase7-20261016` (file backup; no
  Git repo exists in this project). `RESTORE.md` inside documents everything.
- Identity hash (SHA256 of `apps/web/src/pages/MapPage.tsx`, Version A source):
  `F44A0D380A9CAFE7F76192CB8BF352CE6EEF545F2BB2F2A3F10988E214EC4A50`
- Verified AFTER activation: checkpoint copy AND live copy both hash to the
  value above (Version A source byte-identical, untouched by Phase 8).
- Instant rollback: `/map?map=a` (no redeploy). Permanent: set
  `MAP_DEFAULT = "a"` in `apps/web/src/App.tsx` (one line).

## What was built

- `apps/web/src/pages/map/worldB.ts` — Version B pipeline: auto-traced rings
  (classifier → morphology → flood fill → edge chaining → DP simplify),
  4,000 Voronoi regions clipped exactly to land, deterministic, memoized.
- `apps/web/src/pages/map/worldBTraced.ts` — generated traced coastline data
  (main ring 1266 pts, 5 holes = Void + 4 lakes, 11 islands).
- `apps/web/src/pages/MapPageB.tsx` — Version B page: live-fit viewBox, per-axis
  rectangular clamp, zoom fit..40, drag-threshold selection, Void inert,
  sea clears, rect minimap with real silhouette + CTM-exact navigation.
- `apps/web/src/App.tsx` — `?map=a|b` switch (lazy-loads B; A untouched).

## Validation (programmatic, deterministic — identical across runs)

- count 4000, unique 4000, signature `3543538630`, empty regions 0.
- Coverage: 20,000 land samples covered exactly once (0 misses, 0 doubles).
- Sea 4,000 samples / Void 275 samples: 0 wrongly covered.
- Area conservation: sum(region areas) vs landArea delta 0.0000%.
- Triangulation error 6e-16; areas min 117 / p50 985 / max 2544 (none <50 or >8000).
- Void hole vs rim disc ratio 1.004 (traced hole matches measured portal).
- Decorations on-land: snow 14/14, branches 85/85, pinks/ridge/dots OK,
  cracks all inside Void. Capitals: 0 off-land.

## Browser tests (real Chromium, live dev app)

- Fit-on-load, Reset, zoom floor = fit, zoom cap 40 (both hold under repeats).
- Four-edge reach at zoom 40: view edges land exactly on world 0/3878/0/2370;
  recovery drag exact; viewBox finite at every step.
- Drag pans by exact units-per-pixel; drag never selects; sub-threshold click
  selects the pressed region exactly; Void click inert (selection preserved);
  sea click clears.
- Minimap click + drag navigate with sub-pixel accuracy (±0.6 world units).
- Resize pipeline: 500x900 recomputes fit (viewW = 4098 exact, aspect-matched);
  0x0 falls back to finite guard view; restore is byte-exact. (Window-level
  page-zoom blocked in the QA browser; resize exercised via the real resize
  listener with a stubbed rect source.)
- Console: 0 errors / 0 warnings.
- Screenshots/artifacts: `docs/qa/map-phase8/` (fit full world, selection zoom,
  Void detail, live UI with controls+minimap).

## Compatibility

- Server regions are an independent 256x256 grid; client `region-N` ids are
  presentation-only → no data migration, no DB/backend/gameplay changes, no
  new dependencies. Accounts/auth/sessions/APIs untouched.

## Known limitations (documented, minor)

- Land specks <150px in the reference were not partitioned (no regions inside;
  they render as land without cells). `rocks` export is empty.
- 16 capitals have a declared family that differs from the reference pixel
  family at their position (data-only; capitals are not rendered on the map).
- Managed-QA browser blocked window screenshots for part of the session; the
  visual artifacts were produced by rasterizing the live rendered SVG DOM
  (canvas) and via one live-window screenshot.
