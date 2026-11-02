# Phase 28 — Zoom-Stable Units, Selection, Recall, Own-Region Guard, Green-Dot Removal, Authoritative Combat

Date: 2026-10-27. Status: **complete and verified; stopping here as requested. No Phase 29 was started.**

Scope: Version B is the only active map. No map selector was added and Version A
was not restored. Region geometry, region ids, adjacency, spawns, capitals,
kingdoms, accounts, ownership, buildings, armies, scouts and resources were not
reset, deleted or wiped. No database reset and no destructive migration was
performed. Phase 26 opaque fog, per-player discovery, server-side visibility
enforcement and development-only infinite resources remain in force.

The only live gameplay mutation made for this phase was the requested scout
recall on the existing test account (a legitimate action): the scout moved from
`region-6139` back to its HQ `region-5781`, with one
`scout.region.recalled` event and no discovery grant.

## 1. Zoom root cause and the screen-space sizing rule

Live and headless measurement showed that the Phase 27 scout was **not** already
broken: `ScoutLayer` and `MovingArmyLayer` already multiplied by the live
`unitsPerPx` (`px * 1.35` / `px * 1.14`), so the scout was constant in CSS
pixels at fit, mid and max zoom. The real Phase 28 zoom defect was elsewhere:

- the old standing-army marker was a world-scaled static SVG circle plus
  strength text, so it grew/shrunk with zoom and sat directly on the region
  anchor (the dot over the crown);
- unit click targets had no screen-space rule at all;
- the new standing formations and combat vignette had to use the same rule as
  the scout to remain readable.

The fix is one explicit rule in `apps/web/src/pages/map/unitArt.ts`:

```ts
export function screenSpaceScale(unitsPerPx: number, figurePx: number): number {
  const upp = Number.isFinite(unitsPerPx) && unitsPerPx > 0 ? unitsPerPx : 1;
  const px = Number.isFinite(figurePx) && figurePx > 0 ? figurePx : 1;
  return upp * px;
}
```

It is now used by the scout, moving armies, standing armies, the battle
vignette, the standing-army screen offset and the map hit radius:

- `SCOUT_FIGURE_PX = 1.35`, `ARMY_FIGURE_PX = 1.14`; the existing five army
  tiers and their `soldierScale` multipliers are unchanged, so relative tier
  size is preserved.
- Standing armies are offset `16` CSS px right and `12` CSS px down from the
  region anchor (converted through the live scale), keeping the crown readable.
- The page's unit hit radius is `unitsPerPx * 26`, a constant 26 CSS px at
  every zoom, matching the figure click target rather than a world radius.
- Non-finite or non-positive scales fall back to `1`, so a resize frame cannot
  make a unit disappear or become world-sized.

Live/headless measurements (1280x800 viewport):

| Unit | Fit zoom (`1.0567`) | Mid zoom (`8.08`) | Max zoom (`40`) |
|---|---|---|---|
| Scout (unselected bbox) | 29.29 x 38.50 px | 29.29 x 38.50 px | 29.29 x 38.50 px |
| Army formation | 24.42 x 33.86 px | 24.42 x 33.86 px | 24.42 x 33.86 px |
| Selected scout ring bbox | 32.40 px wide | 32.40 px wide | 32.40 px wide |

The selected scout's horizontal bound is 32.40 px because the dashed selection
ring is sized in the same screen-space units; the figure itself stays 29.29 px
wide. Live fit/max checks matched the army value exactly and the selected-scout
width exactly. The earlier apparent live-vs-headless difference is pose and
viewport related; within one session, zoom constancy is exact.

Alignment: at fit zoom the scout marker origin measured
`335.87` screen x against the region anchor centre `336.18` (sub-pixel), and
the marker stayed anchored at max zoom. Standing armies intentionally sit
16/12 CSS px off the anchor so the crown and the formation do not overlap.
Articulation, facing, walking/idle poses and multi-segment route turns are
unchanged and remain covered by the Phase 27 unit tests.

## 2. Selection behavior

`MapPageB` now hit-tests the ruler's own units **first**, in world space, on the
same pointer-up path that handles region selection:

- Scout: idle or moving, if its marker is visible. A moving scout is hit at
  the interpolated server-route position.
- Standing army: hit at the screen-space marker position (anchor plus the
  16/12 CSS-px offset).
- Marching army: hit at the interpolated marker position along its server
  route.
- Only `mine` / outgoing units are candidates. Layer toggles (`scouts`,
  `armies`) gate the candidates exactly as they gate drawing.
