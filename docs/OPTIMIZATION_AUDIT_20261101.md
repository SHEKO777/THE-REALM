# Optimization audit — 2026-11-01

Scope: read-only audit of the running system on `the_realm_test` with 9 live accounts.
No production code was changed for this audit; every number below was measured on this machine
(Windows, PostgreSQL 17.11 on localhost, API on :3001). Tools: `qa/perf-probe-v1.ts`,
`qa/jobs-bench-v1.ts`, plus code reading.

## 0. Headline

At the current scale nothing on the server is a bottleneck: every player-facing read answers in
**3–10 ms** sequentially, and a nine-client burst completes in **3–9 ms** per round. The scariest
number in the previous QA report — `GET /api/players/me p50 = 1,235 ms` — was **a measurement
artifact of the test harness, not server latency**.

## 1. The harness stopwatch included its own throttle (measurement bug)

`qa/nine-account-gameplay-v2.ts` starts its timer *before* `await takeToken()` (the shared 4 req/s
bucket), so every reported duration contains client-side queueing. Same endpoints, measured both ways:

| Endpoint | Harness p50 (bucket included) | Real server p50 (no bucket) |
| --- | --- | --- |
| `GET /api/players/me` | 1,235 ms | **3 ms** (p95 6 ms) |
| `GET /api/economy` | 1,744 ms | **3 ms** (p95 6 ms) |
| `GET /api/army` | 249 ms | **8 ms** (p95 17 ms) |
| `GET /api/world/scout` | 23 ms | **8 ms** (p95 11 ms) |
| `GET /api/world/regionmap` | – | **10 ms** (p95 12 ms) |

Both slow-looking handlers are two-query reads (`player.findUnique` with one include; economy adds a
building-modifier read), so there was never server work behind those numbers. Recommendation: move
the timer start after `takeToken()`, or record `queuedMs` and `wireMs` separately, so future reports
describe the server rather than the harness.

Nine concurrent clients, same instant, no throttle: whole round of 9 requests p50 3–9 ms, p95 7–46 ms.
Unthrottled bursts were answered 189 × 200 and 261 × 429 — the limiter working as configured, which is
why the harness throttles at all.

## 2. Cold-cache region map is the only real latency spike

`getRegionMap()` measured directly: **p50 9.05 ms, p95 96.68 ms, max 96.68 ms**. The spike is the
first call in a process: `regionGraphFor()` builds the 7,482-tile / 19,980-edge graph and caches it
per world id, after which responses stay ~9 ms. Impact is one slow request after each restart, per
process. Low priority, but it is the source of every high p95 seen on the map endpoint.

Also in this handler: `prisma.tile.count({ where: { worldId } })` runs on **every** request to produce
`regionCount`, even though `World.size` already holds 7,482 and the world row is fetched at the top of
the same function. That is one avoidable query per map load; replacing it with `world.size` (or a
cached count) is a one-line change.

## 3. `getRankings()` is unbounded and sorts in memory

`apps/server/src/modules/rankings/service.ts` loads **every player** with `stats`, `army` and all
`armyUnit` rows, loads per-player equipment bonuses, computes rows in JS, sorts the whole array, and
then slices 50 for the requested page. Cost is O(all players × all their units) per request regardless
of page. At 9 players this is invisible; at a few thousand it becomes the most expensive query in the
app and cannot be paginated in the database without a change. Options: maintain a materialised power
column (updated on the events that already change power), or compute the page with SQL `ORDER BY …
LIMIT … OFFSET` over precomputed columns.

## 4. The 1 Hz region-scout sweep ignores due time

`advanceRegionScoutMissions()` runs every second and does
`findMany({ where: { status: { in: ACTIVE } }, take: 200 })` — **every** active mission, every second,
whether or not anything is due — then advances each row with its own conditional `updateMany`
(1–2 statements per mission per tick). Measured cost with no active missions: **p50 0.63 ms**, so it
is free today. The pattern, however, grows linearly with concurrent scouts and does per-row round
trips inside a sweep.

Contrast with `resolveDueAttacks()`, which is the pattern to copy: it claims stale rows, then selects
only `status = MARCHING AND arrivesAt <= now` (cap 25). Adding the equivalent due filter
(`arrivesAt <= now OR discoveryEndsAt <= now`) to the scout sweep would make the 1 Hz tick proportional
to work actually due rather than to scouts in flight. There is already a
`RegionScoutMission_status_discoveryEndsAt_idx` index that such a filter can use.

Measured idle costs on this database: scout sweep 0.63 ms p50 (p95 1.47), combat sweep 1.3 ms p50
(p95 4.04).

## 5. Frontend bundle is over the warning threshold

Production build: `dist/assets/index-*.js` = **585.21 kB (171.67 kB gzip)**, over Vite's 500 kB
warning; `MapPageB` is already split (152.29 kB). Route-level `lazy()` for the heavy pages
(Map, Heroes, Rankings, Market, Trading, Admin) would move most of that out of the entry chunk and cut
first-load JS for players who only open the overview.

## 6. Rate limiting is per-IP, not per-session (product risk, not a bug)

Global limiter: 300 req/min per IP (`apps/server/src/app.ts:37`, unchanged by this task). Nine
legitimate sessions from one IP need ~150 req/min when passive, and the QA run needed 147/min to stay
green; the unthrottled probe produced 261 × 429 out of 450. Any two or three households behind one NAT
or corporate IP could hit the same wall while behaving normally. Raising the limit is not the fix
(it also removes the protection); keying the limiter per authenticated session/user (with IP as the
fallback for anonymous routes) would be. **No change was made** — it needs a product decision.

## 7. Priority summary

| # | Item | Evidence | Effort | Impact |
| --- | --- | --- | --- | --- |
| 1 | Instrument wire time separately in QA harness | 3 ms vs 1,235 ms | S | Stops misleading perf claims |
| 2 | `regionmap`: drop per-request `tile.count`, use `world.size` | 1 extra query/map load | S | Small, free |
| 3 | `getRankings`: paginate in SQL or precompute power | O(all players) per request | M | Prevents future cliff |
| 4 | Scout sweep: filter to due missions | 1 Hz × active missions | S | Keeps tick flat under load |
| 5 | Route-level code splitting in web app | 585 kB entry chunk | M | First-load JS |
| 6 | Limiter keyed per session instead of per IP | 261 × 429 in burst | M | Fairness behind NAT (needs decision) |

Items 1–6 are recommendations; none were implemented in this task, which was scoped to the
nine-account QA and the two assessments.
