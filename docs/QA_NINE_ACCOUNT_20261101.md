# Nine-account gameplay QA — clean reset, scouts, army, harness fix

Date: 2026-11-01 (final run 20:07 local)
Database: `the_realm_test` only. Production `the_realm` untouched.
Status: **PASS** — 9/9 logins, 9/9 gameplay suites, 0 gameplay failures, 0 harness errors, 0 × HTTP 429.

## 1. Isolation proof

Every destructive step re-proved identity immediately before executing it:

| Guard | Evidence |
| --- | --- |
| Guard 1 (script) | `guard 1 ok: 'the_realm_test' on ::1:5432 as 'realm' (PostgreSQL 17.11)` |
| Guard 2 (immediately before DELETE) | `guard 2 ok: still 'the_realm_test' on ::1:5432 — deleting` |
| Reset report identity block | `{"db":"the_realm_test","host":"::1","user":"realm","port":5432}` |
| Harness pre-flight | `database 'the_realm_test' on ::1` |
| Production cross-check (after all runs) | `the_realm`: 10 users, 9,982 tiles, **0** `realmqa%` accounts |

No statement in any script or harness targets `the_realm`. If the connected database is not
`the_realm_test`, both scripts abort before touching a row.

## 2. Clean reset

Two resets were performed against the same isolated database. The first removed the population left
by the previous incomplete run; the second (final) removed the single account the vitest suites leave
behind after they rebuild the world, so the QA population is the last thing written.

| Step | Result |
| --- | --- |
| Guard 1 / Guard 2 | passed (see §1) |
| Geometry guard before delete | 7,482 tiles, 19,980 edges, 10 spawns, 60 spawn tiles — unchanged |
| Deleted accounts | `me@example.com` (the only remaining account at that moment) |
| After delete | users 0, players 0, sessions 0, discoveries 0, spawns reserved 0, capitals 0, armies 0, units 0, heroes 0 |
| Orphan probe (17 checks) | `player_without_user` 0, `session_without_user` 0, `tile_owned_without_player` 0, `capital_without_owner` 0, `building_on_ownerless_tile` 0, `spawn_reserved_without_player` 0, `spawn_stale_reservedat` 0, `army_without_player` 0, `armyunit_without_army` 0, `attack_without_attacker` 0, `scout_without_player` 0, `mission_without_scout` 0, `discovery_without_player` 0, `resource_without_player` 0, `hero_without_player` 0, `alliance_without_leader` 0 |
| Follow-up SQL re-check | `users_other=0`, `orphan_players=0`, `orphan_armies=0`, `orphan_rsm=0` |

The world geometry is not re-created by hand: when the vitest suites had removed it, it was restored
with the project's own `seed-region-world.ts`, which reported the identical artifact hash
`8901670c163f37ad2ce6315af8a3740396ac68b6156a01e9904ac1d44c11e565` (7,482 regions, 19,980 edges,
10 spawns). Accounts are created only through `register()` + `createPlayer()`; no player, spawn,
tile, resource or hero row is inserted directly by the QA scripts.

## 3. Nine brand-new accounts

Generation `9c`, all created through the real registration/player-initialization flow, all
initialization checks `true`: `realRegistrationFlow`, `worldAssigned`, `sixRegionsOwned`,
`singleCapital`, `startingResources`, `fogInitialized`, `starterHero`, `uniqueSpawn`.