- A unit hit clears the region selection, selects the unit, and **returns
  before any region action**. A drag past the existing threshold never
  selects a unit or a region.
- Clicking empty map or a region clears the unit selection; the Void remains
  inert.

Discoverable paths for units that are hard to click:

- Region info panel → **Your units here** → **Inspect scout**,
  **Inspect army · N**, or **Inspect march · N**.
- This is the path used at the Scout HQ, where the map intentionally draws the
  HQ building instead of a duplicate field scout marker.
- It also exposes a host stacked on other markers.

Selection is local UI state reconciled against authoritative server rows on
every render. It survives zoom, pan, minimap navigation, viewport resize and
live polling (the 8.5 s browser check spanned multiple 3 s scout polls); query
refreshes never clear the selection. A selection whose row disappears (march
resolved, host moved, map refreshed) shows a stale message instead of mutating
anything. A page refresh clears selection, as expected.

The unit panel (`apps/web/src/pages/map/UnitPanel.tsx`) shows only
server-backed facts:

- Scout: server status, HQ region, current region or mission, route and
  arrival/survey timestamps, and the real recall/cancel command.
- Standing army: stable army id, name (`<commander>'s host` or `Your host`),
  position, destination (`none (standing)`), status, troop count, tier,
  attack/defence, composition, capital, and **Return to Kingdom**.
- Marching army: stable attack id, from/to, status, troop count, tier,
  departure/arrival times, route, and **Recall army**.

## 3. Recall behavior and server flows

### Idle scout — new real command

`POST /api/world/scout/recall` is authenticated, CSRF-protected and
rate-limited (60 requests / 10 minutes). `recallRegionScoutToHq` re-reads the
HQ and scout inside one transaction:

- No Scout HQ → `409 NO_SCOUT_HQ`.
- Active mission → `409 SCOUT_BUSY`; the mission must be cancelled instead.
- No persisted scout → `409 NO_SCOUT`.
- Already at HQ → `200`, `recalled: false`, no event log.
- Field → HQ: conditional `updateMany` with `status: "IDLE"`, so a mission
  that starts concurrently wins and the caller receives `SCOUT_BUSY` instead
  of a false success.
- A successful move writes one `scout.region.recalled` event with the old and
  new regions. It grants no discovery and is instant, matching the existing
  mission-cancel behavior.
- Repeating the command after recall is an idempotent `recalled: false`.

UI states are real: the button is disabled with an explanation at HQ or with
no HQ, shows `Recalling…` while pending, reports `Recall ordered (server
confirmed).` on success, and renders the server error message verbatim on
failure. Selecting a different unit resets stale success/error state.

Live QA: one `POST /api/world/scout/recall` returned 200; the UI changed from
“Stationed at region-6139 / In the field and available for recall” to
“Stationed at region-5781 / Inside your Scout HQ”; `/api/world/scout` then
confirmed `IDLE` at HQ. Three extra clicks on the now-disabled button issued
no request.

### Active scout mission

**Recall scout** reuses the existing mission-cancel endpoint. It cancels the
mission and returns the scout to the mission origin; it never reveals the
target and never grants discovery.

### Standing army — Return to Kingdom

Uses the existing real server command `POST /api/attacks` with
`kind: "MOVE"` from the host's current region to the player's authoritative
capital region. The whole garrison relocates on arrival. The button is
disabled at the capital (same-region moves are invalid), with an explanation,
and when no capital region is visible. Server ownership/route validation is
unchanged; this is not a client-side teleport.

### Marching army — Recall army

Uses the existing `POST /api/attacks/:id/cancel`. It cancels the march and
refunds escrowed troops; the host does not advance. It is disabled for an
incoming march or an already-resolved row, with the reason shown. A successful
recall removes the row and the panel degrades to the stale-selection message.

No live army recall was performed because the live account had no active
march and moving the real standing army would be a state-changing gameplay
action. The commands, disabled states, stale handling and server behavior are
covered by the unit and server tests listed below.

## 4. Server rule: attacks on owned regions

`launchAttack` (`apps/server/src/modules/combat/service.ts`) rejects an
`ATTACK` whose target region is already owned by the attacker:

- Pre-check: `to.ownerPlayerId === player.id` → `409 OWN_TARGET`.
- Exact error message:
  `You already own that region; attacks can only target neutral or rival land.`
- The same ownership check is re-read **inside the write transaction**
  immediately before escrow/march creation. A region granted to the attacker
  between the pre-check and the transaction still produces `OWN_TARGET`; no
  attack row, escrow or march is written.
- Staging region ownership is also re-checked; `MOVE` requires the target to
  be owned; `ATTACK` requires it not to be owned.
