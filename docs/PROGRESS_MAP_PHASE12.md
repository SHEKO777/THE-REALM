# The Realm — Version B map, Phase 12: extend the playable world to a ~equidistant boundary (radial spread 61.7% → 7.87%)

Date: 2026-10-16 · Scope: Version B world data + render layer only · Status: **complete**

## 1. Objective and result

The legacy world was far from circular for a player: measuring the **actual
playable land boundary** in 32 evenly spaced bearings from the real Void centre
(world 1928, 1146) gave radii from **632.6 wu** (157.5°) up to **1650.4 wu**
(101.25°) — a **61.67% spread**. Phase 12 **adds new land** in the short radial
directions (nothing existing was shrunk, cropped, stretched or regenerated) so
the boundary sits at ~1650 wu on every bearing.

**Measured after — same 32 bearings, same method, same measurement predicate:**

- min **1566.0 wu** (112.5°), max **1699.7 wu** (146.25°) → **spread 7.87%**
- mean radius **1227.4 → 1660.0 wu** (reference 1650.4)

The 5–10% band named in the stop condition was reached **without forced
geometry** — the stop was not triggered. Radii are measured, not asserted: all
numbers below come from the live geometry (`test-results.json` records the raw
arrays).

## 2. The 32-ray table (before → after)

| Bearing | Before | After | Δ | | Bearing | Before | After | Δ |
|---:|---:|---:|---:|---|---:|---:|---:|---:|
| 0° | 1114.0 | 1672.1 | +558.1 | | 180° | 1104.0 | 1677.2 | +573.2 |
| 11.25° | 1135.8 | 1683.8 | +548.0 | | 191.25° | 1052.5 | 1675.0 | +622.5 |
| 22.5° | 1205.8 | 1683.3 | +477.5 | | 202.5° | 899.5 | 1684.5 | +785.0 |
| 33.75° | 1339.8 | 1674.6 | +334.8 | | 213.75° | 812.1 | 1683.5 | +871.4 |
| 45° | 1436.8 | 1685.8 | +249.0 | | 225° | 953.2 | 1679.5 | +726.3 |
| 56.25° | 877.3 | 1692.9 | +815.6 | | 236.25° | 1198.9 | 1686.1 | +487.2 |
| 67.5° | 1001.6 | 1663.7 | +662.1 | | 247.5° | 1358.1 | 1647.0 | +288.9 |
| 78.75° | 1574.2 | 1574.2 | — | | 258.75° | 1613.4 | 1613.4 | — |
| 90° | 1608.0 | 1608.0 | — | | 270° | 1398.0 | 1665.1 | +267.1 |
| 101.25° | 1650.4 | 1650.4 | — | | 281.25° | 1576.7 | 1576.7 | — |
| 112.5° | 1566.0 | 1566.0 | — | | 292.5° | 1619.3 | 1619.3 | — |
| 123.75° | 1317.6 | 1634.0 | +316.4 | | 303.75° | 1263.6 | 1603.7 | +340.1 |
| 135° | 1016.3 | 1692.5 | +676.2 | | 315° | 1232.4 | 1692.7 | +460.3 |
| 146.25° | 931.3 | 1699.7 | +768.4 | | 326.25° | 1339.8 | 1698.8 | +359.0 |
| 157.5° | 632.6 | 1695.9 | +1063.3 | | 337.5° | 1205.8 | 1685.3 | +479.5 |
| 168.75° | 1105.4 | 1682.3 | +576.9 | | 348.75° | 1135.8 | 1673.5 | +537.7 |

The 7 unchanged bearings (—) are the **"E flank kept as traced"** and the NW/W
legacy reaches — untouched by construction. One honest residual **outside the
32-ray sampling**: the pre-existing W island's far corner at (132, 1316) reaches
r ≈ **1804 wu at bearing 264.6°** (between the 258.75° and 270° samples; a legacy
island, deliberately untouched — reported, not hidden).

## 3. What was added (and what was not touched)

Four authored coast chains (`EXT_B` in `worldBTraced.ts`, written in the same
traced style: control points + wiggle + step in degrees + taper) are spliced into
the existing coastline **between existing mainRing vertices** (indices in
`ext.attachIdx`), each walked in reversed interior order so the loop closes
exactly at the attach vertices:

