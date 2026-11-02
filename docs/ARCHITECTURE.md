# The Realm — Architecture (Revised draft 2026-10-08 — awaiting approval)

Permanent reference. Update when a decision changes.

## Decisions
- Monolith modular Fastify server, not microservices. Solo-dev simplicity, strict module boundaries for later split.
- Stack: React + Vite + React Router, TanStack Query (server state), Zustand (UI state, from P1),
  Fastify 5 + Prisma 6 + PostgreSQL 17, Zod validation, npm workspaces, Vitest.
- Auth (P1): DB sessions + HttpOnly cookies + Argon2id + CSRF. No JWT in localStorage.
- Server authoritative: browser sends intent only. No gold/results/ownership from client.
- Game rules are pure functions in `apps/server/src/game/`. No DB/HTTP inside.
- Single tunable config: `apps/server/src/game/config.ts`.
- Adjacency is 8-direction (N/S/E/W + 4 diagonals), configurable (`8-direction` | `4-direction`).
  Implemented as pure `isAdjacent(a, b)` + automated tests (all 8 neighbors, non-neighbors, edges).
- Claim cost uses hybrid soft-cap curve (catch-up friendly), not pure 1.35 exponential.
  **SUPERSEDED by P16** — gold land purchase was removed entirely; see "P16 realm overhaul".
  (Historical: n<=softCap -> ceil(base*growth^(n-1)); else linear overage, max 25000.)
- Combat has travel time from the start (no instant-combat architecture).
  **P16: travel follows the actual route** (A* over terrain costs), not a straight line —
  `travelMs = minimumMs + msPerTerrainCost * routeCost / slowestSpeed * archetypeMult`,
  capped by `maxMarchMs`. (Historical: `minimumMs + msPerTile * chebyshevDistance`.)
  Launch creates Battle(MARCHING) + defender Incoming-Attack Notification with ETA immediately.
  Resolution happens only on arrival via idempotent due-battle worker (transaction, row lock).
  States: MARCHING -> ARRIVED/RESOLVED (+ CANCELLED). War holds attacker/defender context.
- Resource production is timestamp-based, no hourly job.
  amount = min(storageCap, stored + ratePerHour*buildingMultiplier * elapsedHours since lastCollectedAt).
  Offline production = same formula on next collect. Server UTC authoritative, Clock injectable for fake-clock tests.
- Envelope: `{success:true,data}` / `{success:false,error:{code,message}}`. Codes in `packages/shared`.
- IDs: UUIDs. Timestamps: timestamptz. Constraints: no negatives, unique coords per world, unique resource per player.
- Territory owns buildings (`TerritoryBuilding`); owner derived from territory. Conquest behavior decided in P8.
- Tutorial quests grant XP to reach Level 2 (no XP deadlock).
- Gems: rare; sinks (rename/respec/extra slot) finalized in P3.
- Email/reset configurable; dev prints reset link to terminal. First admin via CLI, never hardcoded.
- One player per account. UI English first, centralized strings for Arabic later. One army per player in MVP.
- No Redis/payments in MVP, keep compatible. Single-domain deploy to avoid third-party cookie blocks.
- World: **256x256 = 65536 tiles** (Phase 16; was 40x40 in P4), seeded and reproducible.
  Scales via (x,y) composite index, viewport bbox API
  (never full-world dump), chunked Canvas 2D with culling, coordinate validation. Larger worlds need data, not rewrite.
- Production-quality MVP foundations (not demo): Prisma transactions + SELECT FOR UPDATE on deduct/escrow,
  unique/check constraints as last line, rate-limit + CSRF + audit GameEventLog, deterministic seeded logic for tests.

## P16 realm overhaul (Phase 16 decisions — supersedes P3 rates, P4 size, P5 claim, P6 slots, P7 units)
- **World is 256x256 = 65536 tiles**, 5 homelands (`startingRegions`), chunk size 16, max
  viewport 4096. Expanded in place by `prisma migrate deploy` + `scripts/expand-world.js`
  (`prisma migrate reset` / `db push` are forbidden; every stage additive and ledgered).
- **Angled isometric map**: 2:1 diamonds, `BASE_TILE_W` 48, zoom 0.35-3 (default 0.8),
  terrain relief + keep glyphs + faction colours (owner-id hash) + dashed homeland ellipses
  + march polylines with arrowheads + packed-string minimap. Dirty-flag rendering (no rAF).
  `TanStack Query` is the tile cache; camera is Zustand; renderer is pure (`src/features/map`).