- Valid attacks on neutral or rival land, capitals, new-player protection,
  prerequisites, authorization and existing race handling are unchanged.
- Army presence is not ownership: a rival army standing on neutral land does
  not make that region owned, and attacking it remains legal (integration test
  proves this with a real rival army fixture).

UI: `RegionInfoPanel` derives ownership from the server's region map and
stronghold view. On an owned region it hides the **Attack** button, shows
“You already own that region; attacks can only target neutral or rival land.”
(plus a “move troops between your own regions” hint when the garrison is
elsewhere), and launches `MOVE` rather than `ATTACK`. A garrison already in
the same region gets its own explanation and a disabled launch. Neutral/rival
attack controls are unchanged.

## 5. Green dot above a crown — cause and removal

The dot was the old static `ArmyLayer` in `MapPageB`:

- a `<circle r={6}>` filled with `var(--color-moss-400)` for the player's own
  army, drawn at the region anchor in world coordinates, plus an `18px`
  strength label;
- because the anchor is also where the capital crown is drawn, the green
  circle appeared immediately above/behind the crown and scaled with zoom.

It was an intentional (not debug-only) standing-army marker, but it was
redundant once standing armies became real screen-space formations, and it
read as a separate unexplained indicator. The layer was removed. Standing
armies are now drawn by `StationaryArmyLayer` in the RAF overlay, offset
16/12 CSS px from the anchor, so the crown stays clear. Crowns, ownership and
capital indicators were not touched.

Verified at fit, mid and max zoom, after minimap pan, after selection and after
reload:

- `green = 0`
- `[data-testid="army-marker-dot"] = 0` (legacy dot)
- crown data `1`, crown DOM `1`

## 6. Authoritative combat animation

Combat still resolves instantly on the server
(`MARCHING -> RESOLVING -> RESOLVED`). No persistent battle lifecycle, no
client-authored outcome and no changed combat math were added.

Server (`combat/service.ts`): the real `battle:resolved` event and the durable
`battle.resolved` log now carry additive, authoritative fields for region
worlds only:

- `attackerPlayerId`, `defenderPlayerId`
- `attackerTroops`, `defenderTroops` (pre-battle totals)
- `attackerSurvivors`, `defenderSurvivors` (post-battle totals, computed
  inside the resolving transaction)

Grid events keep their old three-field shape. `MOVE` events carry
`kind: "MOVE"` and are ignored by the combat layer.

Client (`MapPageB` + `MapBattleVignette`): only a real registered
`battle:resolved` handler can stage a vignette. It requires a boolean
`attackerWins`, a target region, an attack id and numeric troop counts. It
ignores fogged targets, deduplicates by `attackId`, caps the queue at three,
and removes each vignette on a hard 2800 ms timer. The visible sequence is
~2600 ms:

- **approach**: two three-soldier groups walk in from the wings, facing each
  other;
- **clash**: planted feet, alternating weapon swings and shield braces,
  restrained dust and brief sparks;
- **aftermath**: the losing side recoils/fades slightly, the outcome label
  appears;
- **fade/done**: clean removal, no sparks or outcome after the window, no
  duplicate and no indefinite animation.

`prefers-reduced-motion` renders a static clash pose with no dust, sparks or
movement; the same hard timer still removes it. The opaque fog layer is painted
**after** the battle layer in the motion overlay, so a battle on hidden land
cannot be seen.

Visual QA used the app's real registered socket handler with a synthetic
`battle:resolved` payload (labelled synthetic, because the dev Vite proxy does
not proxy `/socket.io` in the desktop tab). Results: 1 vignette, phase
`clash`, 3 attacker + 3 defender soldiers, dust and sparks present, removed at
the timer; reduced-motion produced a static clash with no dust/sparks; a
fogged target produced 0 vignettes. No live server battle was started.

## 7. Tests, types, lint and build

Commands run from the repository root unless noted.

| Check | Command | Result |
|---|---|---|
| Full server suite | `npm test` | **48 files, 262/262 tests passed** |
| Full web suite | `npm run test --workspace=@the-realm/web` | **12 files, 176/176 tests passed** |
| Phase 28 targeted server suites | `npx vitest run tests/region-fog-scouts.test.ts tests/region-marches.test.ts tests/combat.test.ts tests/spawns.test.ts` (in `apps/server`) | **4 files, 30/30 passed** |
| Web TypeScript | `npx tsc -p apps/web/tsconfig.json --noEmit` | **exit 0** |
| Server TypeScript | `npx tsc -p apps/server/tsconfig.json --noEmit` | **exit 0** |
| Focused ESLint on all 22 changed/new files | `npx eslint ...` | **exit 0** |
| Production build | `npm run build` | **exit 0** (Vite chunk-size advisory only, 585.21 kB main chunk) |