| # | Email | Display | Player id | Spawn | Castle region | Starting resources | Fog | Level |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | realmqa9c.01@example.com | Realm9C01 | d608c6a0-f8aa-4ae8-b33e-5f62b61fa2ad | 2 | region-4258 | 400/200/200/300/5 | 10 | 1 |
| 2 | realmqa9c.02@example.com | Realm9C02 | 7cf30825-a372-4ec3-9e90-38d2e3da25bb | 1 | region-6085 | 400/200/200/300/5 | 10 | 1 |
| 3 | realmqa9c.03@example.com | Realm9C03 | d015d983-e6ec-4c5f-b5ee-973090b3c702 | 6 | region-4662 | 400/200/200/300/5 | 10 | 1 |
| 4 | realmqa9c.04@example.com | Realm9C04 | b87abd80-eed5-450d-bae1-5116b63fbc6e | 3 | region-282 | 400/200/200/300/5 | 10 | 1 |
| 5 | realmqa9c.05@example.com | Realm9C05 | c5966696-81c6-44a1-baf6-3b81334331fb | 10 | region-5781 | 400/200/200/300/5 | 10 | 1 |
| 6 | realmqa9c.06@example.com | Realm9C06 | 4796215e-7a3b-4900-9893-f1e2058abd99 | 8 | region-6416 | 400/200/200/300/5 | 10 | 1 |
| 7 | realmqa9c.07@example.com | Realm9C07 | fa3baa3f-1cf3-455f-bfc3-06f0d16cd815 | 9 | region-6683 | 400/200/200/300/5 | 10 | 1 |
| 8 | realmqa9c.08@example.com | Realm9C08 | e8ad108c-21ac-4874-8e05-290c1f6ef9fa | 5 | region-5158 | 400/200/200/300/5 | 10 | 1 |
| 9 | realmqa9c.09@example.com | Realm9C09 | f33df2ad-086f-478c-8dd4-2c9f8f077ae7 | 4 | region-4980 | 400/200/200/300/5 | 10 | 1 |

Resources are gold/wood/stone/food/gems. Every account got 6 owned regions and exactly 1 capital;
spawns 1–6 and 8–10 are taken, spawn 7 (`spawn-7`) stays free — 9 unique natural spawns, no
collisions. Passwords live only in `E:/down/chrom/test-accounts-nine-20261101c.json`, outside the
repository, and are never printed to logs or reports.

## 4. Gameplay per account (all 9 passed)

Real API calls only: `POST /api/world/regions/:key/buildings` (Scout HQ, 150 gold + 100 wood +
50 stone), `POST /api/world/scout/missions`, `POST /api/world/scout/recall`, `POST /api/army/recruit`,
`POST /api/attacks`, `POST /api/attacks/return`. Every assertion reads the authoritative response and
the database (`dbMatchesApi: true` on all nine) — no animation or client state is trusted.

| Account | HQ | Scout mission 1 | Scout mission 2 | Recall → previous | Recall → Scout Camp | Army (militia) | March | Back at capital |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Realm9C01 | region-4258 | region-4281 COMPLETE +1 | region-6463 COMPLETE +1 | region-4281, no teleport | region-4258 | 10 | region-4208, 10 units kept | yes |
| Realm9C02 | region-6085 | region-6747 COMPLETE +1 | region-5142 COMPLETE +1 | region-6747, no teleport | region-6085 | 10 | region-5731, 10 units kept | yes |
| Realm9C03 | region-4662 | region-7177 COMPLETE +1 | region-5569 COMPLETE +1 | region-7177, no teleport | region-4662 | 10 | region-4003, 10 units kept | yes |
| Realm9C04 | region-282 | region-3585 COMPLETE +1 | region-1275 COMPLETE +1 | region-3585, no teleport | region-282 | 10 | region-2605, 10 units kept | yes |
| Realm9C05 | region-5781 | region-5693 COMPLETE +1 | region-5452 COMPLETE +1 | region-5693, no teleport | region-5781 | 10 | region-5474, 10 units kept | yes |
| Realm9C06 | region-6416 | region-6738 COMPLETE +1 | region-4859 COMPLETE +1 | region-6738, no teleport | region-6416 | 10 | region-4040, 10 units kept | yes |
| Realm9C07 | region-6683 | region-5770 COMPLETE +1 | region-4045 COMPLETE +1 | region-5770, no teleport | region-6683 | 10 | region-4087, 10 units kept | yes |
| Realm9C08 | region-5158 | region-6510 COMPLETE +1 | region-5975 COMPLETE +1 | region-6510, no teleport | region-5158 | 10 | region-4963, 10 units kept | yes |
| Realm9C09 | region-4980 | region-5566 COMPLETE +1 | region-5972 COMPLETE +1 | region-5566, no teleport | region-4980 | 10 | region-4182, 10 units kept | yes |