- **No free passive production.** `BASE_RATES_PER_HOUR` deleted. Income =
  `productionRateFor(type, summedBuildingLevel, rulerLevel, archetypeId)`; zero buildings
  means zero income. Gems are never produced. Starting purse is deliberately limited
  (`STARTING_BALANCES`: gold 400 / wood 200 / stone 200 / food 300 / gems 5).
- **Gold land purchase is gone.** `POST /api/world/tiles/:x/:y/claim` (and `claim-info`,
  `/api/world/claim`, `/api/claims`, `/api/territory/claim`) no longer exist — 404.
  Land is taken only by a server-authoritative military march. `GET .../conquest-info` is
  read-only guidance; `GET /api/world/regions` returns the 5 homelands.
- **Equipment gates recruitment.** 8 units (`militia`, `scout`, `swordsman`, `spearman`,
  `archer`, `crossbowman`, `knight`, `siege`); only `militia`/`scout` need no gear.
  `ceil(count/per)` crafted items are consumed inside the recruit transaction, before any
  unit is raised and before any resource spend; equipped/locked items never count.
- **Marches are route-aware and restart-safe.** A* over terrain move costs
  (plains 1 < forest < hill < mountain 3, water impassable, no corner-cutting) with a
  bounded widening box. `marchDurationMs(routeCost, slowestSpeed, marchSpeedMult)` is capped
  by `maxMarchMs`. `Attack` stores `{roster, mercenary}` + `kind/path/speed/distanceTiles/
  routeCost`; rows live in Postgres, so marches survive restarts and `resolveDueAttacks`
  claims `MARCHING->RESOLVING` conditionally for exact-once resolution.
- **Conquest is re-checked at resolution time** inside the same transaction, with a
  conditional `updateMany({where:{id, ownerPlayerId}})` so a rival arriving later can never
  cause a lost update. Capitals are immune; water/mountain are unholdable.
- **Ruler archetypes replace player classes**: `warlord`/`ranger`/`warden`/`steward`/
  `architect`, each with real advantages AND disadvantages applied server-side
  (production, gold, build cost, build slots, army capacity/attack/defense, upkeep,
  march speed, storage caps). Legacy ids (`knight|cleric|archer|assassin|mage|barbarian|
  merchant`) are rejected on create but still resolve at read time via
  `normalizeArchetype`/`LEGACY_CLASS_MAP`; the data migration remapped existing rows.
- **Mercenaries are gold-hired, time-boxed contracts**: fee = `ceil(unitGoldCost *
  hireFeeMultiplier)`, 24h contract, swept by `disbandExpiredMercenaries` (conditional
  `ACTIVE->DISBANDED`). No equipment required — this is the only way to field heavy units
  without crafting. `gameConfig.mercenaries` is exposed to the UI as `mercenaryPolicy` so
  contract terms are never hard-coded client-side. **Contract/mission foundation only** —
  no fake mission content.
- **Upkeep** is a `{food, gold}` object for both raised troops and mercenaries; starvation
  sets `starvingSince` (power x0.75 / x0.5 after 24h) and **clears again as soon as the
  granary can pay** — feeding is recovery, not a permanent flag.
- **Race safety**: every mutating path is one Prisma transaction with conditional updates;
  no endpoint trusts client-supplied costs, results or ownership.

## Flow
Frontend → Routes (auth/validate) → Services (Prisma transaction) → game/ pure rules → DB.
Shared: `packages/shared` (Zod schemas, types, error codes).

## Layout
- `apps/server/src/{app,server,config,game,modules,realtime,jobs}` + `tests/`
- `apps/web/src/{app,features,components,services,stores,hooks,utils}`
- `packages/shared`, `prisma/`, `docs/`

## DB roadmap (migration per phase)
- P1 User/Session/PasswordResetToken(+role). P2 Player/PlayerStats. P3 PlayerResource/GameEventLog.
- P4 World/Territory/TerritoryOwnership. P5 Cooldown/Notification. P6 BuildingType/TerritoryBuilding.
- P7 UnitType/Army/ArmyUnit/TrainingOrder. P8 War/Battle. P9 Quest/PlayerQuest/Achievement/PlayerAchievement.
- P10 LeaderboardEntry. P11 Item/InventoryItem/MarketListing/Trade/TradeItem. P12 Alliance/AllianceMember/AllianceInvite/ChatMessage.
- P13 WorldEvent/WorldBoss/BossContribution. P14 GameSetting/AdminAuditLog.
- `Resource` is code enum. Market/trade use escrow to prevent double-spend.

## MVP = Phases 0-10. Post-MVP: 11 market/trade, 12 alliances, 13 events/boss/realtime/chat, 14 admin, 15 hardening/deploy.