Targeted server file counts: `region-fog-scouts` 7, `region-marches` 9,
`combat` 7, `spawns` 7 = 30. These cover the Phase 28 additions plus existing
combat/spawn invariants.

Focused web coverage relevant to the phase:

- `unitArt.test.ts` (17): five tiers, screen-space scale at every zoom,
  approach/clash/aftermath/done timeline, real weapon swing and brace cycle.
- `mapUnits.test.tsx` (24): scout/army constant CSS size, screen-space standing
  garrisons replacing the old dot, battle vignette facing/swings/sparks/outcome,
  clean end, fog painted after units and battles.
- `regionWorld.test.ts` (43): stationary markers, fog filtering, constant
  offset, nearest selectable unit within the page radius, route heading.
- `unitPanel.test.tsx` (11): real scout/army ids, positions, status, troops,
  tier, composition, Return to Kingdom, Recall scout, Recall army, disabled
  reasons, server errors and stale selections.
- `regionPanel.test.tsx` (16): existing launch/authorization panel behavior
  (the owned-region branch itself was verified live).

Repo-wide `npm run lint` remains **exit 1 with 109 pre-existing errors in 18
unrelated files** (debug/QA scripts and legacy `pathing.ts` / `caravan`
files). **0** of those errors reference any Phase 28 file; focused lint on all
22 files exits 0.

## 8. Browser and screenshot evidence

Headless Chrome was driven through CDP at 1280x800 against the real app and
the existing test account. The desktop `browser.screenshot` tool still fails
with “Screenshot needs a visible tab”; headless CDP was used instead.
Screenshots are in `docs/qa/map-phase28/`:

| File | What it shows |
|---|---|
| `phase28-zoom-min-fit.png` | Fit zoom, scout/army/crown visible |
| `phase28-zoom-default-fit-scout-selected.png` | Scout selected at fit by a real pointer sequence, unit panel and ring |
| `phase28-zoom-mid.png` | Mid zoom (`8.08`) after minimap navigation |
| `phase28-zoom-max-scout.png` | Max zoom (`40`) centred on the scout |
| `phase28-zoom-max-army.png` | Max zoom centred on the standing army |
| `phase28-zoom-max-capital.png` | Max zoom on the capital; crown present, no green dot |
| `phase28-army-selected-max.png` | Standing army selected by map click at max zoom; full details |
| `phase28-hq-inspect-scout-max.png` | HQ region panel → **Inspect scout** at max zoom; recall disabled at HQ |
| `phase28-region-inspect-army-max.png` | Region panel → **Inspect army · 5** at max zoom |
| `phase28-battle-clash-synthetic.png` | Synthetic authoritative clash: 6 soldiers, dust/sparks, outcome text |
| `phase28-battle-reduced-motion-synthetic.png` | Synthetic reduced-motion clash: static, no dust/sparks |
| `phase28-scout-recalled-hq.png` | After the real recall: scout at HQ, success text, disabled recall |
| `phase28-fog-fit.png` | Fit zoom; opaque fog and overlay ordering intact |
| `phase28-reload-fit.png` | After reload: 1 crown, 0 green dots, 0 battle vignettes |
| `phase28-army-selected-resized.png` | Selection survives resize to 900x650; formation size unchanged |

Browser checks performed:

- Real pointer selection of the scout and the standing army, plus region-panel
  inspection, without triggering the underlying region action.
- Selection survives mid-zoom, minimap pan, an 8.5 s poll and a resize to
  900x650; toggling `scouts` / `armies` hides the marker without clearing the
  selection; toggling `mine` does not change fog counts.
- Zoom stability measured at fit/mid/max for both units; alignment to the
  region anchor measured; crown/green-dot counts after pan/selection/reload.
- Live idle-scout recall with a single network request and a disabled repeat.
- Battle vignette and reduced-motion variants; fogged target staged nothing.
- Reload returns to server state: scout at HQ, 1 crown, no legacy dot, no
  lingering battle vignette.

## 9. Live data and fog preservation

Final read-only live check after all verification (test account
`testruler01@example.com`, player
`fece018d-4551-4466-9156-46954037653c`):

- world kind: `region` (Version B);
- scout: `IDLE`, `region-5781` (its HQ), no mission;
- discovered regions: **12**; visible region rows: **6**;
- fogged regions: **7,470** of **7,482** base region paths;
- standing armies: **1** — id `02ffd9e3-a430-4737-a5e3-1bf3593f4fbf`, owner
  the test player, region `region-6198`, strength **5**;