| Chain | Legacy coast arc (bearings) | Attach vertices | New area |
|---|---|---:|---:|
| north | ≈302° → 76° (through 0°) | 1200 → 304 | 1,729,744 w² |
| south | ≈122° → 250° | 455 → 892 | 1,684,413 w² |
| west lobe | ≈266° → 280° | 945 → 1048 | 96,527 w² |
| lagoon shore (notch) | ≈226° → 144° | 593 → 837 | (581,091 w² water) |

**Southern archipelago (requirement honored verbatim):** the lagoon is a
**notch of the south land polygon's boundary** (coast 455..593 + reversed shore
ring 593→837 + coast 837..892 + reversed chain interior; a single simple polygon,
`triangulate(southPoly, [])`). The southern islet + its rock chain remain
**separate islands surrounded by water**, with **100% of their existing geometry
and identity** (all 11 island rings are untouched; per-island boundary checks vs
both the coast ring and the lagoon ring: **0 intersections**).

New regions: **region-4000 … region-7481** (3,482 cells) built with the exact
same machinery as the legacy set — deterministic seeding `mulberry32(SEED ^
0x9e3779b9)`, min separation 21 wu, Voronoi cells via half-plane clipping,
clipped to the extension triangle cover, shared edges cancelled, rings stitched,
ear-clip triangulated. No rectangular strips, no disconnected tiles, no
regeneration: the extension is a single connected landmass attached at existing
coast vertices.

**Untouched:** `App.tsx` (byte-identical; `MAP_DEFAULT="b"`, `?map=a` rollback
intact), all 4,000 legacy regions, every traced ring in `worldBTraced.ts`
(`EXT_B` appended only), the Void, all lakes, all islands/decorations, the
server/DB/auth/gameplay (no backend changes at all).

## 4. Preservation proofs

- **Legacy byte-identity:** FNV-1a over the first 4,000 regions'
  `id + ':' + d + ':' + color` = **3543538630** — measured before the Phase 12
  edits, before the final lagoon fix, and after the final build: identical, and
  equal to the checkpoint baseline (`RESTORE.md`). All Phase 12 code executes
  after the legacy region build, and the legacy code path is unmodified.
- **Totals:** 7,482 regions, 7,482 unique ids, contiguous `region-0…region-7481`,
  **0 empty regions**, min separation 21 (same as legacy).
- **Extension geometry:** area 3,510,683 w²; triangulation error 3.18e-15;
  `triArea` equals `polyArea` exactly per group (north / south / lobe);
  bbox {241.87, −526.29, 3471.37, 2824.88} inside the new bounds
  (`WORLD_MIN_Y −580` / `WORLD_MAX_Y 2870`); `chainBoundsOk` true.
- **Attachment continuity:** the south notch area identity is exact
  (1,684,413 = 2,265,503 − 581,091); attach vertices reuse the legacy ring
  vertices exactly (no gaps/overlaps; no T-junctions after the fix below).
- **Coverage:** 400 deterministic random land samples (175 in new regions,
  225 in legacy) each lie in **exactly one** region — **0 gaps, 0 overlaps**.

## 5. An artifact was found during QA — and fixed

The first extension build subtracted the lagoon with a second *reversed triangle
set*; the two triangulations subdivide the shared coast arc [593..837]
differently, leaving **T-junction slivers** rendered as stray brush strokes over
the lagoon water (and dark seams across adjacent cells). Diagnosis evidence:
`p12-diag-z1.png` (the strokes), `p12-diag-z1-noregions.png` (same view with the
region layer removed: strokes gone → they were region outlines),
`p12-diag-lagoon-closeup.png`, `p12-diag-z2.png`.

Fix: rebuild the south land as **one simple polygon with the lagoon as a
boundary notch** (no overlapping triangulations, no cancellation). After:
water-row scans (rows y1950–2200 × x1600–2400, 1-wu steps) show **zero thin
region runs over water**; `triArea == polyArea` per group; clean renders
(`p12fix-z1.png`, `p12fix-z2.png`). The chain-shadowed cells with many vertices
(e.g. `region-5502`, 365 verts) were investigated separately and render as clean
cell borders (`p12fix-monster.png`) because their fine vertices follow the
visible authored chain/coast edges — cosmetic note only.

