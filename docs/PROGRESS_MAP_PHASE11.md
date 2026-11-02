# The Realm — Version B map, Phase 11: remove the circular bullseye over the bottom-centre island

Date: 2026-10-16 · Scope: Version B render layer only · Status: **complete**

## 1. The exact source of the circular graphic

The circular, bullseye-like graphic on the bottom-centre island was drawn by the
**decoration group of the main map SVG in `apps/web/src/pages/MapPageB.tsx`** —
the same element Phase 10 identified as covering the selection highlight:

| Element | Definition (pre-removal) |
|---|---|
| 4 × `<path>` discs | `d = ringPath(portalRing(ISLET_CX, ISLET_CY, r·SCALE, 120))`, `fill` = `ISLET_COLORS` = `["#3e3125","#7ba6b4","#25af48","#a39990"]` (brown / blue / green / khaki), `stroke #171717` w 1.5 |
| 1 × `<circle>` core dot | `cx/cy = (2024, 2184)`, `r = 4·SCALE = 8`, `fill #ccc2e5` (lavender) |

Keyed off `ISLET_IMG = { cx: 1012, cy: 1092, r: [54, 37, 24, 10] }` from
`map/worldB.ts` × `SCALE 2` → ring radii **108 / 74 / 48 / 20** world units
around world centre **(2024, 2184)**. It sat inside the
`<g pointerEvents="none">` decoration group, i.e. painted **after** the 4,000
region paths — which is why it visually replaced the island's subdivisions.

## 2. What was changed (smallest possible change)

Single file: **`apps/web/src/pages/MapPageB.tsx`**

- removed the 5-element islet JSX block (4 discs + core dot),
- removed the now-unused constants `ISLET_CX`, `ISLET_CY`, `ISLET_COLORS`,
  `ISLET_DOT` and the `ISLET_IMG` import,
- updated 3 comments so the code documents the removal.

Nothing else was touched: the island's traced geometry is in
`map/worldBTraced.ts` (untouched), the region generator/palette/decorations data
in `map/worldB.ts` (untouched — `ISLET_IMG` stays exported as data), rollback in
`App.tsx` (untouched).

## 3. New checkpoint (before the edits)

`E:\down\chrom\checkpoint-map-phase11-20261016` — the 4 Version B files +
`RESTORE.md` + the Phase 9/10 progress docs, SHA256-verified at creation.
Post-change check: only `MapPageB.tsx` differs (`189215389B378E39…` vs
`3F515D3104AD7E79…`); `worldB.ts`, `worldBTraced.ts`, `App.tsx` are still
byte-identical to the checkpoint. The Phase 7, 9 and 10 checkpoints were not
touched.

## 4. Verification (all actually executed; see `docs/qa/map-phase11/`)

**Regions — 4,000 preserved and byte-identical.**
Dom 4,000 / generator 4,000, unique, contiguous `region-0…3999`,
`d` mismatch 0, colour mismatch 0, **DOM FNV = generator FNV = 3081937002** and
`totalDChars 561738` — both exactly the Phase 10 values, so the geometry and
colours are the same bytes as before this change.

**Island preserved.** Traced island bbox `[1920, 1938, 2128, 2284]` (same as
Phase 10); source of truth `worldBTraced.ts` hash unchanged. 44 regions touch
the island; a 3-unit coverage grid over the island gives 4,125/4,126 samples
covered offline, and the single offline miss `(1991, 2006)` was verified
against the live DOM (`elementFromPoint` → `region-3438`, real click selects it)
— **0 real gaps**.

**The graphic is completely gone.** The decoration group now has exactly one
child (the lavender city dot `#c7bfe6`); a whole-document scan finds **0**
elements with any of the 5 bullseye fills (`#3e3125 #7ba6b4 #25af48 #a39990
#ccc2e5`).

**Screenshot evidence (identical framing before/after).** The before frames
reconstruct the removed graphic exactly, using the app's own `portalRing()` and
the checkpointed colours, injected as the deco group's last children (then
removed again):

| Frame | Pixels changed | Where |
|---|---|---|
| fit 1272×1000 | 3,376 / 1,272,000 | bbox [631,774,697,842] |
| closeup 1040×1040 @ 2 px/unit | 135,614 / 1,081,600 | bbox [312,294,746,726] — matches the analytic disc area (π·108² ≈ 146.6k px minus AA/overlap) |
| context 1350×900 | 76,698 / 1,215,000 | bbox [480,482,805,806] |

**Island selection — 12/12.** 12 spread interior points, real pointer events:
every click hit a `region-*` element, `__mapB.selected` equalled it, and **12
distinct regions** were selected (`region-2258, 3438, 1199, 41, 3324, 1546,
544, 2006, 2423, 3744, 1171, 1820`). The gold highlight is present, is the last
child of the map SVG, its `d` equals the selected region's `d`, and a closeup
no-selection-vs-selected diff shows **3,676 changed pixels** — clearly visible
(previously 0 visible px under the bullseye).

**Nearby interactions unchanged.** Mainland land (1994, 1788) → `region-2963`
selected; sea (60, 60) and (3800, 2300) → selection cleared; Void centre
(1928, 1146) → hit the `data-void` base, selection unchanged (inert).

**Phase 9 preserved.** 3 synced map-layer SVGs (children 4 / 4006 / 2), the 5
animations (`p9-drift-a` 90s, `p9-drift-b` 130s, `p9-spin` 150s + 80s,
`p9-breathe` 7s; paused while the page is hidden), `prefers-reduced-motion` rule
present, `p9-anim-paused` rule present, sea `#0f3d47` present, minimap present.

**Toolchain.** `tsc` exit 0 · ESLint on the changed file exit 0 · production
build exit 0 (only the pre-existing 592.47 kB chunk warning) · browser console
0 errors (3 warnings, all from the QA rasteriser's own canvas).

Environment note: the API server was found dead at the start of the live pass
and was restarted (`npm run dev:server`), health 200, before any test ran.

## 5. Evidence files (`docs/qa/map-phase11/`)

- `p11-after-fit.png`, `p11-before-fit-bullseye-reconstructed.png`
- `p11-after-islet-closeup.png`, `p11-before-islet-closeup-bullseye-reconstructed.png`
- `p11-diff-closeup-bullseye-removed.png` (magenta = exactly the removed graphic)
- `p11-after-context-south.png`, `p11-before-context-south.png`
- `p11-after-islet-closeup-selected.png`, `p11-diff-closeup-selection-visible.png`
- `ref-phase10-closeup-with-bullseye.png`, `ref-phase10-fit-with-bullseye.png`
- `test-results.json`, `tools/phase11-inpage-scripts.mjs`

## 6. Limitations

- The desktop window is hidden in this QA session: screenshots are blocked and
  rAF never fires, so images are in-page canvas rasterisations of the main map
  SVG clone over a flat `#0f3d47` sea fill; the separate animated sea/vignette
  overlays are not part of the captures.
- The before frames are exact reconstructions (app's own `portalRing` +
  checkpointed constants), not a render of the old build.
- No FPS measurement (page hidden); resize round-trip not re-tested (code path
  unchanged since Phase 10).