## P2 progression (approved amendments)
- xp = current-level XP. `xpForNextLevel(L) = floor(100*L^1.5)` (L1 100, L2 282, L3 519, L5 1118).
- Carry-over level-ups via `applyXpGain`; `MAX_LEVEL = 100`.
- Stats from `ARCHETYPE_DEFS` (Phase 16; formerly `CLASS_DEFS`) (growth 1.2/1.1/1.5);
  power = Atk+Def+Vit + optional bonuses (default 0).
- Names: `^[A-Za-z_][A-Za-z0-9_]{2,15}$`, centralized `RESERVED_NAMES`, case-insensitive.

## P3 economy (approved amendments + idempotent rewards)
- 5 resources (gold/wood/stone/food/gems). `PlayerResource.amount NUMERIC(20,6)`.
- `GET /api/economy` strictly read-only (404 `NO_ECONOMY` if rows missing).
- Rows born in `createPlayer` tx; pre-P3 players backfilled once via script.
- Accrual: `min(cap, stored + rate*mult*hours)`, offline by timestamp, no jobs, `lostToCap` reported.
- Config centralized in `game/economy/config.ts`. **P16 removed the free rate table**
  (`BASE_RATES_PER_HOUR`, rates 60/30/25/40/0) — rates now come from buildings; caps
  (5000/3000/3000/4000/9999), level +2% rate/lvl, cap +10%/lvl, level gem reward +5 remain.
- `grantXp` returns `levelsGained`, never touches gems. `applyLevelUpRewards(playerId)`
  reconciles levels 2..current via `LevelUpReward @@unique([playerId, level])` — retry-safe.
- `spendResourcesAtomic()` ready but unrouted. All economy moves logged in `GameEventLog`.

## P4 world map (approved amendments)
- `World` + `Tile(worldId,x,y,terrain,ownerPlayerId?,isCapital)`. `@@unique([worldId,x,y])`
  only (unique provides the composite index); `@@index([ownerPlayerId])`, `@@index([worldId,isCapital])`.
- Deterministic generation: FNV-1a + mulberry32, per-tile hash noise, border water ring.
  Capitals: seeded spread picks, stable player order (createdAt, id).
  **P16**: `defaultSize` is 256 (65536 tiles) and `capitalMinDistance` is 48, so spread
  picks are validated on a real-size realm, not a toy grid.
- `maxViewportTiles` (4096) and `chunkSize` (16) live in `gameConfig.world`, never hard-coded.
- Bbox API (`GET /api/world`, `GET /api/world/tiles`), single ordered query, owner names only.
- **P16 renderer**: angled isometric (2:1 diamonds), terrain relief, keep glyphs, faction
  colours hashed from owner id, dashed homeland ellipses, march polylines with arrowheads,
  packed-string minimap; dirty-flag redraws, DPR capped at 2, no requestAnimationFrame loop.
  The client requests tiles in 16-aligned chunks and never holds the whole world.

## P5 territory claim (SUPERSEDED by P16 — gold purchase removed)
- The gold claim route (`POST .../claim`, `claim-info`) was deleted in Phase 16; land is
  taken only by military conquest. The `first_claim` quest id was kept (so existing
  progress rows stay idempotent) but now triggers on `conquest` and is renamed "Take Ground".
- Historical: all validation ran in one tx (re-read tile, recount territory, adjacency from
  DB state, server cost, conditional tile update, conditional gold deduct, event log).

## P15 security, performance, deployment
- ESLint repaired (`typescript-eslint` + `eslint-plugin-react-hooks`); fetch-on-mount
  hooks converted to TanStack Query (same return shapes); 0 errors.
- Per-route rate limits on all mutating endpoints (global 300/min backstop).
- `docs/DEPLOY.md`: env, migrations, seed, admin bootstrap, backups, recovery,
  logging, production checklist, known limitations. No public deploy performed.
- E2E integration test covers the full journey on the isolated test DB.

## P9 quests, XP, achievements
- Config quest/achievement defs; tutorial chain totals 160 XP (guaranteed L1->L2 path).
- `QuestProgress @@unique([playerId,questId,dateKey])` ("" = tutorial, date = daily UTC).
- `recordProgress` hooks in conquest/collect/construct/upgrade/recruit/battle-resolve;
  auxiliary-only, never breaks gameplay. Rewards via `grantXp` + idempotent gem path.
- `requiresLevel:2` claim gate was **removed in P16** with the gold claim route itself.

## P14 admin
- `AdminAuditLog` (actor, action, target, payload). All admin writes audited.
- Routes: overview, player search, grant resources (1-100000, validated enum),
  role change (self-change blocked), boss-event spawn. All `requireAuth+requireRole`.