## 6. Interaction / camera / minimap verification (all executed live)

| Check | Result |
|---|---|
| Zoom in ×3 → 3.59; out ×6 → clamps at fit zoom 1.0567; reset → 1.0567 | exact |
| Pan clamps at zoom 2.39 (dragged to all four extremes) | north 231.3 / south 2058.7 / west 1032.2 / east 2845.8 — **exact** match to the new bounds math |
| Pan at fit zoom | margin band only (x 1543.3–2334.7, y 1035.0–1255.0) — correct: the fit view (3670) exceeds the world span (3450) |
| Minimap navigate to (1928, 2700) | pan (1928, 2058.7) — x exact, y clamped to the new south bound |
| Selection on new regions | north `region-5261`, south `region-5034`, lobe `region-6779` all select; gold highlight visible |
| Lagoon water press (1800, 2100) | clears selection (null) |
| Camera fit viewBox | `-395.65 -690 4669.3 3670` (covers the full extended world) |
| Console | 0 errors (React DevTools info only) |

## 7. Checkpoint and toolchain

- Checkpoint `E:\down\chrom\checkpoint-map-phase12-20261016` (pre-edit —
  `SHA256SUMS.txt` + `RESTORE.md`, append-only) contains App.tsx, MapPageB.tsx,
  worldB.ts, worldBTraced.ts. Post-change hash prefixes: App.tsx
  `9E0D86594184F14E` (identical — untouched), MapPageB.tsx
  `BCDA8EE0CC4E5104`, worldB.ts `B0CA241C08C0D385`, worldBTraced.ts
  `6BCBC3FA471490CE`.
- `tsc --noEmit` exit 0 · ESLint on the three changed files exit 0 ·
  `npm run build` exit 0 (only the pre-existing 592.47 kB chunk warning).

## 8. Evidence files (`docs/qa/map-phase12/`)

- `p12-after-fit.png`, `p12-before-fit.png`, `p12-diff-fit.png`
  (diff: 269,289/1,272,000 px = 21.17%, bbox [172,43,1054,958]; magenta marks
  exactly the new land — the legacy interior is untouched)
- `p12-after-north.png` (north band; the legacy gulf bay is preserved)
- `p12-after-south-lagoon.png`, `p12-before-south-lagoon.png`,
  `p12-diff-south.png` (38.73% of the frame changed)
- `p12-after-west-lobe.png`, `p12-after-nw-attach.png`, `p12-after-se-attach.png`
- `p12-minimap-after.png` (rounded silhouette with lagoon + islet + rocks + lakes)
- `p12-after-south-selected.png`, `p12-after-south-selected-closeup.png`
- `p12-prefix-fit.png`, `p12-diag-z1.png`, `p12-diag-z2.png`,
  `p12-diag-lagoon-closeup.png`, `p12-diag-z1-noregions.png` (artifact story)
- `p12fix-z1.png`, `p12fix-z2.png`, `p12fix-monster.png` (post-fix clean)
- `test-results.json`, `tools/phase12-inpage-scripts.mjs`

## 9. Limitations / residuals (honest list)

- The desktop window is hidden in this QA session: screenshots are blocked and
  rAF never fires, so images are in-page canvas rasterisations of the map SVG
  clone over a flat `#0f3d47` sea fill; the animated sea/vignette overlays are
  not part of the captures. Before frames are reconstructions (drop
  `region-4000+`, swap the coast path to the legacy rings).
- No FPS measurement (page hidden); resize round-trip not re-tested (no resize
  code changed). `generationMs` ≈ 1.9 s in the final dev session (memoized once
  per session).
- W island corner r ≈ 1804 wu @264.6° (pre-existing, untouched, between sampled
  bearings). Dense-vertex chain-shadow cells (cosmetic note, §5). At fit zoom
  the pan is margin-band-only by design (§6).