- active marches: **0**;
- army status: `OK`, total units **5**;
- capitals/crowns: **1** (data and DOM);
- legacy green dot: **0**;
- battle vignettes after reload: **0**.

The only live change was the legitimate, requested scout recall
(`region-6139` → HQ `region-5781`). No account, kingdom, region, ownership,
building, army, resource or discovery row was deleted or reset. Fog still
comes from the server's player-specific discovered set, and the renderer keeps
the opaque fog layer topmost.

## 10. Limitations

- No live active march existed, so the marching-army selection and Recall army
  path were not exercised against the live database; they are covered by
  component tests, the MOVE/cancel server tests and the synthetic visual
  fixtures. Performing one would have been a state-changing live action beyond
  the requested scout recall.
- No live battle was fought because combat resolves instantly and would mutate
  real ownership/garrisons. Combat visuals were driven through the app's real
  registered socket handler with an explicitly synthetic event; the event
  fields and ownership rules are covered by server tests.
- The dev Vite proxy covers `/api` but not `/socket.io`, so the desktop tab's
  socket stays disconnected. This is a dev-proxy limitation; the production
  build keeps the normal socket path.
- The desktop browser screenshot tool could not capture the invisible tab;
  headless Chrome CDP produced the screenshots instead.
- The owned-region UI branch was verified live and by focused lint/type checks,
  but no new dedicated React test was added for that exact branch; the server
  authorization rule has a dedicated integration test.
- Verification is DOM/SVG/API/computed-style based; no pixel-diff comparison
  was used.
- Repo-wide lint still has 109 pre-existing errors in unrelated files; the
  Phase 28 files are clean.

## 11. Files changed

Changed existing files (19):

- `apps/server/src/modules/combat/service.ts`
- `apps/server/src/modules/world/routes.ts`
- `apps/server/src/modules/world/scouts.ts`
- `apps/server/src/modules/world/service.ts`
- `apps/server/tests/region-fog-scouts.test.ts`
- `apps/server/tests/region-marches.test.ts`
- `apps/web/src/features/realtime/socket.ts`
- `apps/web/src/pages/MapPageB.tsx`
- `apps/web/src/pages/map/MapUnitLayers.tsx`
- `apps/web/src/pages/map/MapUnitMotionOverlay.tsx`
- `apps/web/src/pages/map/mapUnits.test.tsx`
- `apps/web/src/pages/map/RegionInfoPanel.tsx`
- `apps/web/src/pages/map/regionWorld.test.ts`
- `apps/web/src/pages/map/regionWorld.ts`
- `apps/web/src/pages/map/regionWorldApi.ts`
- `apps/web/src/pages/map/unitArt.test.ts`
- `apps/web/src/pages/map/unitArt.ts`
- `apps/web/src/pages/map/useRegionWorld.ts`
- `packages/shared/src/regionworld.ts`

New files (3):

- `apps/web/src/pages/map/UnitPanel.tsx`
- `apps/web/src/pages/map/MapBattleVignette.tsx`
- `apps/web/src/pages/map/unitPanel.test.tsx`

This report (1):

- `docs/PROGRESS_PHASE28_UNITS_SELECTION_RECALL.md`

The 15 screenshots under `docs/qa/map-phase28/` are QA evidence, not runtime
assets.

## 12. Checkpoints and hashes

Pre-edit checkpoint (created before any Phase 28 edit, untouched since):

`E:\down\chrom\check points\checkpoint-phase28-units-selection-recall-20261027-062348`

- 25 original source/test payload files + `RESTORE.md`, `SHA256SUMS.txt`,
  `WORKSPACE.txt` (28 files total). Its `SHA256SUMS.txt` has 26 entries
  because it also covers `WORKSPACE.txt`.
- `RESTORE.md` and `WORKSPACE.txt` contain the actual workspace path
  `E:\down\chrom\كنترول شفت ان`.
- All 26 manifest entries were verified at creation and re-verified after
  completion: **26/26 matched, 0 mismatches**.

Completion checkpoint (separate directory, created after this report):

`E:\down\chrom\check points\checkpoint-phase28-units-selection-recall-complete-20261027-074000`

- 23 payload files: the 22 changed/new source/test files above plus this
  report.
- `RESTORE.md`, `SHA256SUMS.txt`, `WORKSPACE.txt`.
- All 23 hashes verified: **23/23 matched, 0 mismatches**.

No checkpoint was overwritten or deleted. No migration was added or applied.