- Destructive ops need explicit confirm and empty scope (disband); no user deletion.
- UI role-gated client-side, server-enforced always.

## P13 events, boss, realtime, chat
- `WorldEvent` + `WorldBoss` (conditional ACTIVE->SLAIN claim, single distribution)
  + `BossContribution @@unique([bossId,playerId])` + `ChatMessage` (global/alliance).
- Damage server-derived from army; 60s per-player cooldown; overkill clamped.
- Socket.IO on Fastify server, session-cookie auth server-side, rooms
  `player:{id}`/`global`/`alliance:{id}`; emits post-commit, best-effort.
- Chat: membership-resolved channels, 500 chars, 10/min; no polling (socket push).
- Weekly boss auto-spawn cron (idempotent, at most one ACTIVE).

## P11 items, market, trading
- Config item defs (6 craftable equipment, slot + power + cost). Crafting is the
  item source (resource sink). One equipped item per slot (tx-cleared).
- `InventoryItem.locked` escrow: listings lock the exact row; trades lock offer rows.
- Market: conditional ACTIVE->SOLD claim (one winner), conditional gold move, rollback
  restores listing on self-trade. Trade: PROPOSED escrow, conditional COMPLETED,
  cancel refunds; no self-trades. `equipmentBonuses()` is the single power source
  wired into rankings `totalPower`.

## P10 rankings
- Live computation (no table): `totalPower = base + floor(armyAttack/10) + equipment`.
- Metrics power/territories/level, documented tie-breaks (level/createdAt/id), 50/page.
- Public fields only. `@@index(PlayerStats.power)` for scale.

## P8 combat
- `Attack` (escrowed `units` JSON + launch `powerMult`, MARCHING→RESOLVING→RESOLVED/CANCELLED).
  **P16**: `units` is `{roster, mercenary}`; added `kind`, `path`, `speed`, `distanceTiles`,
  `routeCost`.
- **P16 travel is route-aware**, not straight-line: A* over terrain move costs
  (`findRoute`, water impassable, no corner-cutting) gives `routeCost`; duration =
  `marchDurationMs(routeCost, slowestSpeed, marchSpeedMult)`, floored by `minimumMs` and
  capped by `maxMarchMs`. Rows live in Postgres, so marches survive a restart.
- Conditional `MARCHING→RESOLVING` claim prevents double-resolve; stale RESOLVING swept.
  node-cron worker in serving process only (never Vitest).
- Deterministic `resolveBattle` (id-hashed roll); winner/loser losses; survivors refunded
  into the correct bucket (raised vs mercenary); conquest transfers tile + buildings
  (capitals immune); new-player protection 48h. Conquest eligibility is **re-checked at
  resolution time** and the ownership write is conditional (`ownerPlayerId` unchanged), so
  a rival who arrives later cannot cause a lost update.
- Cancel refunds escrow while marching. No separate War table (context on Attack).

## P6 buildings
- Types are config enums (`game/buildings/config.ts`), no BuildingType table (code-enum
  precedent from resources). `TerritoryBuilding @@unique([tileId, type])`.
  **P16**: 8 types (farm/sawmill/quarry/mine/gem_mine/warehouse/barracks), maxLevel 10,
  build slots 6 on the capital / 3 elsewhere (`buildSlotsFor`, + archetype bonus).
- Costs gold/wood/stone scaling `base*level^1.6`; instant construction (durations can
  layer on the timestamp pattern later). Buildings transfer with tiles on conquest (P8).
- **P16 replaced the flat +% bonus table**: each production building contributes
  `basePerHourPerLevel * summedLevel`, so buildings are now the ONLY source of income.
  Warehouse still widens caps; barracks still add army capacity.
- `spendResourcesAtomic(playerId, costs, tx?)` accepts an outer tx for atomic build+deduct.

## P12 alliances
- `Alliance` (unique name/tag, leaderPlayerId) + `AllianceMember @@unique(playerId)`
  (roles LEADER/OFFICER/MEMBER) + `AllianceInvite @@unique([allianceId,playerId])`.
- One alliance per player; leader transfer required before leaving; disband needs
  confirm + empty alliance; kick/promote guarded by role hierarchy.

