# Leaders Phase — readiness assessment

Date: 2026-11-01. Status: **assessment only — no Leaders Phase work was started**, as instructed.

## 1. What exists today

There is **no Leaders feature**: no `Leader` model in `prisma/schema.prisma`, no
`apps/server/src/modules/leaders/`, no route, no config, no page, no test, and no file named
`*leader*` anywhere in `apps/server/src` or `apps/web/src`. Every prior progress document records the
same thing: Phase 29 (Leaders) was not started (e.g. `docs/PROGRESS_MAP_PERF_ZOOM.md:261`,
`docs/PROGRESS_RECALL_PATHING_ZOOM_VIEWPORT.md:486`).

So this is greenfield. The good news is that most of the substrate a Leaders phase would need already
exists and is exercised by tests.

## 2. Foundations that are ready to build on

| Foundation | Where | State |
| --- | --- | --- |
| Hero entity: `heroKey`, name, title, nation, rarity, level, xp, attack/defense/vitality, `abilities` JSON, gear, `status`, `isStarter` | `prisma/schema.prisma` (`Hero`) | Migrated, in use |
| Army command: `Army.commanderHeroId` (nullable, `onDelete: SetNull`) | `prisma/schema.prisma` (`Army`) | Migrated, in use |
| Command bonuses actually applied in battle, and hero XP granted win/loss | `modules/combat/service.ts:11, 970, 1000–1003` (`commandBonusFor`, `grantHeroXp`, `HERO_XP_WIN/LOSS`) | Working |
| Hero tuning as pure config (`ABILITY_BATTLE_EFFECTS`, `commandBonus`, `heroXpNext`, `heroLevelGrowth`) | `game/heroes/command.ts` | Working — the pattern a `game/leaders/config.ts` should copy |
| Hero API + UI (list, command view, assign commander) | `modules/heroes/service.ts`, `routes.ts`, `apps/web/src/pages/HeroesPage.tsx` | Working |
| Leaderboards: power / territories / level with documented tie-breaks, public fields only | `modules/rankings/service.ts`, `RankingsPage.tsx` | Working (see audit §3 for its scaling limit) |
| Player ruler identity: class/archetype, level, xp, stats, power | `Player`, `PlayerStats`, `game/rulers/archetypes.ts`, `game/progression/power.ts` | Working |
| Alliances, chat, quests, achievements, world events/boss | `modules/alliances`, `events`, `quests`, `prisma` models | Working |
| Region world with private fog and strict redaction (owners/buildings/armies hidden outside discovery) | `modules/world/*`, `RegionDiscovery`, `RegionScout` | Working, tested |
| Module conventions | `modules/<domain>/{service,routes}.ts`, registered in `app.ts:53+`, config in `game/<domain>/config.ts`, tests in `apps/server/tests/*.test.ts` | Consistent across 20 modules |

Practical consequence: a Leaders phase that is "heroes who command armies and gain standing" is mostly
a data + presentation phase, because the combat hook, XP, gear and command mathematics already exist
and are covered by `tests/heroes.test.ts`, `tests/combat.test.ts`, `tests/rankings.test.ts`.

## 3. What is missing

1. **A product definition.** "Leaders" is not defined anywhere in the repo. Three readings fit the
   existing systems and each implies a different schema:
   - *Ruler ranks/titles* for players (derived from level/power/territories, no new entity);
   - *Appointed officers* (a player assigns heroes to titles with realm-wide modifiers);
   - *NPC faction leaders* (world entities that hold regions, spawn armies, can be defeated).
   Choosing this first is the only real blocker; everything else follows from it.
2. **Schema**: no table, no relations, no indexes for whatever the definition needs. Migrations here
   are `prisma migrate` with UUID keys, `onDelete: Cascade` to `Player`, and `Timestamptz` columns —
   the `Hero`/`Army` models are the template.
3. **Config module**: no `game/leaders/config.ts`. Bonuses must not be hard-coded in services;
   `game/heroes/command.ts` shows the expected shape (pure functions + exported tables).
4. **Service + routes**: no `modules/leaders/`. Auth guard, CSRF on POST, `{ success, data }` envelope,
   `coded()` errors mapped to 400/403/404/409 — all established conventions.
5. **UI**: no page, no nav entry, no tests. `HeroesPage`/`RankingsPage` are the layout references.
6. **Tests**: none. A leaders module should arrive with server tests (assignment rules, bonus
   application, permission checks, public-field redaction) and web tests (rendering, empty state).
7. **QA coverage**: the nine-account harness would need a leaders section (assign a leader, observe the
   authoritative bonus, verify isolation between rulers).

## 4. Risks to plan for

- **Double-applied bonuses.** Combat already folds `commandBonusFor` into battle resolution. A leader
  bonus layered on top must be additive in one documented place (`game/leaders/config.ts`), and
  `tests/combat.test.ts` must pin the combined result, or battles will silently over-scale.
- **Balance coupling.** Any leader modifier that changes production, upkeep or march speed touches the
  economy/army configs; those numbers are already centralised, so the risk is complexity, not drift.
- **Fog leakage.** If leaders are visible on the map, they must be filtered through the caller's
  private `RegionDiscovery` set like every other gameplay row (see `getRegionMap`), or they leak
  hidden-region information.
- **Leaderboard cost.** A "top leaders" tab inherits `getRankings()`'s O(all players) behaviour
  (audit §3). Build it on precomputed columns from the start rather than adding a fourth metric to the
  in-memory sort.
- **Rate limiting.** Leaderboard/leader pages are read-heavy and per-IP limited (audit §6); if leaders
  are polled, budget for the session-keyed limiter discussion before, not after.

## 5. Suggested shape once the definition is set

1. Decide the definition (one of §3.1) and write it into `docs/` as the phase's contract.
2. `prisma/schema.prisma`: model + relations + indexes; single migration.
3. `game/leaders/config.ts`: bonus tables and pure functions, mirroring `game/heroes/command.ts`.
4. `modules/leaders/{service,routes}.ts`: guard + CSRF + envelope; register in `app.ts`.
5. Wire the bonus into exactly one place in combat/army resolution, then extend `tests/combat.test.ts`.
6. `apps/web/src/pages/LeadersPage.tsx` + nav + tests, following `HeroesPage`.
7. Add a leaders section to `qa/nine-account-gameplay-v2.ts` so the phase ships with multi-account
   evidence instead of a single happy path.

## 6. Bottom line

The engine-side prerequisites (heroes, commanders, battle bonuses, XP, gear, rankings, alloyed module
conventions, multi-account QA harness) are **in place and tested**. The Leaders Phase is blocked on a
one-paragraph product definition, not on technology; after that it is a normal, well-trodden
schema → config → service/routes → UI → tests phase, with the bonus-stacking and fog-leakage points
above as the two things to get right first.