Notes on what these numbers mean:

- Fog starts at 10 and each discovered mission adds exactly 1 region — recalls add 0, so the counts
  prove recall never leaks a discovery.
- `plannedMs` comes from the server clock (10 s/edge, 5 s discovery); the harness sleeps until the
  announced `arrivesAt`/`discoveryEndsAt` and then polls, so `settleLagMs` is the residual poll
  latency (233–1,541 ms), not an arbitrary wait.
- The army starts **empty** on every account (`initialUnits: {}`), which is asserted before
  recruiting; after `POST /api/army/recruit` each account holds exactly 10 militia, and the
  composition is preserved through the march and the return.
- Session persistence: each account re-reads `/api/players/me`, `/api/economy`, `/api/army` and
  `/api/world/scout` with its own session and sees only its own kingdom.
- Account isolation: army ids and locations differ across accounts; role B sees 12 regions that role A
  never sees (`aSeesNoBOnlyRegion: true`); a third account's identity is rejected on foreign resources
  (`foreignScoutStatus: 409`); `aArmyOwnerMatches: true`.

## 5. Harness fix (production protections untouched)

The previous run's 429 storm came from the production limiter doing its job: nine sessions polling at
1 Hz asked for ~450 req/min against `429`-triggering limits. **The limiter was not changed** — no
`max` raised, no `skip`, no `NODE_ENV=test`, no bypass header. The fixes are all client-side:

1. **Token bucket** — 4 req/s with burst 4 (≈240/min), shared by all nine sessions, so the harness
   never presents a burst the limiter must reject.
2. **Per-account stagger** — 180 ms offset between accounts, so their poll phases never line up.
3. **Deadline-aware polling** — after a mission is accepted, the harness sleeps until the server's
   announced `arrivesAt`/`discoveryEndsAt` and only then polls at ~2.8 s with jitter, instead of
   hammering every second for the whole mission.
4. **Retry-After + exponential backoff** — any 429 is honoured (`Retry-After` when present) with
   jittered exponential backoff, capped at 8 attempts, and reported as a harness error if exhausted.
5. **Failure taxonomy** — expected negatives (400/404/409/401) are asserted and counted separately
   (`expectedNegatives`), while real defects go to `gameplayFailures` and transport/limiter problems
   go to `harnessErrors`. The three lists are never mixed.

| Run | Requests | Req/min | 429s | Retry-After honoured | Duration | Gameplay failures | Harness errors |
| --- | --- | --- | --- | --- | --- | --- | --- |
| v1 (previous) | 1,112 | ~390 | 39 | – | 348 s | 0 | n/a |
| v2 run 1 | 425 | 146 | **0** | 0 | 175 s | 0 | 0 |
| v2 run 2 (final) | 430 | 147 | **0** | 0 | 175 s | 0 | 0 |

v1 also measured inflated latency (`POST /api/world/scout/missions p50 = 152,030 ms`) because its
retry sleeps were inside the timed request; v2 measures only the wire call, hence `p50 = 750 ms`.

Expected negatives exercised: 36 total, all matched their expected status — invalid scout target
(409, ×10), recall without destination (400, ×9), mixed march payload (400, ×9), unauthenticated army
read (401, ×9). None of them is counted as a failure.

Latency (run 1, ms): `GET /api/world/scout` p50 23 / p95 1,255; `GET /api/army` p50 249 / p95 1,498;
`GET /api/attacks` p50 9 / p95 1,255; `GET /api/players/me` p50 1,235 / p95 4,482;
`POST /api/world/scout/missions` p50 750 / p95 2,004; `POST /api/world/scout/recall` p50 236 / p95
1,239.