## P7 army
- `Army` (player unique, upkeep timestamps) + `ArmyUnit @@unique([armyId,type,isMercenary])`.
- **P16**: 8 units (militia/scout/swordsman/spearman/archer/crossbowman/knight/siege) with
  atk/def/speed/**{food,gold} upkeep**/cost/**equipment requirement**; capacity 30 + barracks
  + archetype bonus. Mercenaries live in the same table (`isMercenary`, `contractExpiresAt`)
  behind `MercenaryContract`, so the raised and hired ledgers never mix.
- `settleUpkeep` lazy on every army read/write: deducts food + gold owed, starts
  `starvingSince`, **clears it again once the granary can pay**, desertion weakest-first
  after 24h grace (1 per 6h), power ×0.75 starving / ×0.5 famine.
- P8 calls `settleUpkeep` before resolving; upkeep never blocks reads.

## P17 strategic map (landmarks, garrison positions, illustrated renderer)

**Schema (one additive migration, `20261011000000_phase_17_strategic_map`):**
- `Landmark(worldId, x, y, kind, name, radius)` with `@@unique([worldId,x,y])` and
  `@@index([worldId,kind])`. It stores **no owner**. Ownership is always read from the
  anchor `Tile.ownerPlayerId`, so conquest stays a single race-safe conditional `Tile`
  write and there is no second source of truth to keep in sync.
- `Landmark` has **only** a `World` relation — no `Tile` relation — which is what keeps
  the migration purely additive (no FK-column overlap, no back-fill).
- `Army.locationX/locationY` (nullable). Written at creation (capital), launch (staging
  tile) and resolution (target on conquest / destination on MOVE). NULL means "not yet
  placed" and reads as the ruler's capital.
- Capitals are **not** back-filled by the migration (a migration never re-runs, so the
  INSERT would be a lie after the first deploy). They are registered by the ledgered
  `seed-landmarks` script and inside `assignHomeland`.

**Kinds and specs** (`game/world/landmarks.ts`): CAPITAL 3/12, FORTRESS 2/8,
STRONGHOLD 2/4, OUTPOST 1/2, MINE_SITE 1/1 as `{radius, fortification}`; unknown kinds
degrade to OUTPOST. `landmarkBudget(size)` is a **ceiling, not a promise** — the
generator skips a site it cannot place rather than forcing one onto bad ground.

**Conquest.** Fortification = sum of tile building levels + the landmark's wall value.
A footprint conquest writes the anchor first (conditional, as before), then the rest of
the domain with `where: { ownerPlayerId: <the one just replaced>, isCapital: false }`;
`conquerTiles` is recorded in the result and the event payload. `footprintTiles(...)`
excludes the requester's own tiles, capitals, unholdable terrain and **third-party
tiles**, and always includes the anchor.

**Marches.** `kind: "MOVE"` relocates a whole garrison: no escrow, no combat, target must
be owned by the mover (`NOT_OWNER` 409 otherwise), `INSUFFICIENT_UNITS` with no army.
Resolution guards the write with `locationX/Y = from`, so a second in-flight march can
never drag the same garrison twice. `fromX/fromY` remains fully authoritative — there is
no staging-tile enforcement rule, which is what keeps the existing combat and conquest
tests honest.

**Intelligence is a band, not a roster.** `strongholdInfo` returns
`EMPTY|LIGHT|AVERAGE|STRONG|OVERWHELMING` plus a `youStronger` flag, computed from real
stats. It never returns the defender's exact order of battle: the game has no
fog-of-war rule that would justify publishing one.

**Two read models, deliberately separate.**
- `GET /api/world/tiles` now carries `buildings[]` and `landmark` per tile, so the
  viewport shows what is really standing where it is really standing.
- `GET /api/world/landmarks` is the whole-world strategic list (bounded by
  `landmarkBudget`), and `GET /api/world/armies` publishes garrison **position and total
  strength only** — never composition, for the same reason as above.
- Anchor tiles are queried separately rather than joined, so `Landmark` never has to
  participate in the ownership join.

**Web rendering.** The Phase 16 "one flat diamond per tile" renderer is gone. Terrain is
painted once per chunk into LRU-cached, chunk-aligned offscreen layers (72/36/18 px per
tile by LOD band, one-tile bleed ring so chunk seams never show) and blitted with an
affine transform, so panning is one `drawImage` per chunk and zooming out re-uses the
same pixels. Territory is filled and bordered as **chained boundary loops grouped per
ruler into a single path**, so a realm reads as one domain and an enclave is subtracted
by the even-odd rule instead of painted over. Castles, buildings and unit formations come
from a procedurally built offscreen **sprite atlas** of original vector art, drawn in
screen space so they stay crisp at every zoom. A single north-west key light, an ambient
fill and a vignette unify the frame.

**Nothing is invented.** March columns are interpolated along the server's own route,
with progress **clamped to the server's departure and arrival times** — the animation can
lag reality but can never run ahead of it or claim an arrival the server has not
resolved.