## 6. Database integrity (final state, verified by SQL)

| Check | Expected | Actual |
| --- | --- | --- |
| Users in `the_realm_test` | 9 | 9 (all `realmqa9c.%`, `users_other=0`) |
| Players / reserved spawns | 9 / 9 | 9 / 9 |
| World | `main-b`, 7,482 tiles, 19,980 edges, 10 spawns, 60 spawn tiles | identical |
| Players without 6 regions / without capital | 0 / 0 | 0 / 0 |
| Duplicate region owners | 0 | 0 |
| Scout HQ buildings | 9 | 9 (`scout_hq`) |
| Region scout missions | 18 COMPLETE + 18 RETURNED | 18 / 18 |
| Region scouts idle | 9 | 9 |
| Region discoveries | 108 (12 per account) | 108 |
| Armies / units | 9 / 90 militia | 9 / 90 |
| Attacks | 18 `MOVE` resolved | 18 `MOVE:RESOLVED` |
| Orphans (player/army/mission) | 0 | 0 / 0 / 0 |
| CAPITAL landmarks | 9, each on a live player capital | 9, `on_ownerless_tile=0`, `without_player_capital=0` |

## 7. Checks run

| Check | Result |
| --- | --- |
| `npm run test --workspace=@the-realm/server` | **PASS** — 48 files, 268/268 tests |
| `npm run test --workspace=@the-realm/web` | **PASS** — 15 files, 201/201 tests |
| `npm run build --workspace=@the-realm/server` (`tsc`) | **PASS** |
| `npm run build --workspace=@the-realm/web` (`tsc` + `vite build`) | **PASS** |
| `npx eslint` on the files changed here | **PASS** (0 problems) |
| `npx eslint .` | **FAIL (pre-existing)** — 21,192 errors, of which 21,110 are inside the vendored Chrome profile `qa/chrome-profile-phase291` (third-party extension bundles) and 42 are pre-existing issues in project/debug files (unused vars, `no-undef` in `*.cjs`, one irregular whitespace). None are in files touched here. |

One test-infrastructure defect was found and fixed: `apps/server/vitest.config.ts` had no
`hookTimeout`, so the suites that rebuild the whole region world in `beforeEach`
(`cleanDb` + `seedRegionWorld` ≈ 2.5–3 s, plus `buildApp`) failed with "Hook timed out in 10000ms"
whenever the database was busy — a harness artefact, not an assertion failure. Those hooks now get
60 s and single tests 20 s; with that, `region-fog-scouts.test.ts` passes 11/11 and the whole server
suite passes. No assertion was relaxed or skipped.

## 8. Artifacts

| Path | Contents |
| --- | --- |
| `qa/nine-account-reset-v2.ts` | clean reset + 9-account creation (double identity guard, 17 orphan probes, geometry guard) |
| `qa/nine-account-gameplay-v2.ts` | gameplay harness (token bucket, backoff, deadline polling, negatives split) |
| `qa/nine-account-reset-report-v3.json` | deletion inventory, counts before/after, orphan probes, account table |
| `qa/nine-account-gameplay-report-v2.json` | per-account results, latency, isolation, integrity, failures |
| `qa/nine-gameplay-run-v2.log`, `qa/nine-gameplay-run-v3.log` | both full runs (exit 0) |
| `E:/down/chrom/test-accounts-nine-20261101c.json` | credentials, outside the repo, never printed |

## 9. Limitations

- The isolation probe `foreignCancelStatus` is `null`: cancelling another player's army attack was
  not exercised in this run (foreign scout access, which returns 409, was).
- The 429 behaviour was verified by never triggering the limiter (0 × 429), not by proving the
  backoff path end-to-end under a real throttle. The backoff code is exercised only on a 429, so that
  branch stayed unexecuted in both runs.
- `eslint .` still fails repository-wide for the pre-existing reasons in §7; that is unrelated to this
  task and was not "fixed" by broadening ignores.
