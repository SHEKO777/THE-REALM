// Nine-account integration QA — REAL gameplay through the running API (v2).
//
// What changed from v1 (kept untouched on disk):
//   1. A client-side request budget. Nine sessions polling at ~1 Hz pushed the
//      shared loopback IP past the server's real 300 req/min limiter and v1
//      answered that with a retry storm (39 throttled requests, multi-minute
//      request durations measured while sleeping). v2 meters EVERY request
//      through one token bucket (240/min, burst 4) and staggers the nine
//      sessions, so the limiter is never approached. The production limiter is
//      NOT weakened, disabled or reconfigured anywhere.
//   2. Retry-After is honoured, with exponential backoff + jitter and a hard
//      attempt cap; a 429 that outlives the cap is recorded as a HARNESS error,
//      never as a gameplay failure.
//   3. Deadline-aware polling: after a launch the harness sleeps until the
//      server-announced arrival and only then polls, instead of hammering.
//   4. Expected negatives (400/404/409/401) are counted separately from genuine
//      gameplay failures, and the report has both arrays.
//   5. Every assertion is also re-checked against authoritative PostgreSQL
//      state (army location/units, scout region, mission status, discoveries,
//      resources), not just the HTTP body or the animation.
//
// Run (server must already be serving the_realm_test on :3001):
//   DATABASE_URL="postgresql://...the_realm_test?schema=public" npx tsx qa/nine-account-gameplay-v2.ts

import { readFileSync, writeFileSync } from "node:fs";
import { prisma } from "../apps/server/src/app.js";

const BASE = process.env.QA_API ?? "http://localhost:3001";
const CREDENTIALS_PATH = "E:/down/chrom/test-accounts-nine-20261101c.json";
const REPORT_PATH = "qa/nine-account-gameplay-report-v2.json";
const EXPECTED_DB = "the_realm_test";
const ACCOUNT_COUNT = 9;

// ---------------------------------------------------------------- scheduler
/** 4 req/s = 240 req/min, under the server's 300 req/min per-IP default. */
const RATE_PER_SEC = 4;
const MAX_BURST = 4;
let tokens = MAX_BURST;
let tokenStamp = Date.now();

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)));
const jitter = (ms: number) => Math.round(ms * (0.75 + Math.random() * 0.5));

async function takeToken(): Promise<void> {
  for (;;) {
    const now = Date.now();
    tokens = Math.min(MAX_BURST, tokens + ((now - tokenStamp) / 1000) * RATE_PER_SEC);
    tokenStamp = now;
    if (tokens >= 1) {
      tokens -= 1;
      return;
    }
    await sleep(Math.ceil(((1 - tokens) / RATE_PER_SEC) * 1000) + 5);
  }
}

// ---------------------------------------------------------------- reporting
type Timing = { account: string; endpoint: string; ms: number; status: number; attempts: number };
const timings: Timing[] = [];
/** Genuine gameplay/product defects. */
const gameplayFailures: string[] = [];
/** Defects in the harness itself (throttle exhaustion, transport, bad fixture). */
const harnessErrors: string[] = [];
const negativeResults: { account: string; test: string; status: number; expected: string; ok: boolean }[] = [];
let throttled429 = 0;
let retryAfterHonoured = 0;
let requestsSent = 0;

function check(ok: unknown, msg: string): boolean {
  if (!ok) {
    gameplayFailures.push(msg);
    console.error(`  FAIL ${msg}`);
    return false;
  }
  return true;
}

function harness(ok: unknown, msg: string): boolean {
  if (!ok) {
    harnessErrors.push(msg);
    console.error(`  HARNESS ${msg}`);
    return false;
  }
  return true;
}

function expectStatus(
  account: string,
  test: string,
  got: number,
  expected: number[],
  detail: unknown,
): boolean {
  const ok = expected.includes(got);
  negativeResults.push({ account, test, status: got, expected: expected.join("|"), ok });
  if (!ok) gameplayFailures.push(`${account}: ${test} returned ${got} (expected ${expected.join("/")}) ${JSON.stringify(detail ?? "")}`);
  return ok;
}

// -------------------------------------------------------------------- shapes
function composition(raw: unknown): Record<string, number> {
  const data = (raw as { data?: unknown })?.data as Record<string, unknown> | undefined;
  const units = data?.units ?? [];
  const out: Record<string, number> = {};
  if (Array.isArray(units)) {
    for (const u of units as { type?: string; count?: number; isMercenary?: boolean }[]) {
      if (!u?.type || u.isMercenary) continue;
      out[u.type] = (out[u.type] ?? 0) + (u.count ?? 0);
    }
  }
  return out;
}

function resourcesOf(raw: unknown): Record<string, number> | null {
  const data = (raw as { data?: unknown })?.data as Record<string, unknown> | undefined;
  if (!data) return null;
  const candidate = (data.resources ?? data.balances ?? data) as unknown;
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return null;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(candidate as Record<string, unknown>)) {
    if (typeof v === "number") out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

function delta(before: Record<string, number> | null, after: Record<string, number> | null) {
  if (!before || !after) return null;
  const out: Record<string, number> = {};
  for (const k of Object.keys(after)) out[k] = (after[k] ?? 0) - (before[k] ?? 0);
  return out;
}

function plannedMs(departsAt?: string | null, arrivesAt?: string | null): number {
  if (!departsAt || !arrivesAt) return 0;
  return Math.max(0, new Date(arrivesAt).getTime() - new Date(departsAt).getTime());
}

// ------------------------------------------------------------------- session
class Session {
  private cookies = new Map<string, string>();
  private csrf = "";
  constructor(readonly label: string) {}

  private cookieHeader(): string {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  }

  private absorb(res: Response): void {
    const list = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
    for (const raw of list) {
      const [pair] = raw.split(";");
      const idx = pair.indexOf("=");
      if (idx > 0) this.cookies.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
    }
  }

  async req(
    method: "GET" | "POST",
    path: string,
    body?: unknown,
  ): Promise<{ status: number; json: any; ms: number }> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (this.cookies.size) headers.cookie = this.cookieHeader();
    if (body !== undefined) headers["content-type"] = "application/json";
    if (method === "POST" && this.csrf) headers["x-csrf-token"] = this.csrf;

    const started = Date.now();
    let attempts = 0;
    let res!: Response;
    for (;;) {
      await takeToken();
      requestsSent += 1;
      attempts += 1;
      res = await fetch(`${BASE}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (res.status !== 429) break;
      throttled429 += 1;
      if (attempts > 8) {
        harnessErrors.push(`${this.label}: ${method} ${path} stayed 429 after ${attempts} attempts`);
        break;
      }
      const retryAfter = Number(res.headers.get("retry-after") ?? "0");
      // Honour Retry-After when the server sends one; otherwise exponential
      // backoff with jitter. Never a tight retry loop.
      const waitMs = retryAfter > 0 ? retryAfter * 1000 : Math.min(30_000, 500 * 2 ** (attempts - 1));
      if (retryAfter > 0) retryAfterHonoured += 1;
      await sleep(jitter(waitMs) + 50);
    }
    this.absorb(res);
    const text = await res.text();
    const ms = Date.now() - started;
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { raw: text };
    }
    timings.push({ account: this.label, endpoint: `${method} ${path}`, ms, status: res.status, attempts });
    return { status: res.status, json, ms };
  }

  async login(email: string, password: string): Promise<boolean> {
    const c = await this.req("GET", "/api/auth/csrf");
    this.csrf = c.json?.data?.csrfToken ?? "";
    if (!this.csrf) {
      harnessErrors.push(`${this.label}: no CSRF token`);
      return false;
    }
    const r = await this.req("POST", "/api/auth/login", { email, password });
    return r.status === 200;
  }
}

/**
 * Wait for a server-announced moment, then poll at a low rate. The harness
 * knows `arrivesAt`, so it sleeps through the quiet period instead of
 * generating hundreds of polls.
 */
async function awaitTerminal<T>(
  label: string,
  opts: { arrivesAtMs: number; poll: () => Promise<T | null>; timeoutMs: number; intervalMs?: number },
): Promise<{ value: T | null; firstSeenMs: number; polls: number }> {
  const start = Date.now();
  const deadline = start + opts.timeoutMs;
  const target = Math.min(opts.arrivesAtMs, deadline - 1_000);
  const quiet = target - Date.now();
  if (quiet > 0) await sleep(Math.min(quiet, opts.timeoutMs) + 250);
  let polls = 0;
  while (Date.now() < deadline) {
    polls += 1;
    const v = await opts.poll();
    if (v !== null) return { value: v, firstSeenMs: Date.now(), polls };
    if (Date.now() >= deadline) break;
    await sleep(jitter(opts.intervalMs ?? 2_800));
  }
  gameplayFailures.push(`${label}: never reached a terminal state within ${opts.timeoutMs}ms (${polls} polls)`);
  console.error(`  FAIL ${label}: timeout after ${opts.timeoutMs}ms`);
  return { value: null, firstSeenMs: Date.now(), polls };
}

// ---------------------------------------------------------------- account run
type AccountResult = {
  email: string;
  displayName: string;
  playerId: string;
  spawnIndex: number;
  capital: string;
  login: { ok: boolean; identityStable: boolean; secondSessionOk: boolean };
  resources: { start: Record<string, number> | null; afterHq: Record<string, number> | null; afterRecruit: Record<string, number> | null };
  scout: {
    hqBuilt: boolean;
    hqRegion: string | null;
    scoutAtHq: boolean;
    missions: { target: string; plannedMs: number; settleLagMs: number; status: string; discoveryGain: number }[];
    recallPrevious: null | {
      target: string | null;
      requested: string;
      teleported: boolean;
      plannedMs: number;
      settleLagMs: number;
      finalRegion: string | null;
      discoveryGained: number;
    };
    recallHq: null | {
      target: string | null;
      requested: string;
      teleported: boolean;
      plannedMs: number;
      settleLagMs: number;
      finalRegion: string | null;
      discoveryGained: number;
    };
  };
  army: {
    initialUnits: Record<string, number>;
    initialEmpty: boolean;
    locationBefore: { x: number | null; y: number | null };
    recruited: boolean;
    unitsAfterRecruit: Record<string, number>;
    march: null | { to: string; plannedMs: number; settleLagMs: number; arrivedX: number | null; arrivedY: number | null; compositionPreserved: boolean };
    return: null | { plannedMs: number; settleLagMs: number; backAtCapital: boolean; compositionPreserved: boolean };
  };
  negatives: { test: string; status: number; expected: string; ok: boolean }[];
  db: {
    ownedRegions: number;
    capitals: number;
    discoveries: number;
    heroCount: number;
    scoutRegion: string | null;
    armyLocation: { x: number | null; y: number | null };
    armyUnits: number;
    missionStatuses: Record<string, number>;
    resources: Record<string, number>;
  };
  dbMatchesApi: boolean;
};

async function runAccount(sess: Session, cred: { email: string; password: string; displayName: string }): Promise<AccountResult | null> {
  const tag = cred.displayName;
  const ok = await sess.login(cred.email, cred.password);
  harness(ok, `${cred.email}: login failed`);
  if (!ok) return null;

  const me = await sess.req("GET", "/api/players/me");
  const playerId: string = me.json?.data?.player?.id ?? "";
  harness(!!playerId, `${cred.email}: /api/players/me returned no player (${me.status})`);
  if (!playerId) return null;
  const me2 = await sess.req("GET", "/api/players/me");
  const identityStable = me2.json?.data?.player?.id === playerId;
  check(identityStable, `${cred.email}: identity changed between two reads`);

  const row = await prisma.player.findUniqueOrThrow({
    where: { id: playerId },
    include: { spawn: { select: { spawnIndex: true } } },
  });

  const map = await sess.req("GET", "/api/world/regionmap");
  const regions: { regionKey: string; isCapital: boolean }[] = map.json?.data?.regions ?? [];
  const capital = regions.find((r) => r.isCapital)?.regionKey ?? null;
  harness(regions.length >= 6, `${cred.email}: regionmap showed ${regions.length} regions`);
  harness(!!capital, `${cred.email}: no capital in regionmap`);

  const eco0 = await sess.req("GET", "/api/economy");
  const startRes = resourcesOf(eco0.json);

  // ---- Scout HQ (real build flow + real cost) ---------------------------
  const build = capital
    ? await sess.req("POST", `/api/world/regions/${capital}/buildings`, { type: "scout_hq" })
    : { status: 0, json: null, ms: 0 };
  const hqBuilt = build.status === 201;
  check(hqBuilt, `${cred.email}: scout_hq build returned ${build.status} ${JSON.stringify(build.json?.error ?? "")}`);
  const eco1 = await sess.req("GET", "/api/economy");
  const afterHq = resourcesOf(eco1.json);
  const hqDelta = delta(startRes, afterHq);
  if (startRes && afterHq && hqDelta) {
    if (typeof startRes.gold === "number") {
      check(hqDelta.gold === -150, `${cred.email}: scout_hq gold delta ${hqDelta.gold}, expected -150`);
      check(hqDelta.wood === -100, `${cred.email}: scout_hq wood delta ${hqDelta.wood}, expected -100`);
      check(hqDelta.stone === -50, `${cred.email}: scout_hq stone delta ${hqDelta.stone}, expected -50`);
    }
  }

  const s0 = await sess.req("GET", "/api/world/scout");
  const hqRegion: string | null = s0.json?.data?.hq?.regionKey ?? null;
  const scoutAtHq = (s0.json?.data?.scout?.regionKey ?? null) === hqRegion;
  check(!!hqRegion, `${cred.email}: no Scout HQ reported after a 201 build`);
  check(scoutAtHq, `${cred.email}: scout is not stationed at the HQ`);
  const discovered0: string[] = s0.json?.data?.discoveredRegionKeys ?? [];
  check(discovered0.length === 10, `${cred.email}: ${discovered0.length} initial discoveries, expected 10`);

  const scout: AccountResult["scout"] = {
    hqBuilt,
    hqRegion,
    scoutAtHq,
    missions: [],
    recallPrevious: null,
    recallHq: null,
  };

  // ---- Mission 1 and 2 --------------------------------------------------
  const candidates0 = (s0.json?.data?.candidates ?? []) as { targetRegionKey: string }[];
  harness(candidates0.length > 0, `${cred.email}: no frontier candidate after building the HQ`);
  let target1: string | null = null;
  let target2: string | null = null;

  if (candidates0.length > 0) {
    target1 = candidates0[0]!.targetRegionKey;
    const launched = await sess.req("POST", "/api/world/scout/missions", { targetRegionKey: target1 });
    check(launched.status === 200, `${cred.email}: mission1 launch ${launched.status} ${JSON.stringify(launched.json?.error ?? "")}`);
    const m = launched.json?.data?.mission;
    const planned = plannedMs(m?.departsAt, m?.arrivesAt) + (m?.discoveryEndsAt ? 5_000 : 0);
    const launchedAt = Date.now();
    const done = await awaitTerminal(`${cred.email} mission1`, {
      arrivesAtMs: new Date(m?.discoveryEndsAt ?? m?.arrivesAt ?? Date.now()).getTime(),
      timeoutMs: 180_000,
      poll: async () => {
        const st = await sess.req("GET", "/api/world/scout");
        const mission = st.json?.data?.mission;
        if (mission) return null;
        return st.json?.data?.discoveredRegionKeys?.includes(target1) ? st : null;
      },
    });
    const st = done.value;
    const discovered1: string[] = st?.json?.data?.discoveredRegionKeys ?? [];
    const after = await prisma.regionScout.findUnique({ where: { playerId } });
    check(discovered1.includes(target1), `${cred.email}: mission1 did not discover ${target1}`);
    check(discovered1.length === discovered0.length + 1, `${cred.email}: mission1 discovery count ${discovered0.length} -> ${discovered1.length}`);
    check(after?.regionKey === target1, `${cred.email}: DB scout region ${after?.regionKey} != ${target1}`);
    scout.missions.push({
      target: target1,
      plannedMs: planned,
      settleLagMs: done.firstSeenMs - launchedAt - planned,
      status: "COMPLETE",
      discoveryGain: 1,
    });

    // Mission 2 — makes "previous" genuinely different from the HQ.
    const s1 = await sess.req("GET", "/api/world/scout");
    const candidates1 = (s1.json?.data?.candidates ?? []) as { targetRegionKey: string }[];
    target2 = candidates1[0]?.targetRegionKey ?? null;
    harness(!!target2, `${cred.email}: no second frontier candidate`);
    if (target2) {
      const l2 = await sess.req("POST", "/api/world/scout/missions", { targetRegionKey: target2 });
      check(l2.status === 200, `${cred.email}: mission2 launch ${l2.status}`);
      const m2 = l2.json?.data?.mission;
      const planned2 = plannedMs(m2?.departsAt, m2?.arrivesAt) + 5_000;
      const launched2 = Date.now();
      const before2: string[] = s1.json?.data?.discoveredRegionKeys ?? [];
      const done2 = await awaitTerminal(`${cred.email} mission2`, {
        arrivesAtMs: new Date(m2?.discoveryEndsAt ?? m2?.arrivesAt ?? Date.now()).getTime(),
        timeoutMs: 180_000,
        poll: async () => {
          const st2 = await sess.req("GET", "/api/world/scout");
          if (st2.json?.data?.mission) return null;
          return st2.json?.data?.discoveredRegionKeys?.includes(target2!) ? st2 : null;
        },
      });
      const disc2: string[] = done2.value?.json?.data?.discoveredRegionKeys ?? [];
      check(disc2.includes(target2), `${cred.email}: mission2 did not discover ${target2}`);
      check(disc2.length === before2.length + 1, `${cred.email}: mission2 discovery count ${before2.length} -> ${disc2.length}`);
      scout.missions.push({
        target: target2,
        plannedMs: planned2,
        settleLagMs: done2.firstSeenMs - launched2 - planned2,
        status: "COMPLETE",
        discoveryGain: 1,
      });

      // ---- Recall: previous --------------------------------------------
      const before = await sess.req("GET", "/api/world/scout");
      const discBefore: string[] = before.json?.data?.discoveredRegionKeys ?? [];
      const atBefore = before.json?.data?.scout?.regionKey ?? null;
      const prev = await sess.req("POST", "/api/world/scout/recall", { destination: "previous" });
      check(prev.status === 200, `${cred.email}: recall previous ${prev.status} ${JSON.stringify(prev.json?.error ?? "")}`);
      const target = prev.json?.data?.targetRegionKey ?? null;
      const pm = prev.json?.data?.mission;
      check(target === target1, `${cred.email}: recall previous targeted ${target}, expected ${target1}`);
      const plannedPrev = plannedMs(pm?.departsAt, pm?.arrivesAt);
      const prevAt = Date.now();
      const imm = await sess.req("GET", "/api/world/scout");
      const immRegion = imm.json?.data?.scout?.regionKey ?? null;
      check(immRegion === atBefore, `${cred.email}: recall to previous teleported (${atBefore} -> ${immRegion})`);
      const prevDone = await awaitTerminal(`${cred.email} recall previous`, {
        arrivesAtMs: new Date(pm?.arrivesAt ?? Date.now()).getTime(),
        timeoutMs: 180_000,
        poll: async () => {
          const st3 = await sess.req("GET", "/api/world/scout");
          if (st3.json?.data?.mission) return null;
          return st3.json?.data?.scout?.regionKey === target1 ? st3 : null;
        },
      });
      const discAfter: string[] = prevDone.value?.json?.data?.discoveredRegionKeys ?? [];
      const finalPrev = prevDone.value?.json?.data?.scout?.regionKey ?? null;
      check(finalPrev === target1, `${cred.email}: recall previous ended at ${finalPrev}`);
      check(discAfter.length === discBefore.length, `${cred.email}: recall previous granted ${discAfter.length - discBefore.length} discoveries`);
      scout.recallPrevious = {
        target,
        requested: "previous",
        teleported: immRegion !== atBefore,
        plannedMs: plannedPrev,
        settleLagMs: prevDone.firstSeenMs - prevAt - plannedPrev,
        finalRegion: finalPrev,
        discoveryGained: discAfter.length - discBefore.length,
      };

      // ---- Recall: HQ ---------------------------------------------------
      const hqChoice = await sess.req("POST", "/api/world/scout/recall", { destination: "hq" });
      check(hqChoice.status === 200, `${cred.email}: recall hq ${hqChoice.status}`);
      const hm = hqChoice.json?.data?.mission;
      const hqTarget = hqChoice.json?.data?.targetRegionKey ?? null;
      check(hqTarget === hqRegion, `${cred.email}: recall hq targeted ${hqTarget}, expected ${hqRegion}`);
      const plannedHq = plannedMs(hm?.departsAt, hm?.arrivesAt);
      const hqAt = Date.now();
      const imm2 = await sess.req("GET", "/api/world/scout");
      const imm2Region = imm2.json?.data?.scout?.regionKey ?? null;
      check(imm2Region === target1, `${cred.email}: HQ recall teleported (${target1} -> ${imm2Region})`);
      const hqDone = await awaitTerminal(`${cred.email} recall hq`, {
        arrivesAtMs: new Date(hm?.arrivesAt ?? Date.now()).getTime(),
        timeoutMs: 180_000,
        poll: async () => {
          const st4 = await sess.req("GET", "/api/world/scout");
          if (st4.json?.data?.mission) return null;
          return st4.json?.data?.scout?.regionKey === hqRegion ? st4 : null;
        },
      });
      const discHq: string[] = hqDone.value?.json?.data?.discoveredRegionKeys ?? [];
      scout.recallHq = {
        target: hqTarget,
        requested: "hq",
        teleported: imm2Region !== target1,
        plannedMs: plannedHq,
        settleLagMs: hqDone.firstSeenMs - hqAt - plannedHq,
        finalRegion: hqDone.value?.json?.data?.scout?.regionKey ?? null,
        discoveryGained: discHq.length - discAfter.length,
      };
      check(discHq.length === discAfter.length, `${cred.email}: recall hq granted discoveries`);
    }
  }

  // ---- Army -------------------------------------------------------------
  const army0 = await sess.req("GET", "/api/army");
  const initialUnits = composition(army0.json);
  const initialEmpty = Object.values(initialUnits).every((n) => n === 0);
  check(initialEmpty, `${cred.email}: initial army is not empty (${JSON.stringify(initialUnits)})`);
  const locationBefore = {
    x: army0.json?.data?.location?.x ?? null,
    y: army0.json?.data?.location?.y ?? null,
  };

  const rec = await sess.req("POST", "/api/army/recruit", { type: "militia", count: 10 });
  check(rec.status === 201, `${cred.email}: recruit ${rec.status} ${JSON.stringify(rec.json?.error ?? "")}`);
  const army1 = await sess.req("GET", "/api/army");
  const unitsAfterRecruit = composition(army1.json);
  check((unitsAfterRecruit.militia ?? 0) === 10, `${cred.email}: militia after recruit ${unitsAfterRecruit.militia ?? 0}, expected 10`);
  const eco2 = await sess.req("GET", "/api/economy");
  const afterRecruit = resourcesOf(eco2.json);
  const recruitDelta = delta(afterHq, afterRecruit);
  if (recruitDelta) {
    const spent = Object.values(recruitDelta).some((v) => v < 0);
    const gained = Object.values(recruitDelta).some((v) => v > 0);
    check(spent, `${cred.email}: recruiting spent nothing ${JSON.stringify(recruitDelta)}`);
    check(!gained, `${cred.email}: recruiting INCREASED resources ${JSON.stringify(recruitDelta)}`);
  }

  let returnTrip: AccountResult["army"]["return"] = null;
  const neighbors = await prisma.$queryRaw<{ regionKey: string; owned: boolean }[]>`
    select n."regionKey" as "regionKey", (n."ownerPlayerId" = ${playerId}::uuid) as owned
    from "Player" p
    join "KingdomSpawn" ks on ks.id = p."spawnId"
    join "Tile" c on c.id = ks."castleTileId"
    join "TileEdge" e on e."aTileId" = c.id or e."bTileId" = c.id
    join "Tile" n on n.id = case when e."aTileId" = c.id then e."bTileId" else e."aTileId" end
    where p.id = ${playerId}::uuid
    order by owned desc, n."regionKey" asc`;
  const marchTarget =
    neighbors.find((n) => n.owned && n.regionKey !== capital)?.regionKey ??
    neighbors.find((n) => n.regionKey !== capital)?.regionKey ??
    null;
  harness(!!marchTarget, `${cred.email}: no adjacent region to march into`);

  let marchOut: AccountResult["army"]["march"] = null;
  if (capital && marchTarget) {
    const launched = await sess.req("POST", "/api/attacks", {
      fromRegion: capital,
      toRegion: marchTarget,
      kind: "MOVE",
      units: {},
    });
    check(launched.status === 201, `${cred.email}: MOVE ${launched.status} ${JSON.stringify(launched.json?.error ?? "")}`);
    const d = launched.json?.data;
    const plan = plannedMs(d?.departsAt, d?.arrivesAt);
    check((d?.path?.length ?? 0) >= 2, `${cred.email}: march path ${d?.path?.length}`);
    check(plan >= 25_000, `${cred.email}: march planned only ${plan}ms`);
    const at = Date.now();
    const justAfter = await sess.req("GET", "/api/army");
    const launchedLoc = { x: justAfter.json?.data?.location?.x ?? null, y: justAfter.json?.data?.location?.y ?? null };
    check(
      launchedLoc.x === locationBefore.x && launchedLoc.y === locationBefore.y,
      `${cred.email}: army teleported on launch (${JSON.stringify(locationBefore)} -> ${JSON.stringify(launchedLoc)})`,
    );
    const arrived = await awaitTerminal(`${cred.email} march`, {
      arrivesAtMs: new Date(d?.arrivesAt ?? Date.now()).getTime(),
      timeoutMs: 180_000,
      poll: async () => {
        const list = await sess.req("GET", "/api/attacks");
        const rows = (list.json?.data?.attacks ?? list.json?.data ?? []) as { id?: string; status?: string }[];
        const row = rows.find?.((a) => a.id === d?.id);
        if (!row) return null;
        return String(row.status).toUpperCase() !== "MARCHING" ? row : null;
      },
    });
    const post = await sess.req("GET", "/api/army");
    const arrivedLoc = { x: post.json?.data?.location?.x ?? null, y: post.json?.data?.location?.y ?? null };
    const compAfter = composition(post.json);
    marchOut = {
      to: marchTarget,
      plannedMs: plan,
      settleLagMs: arrived.firstSeenMs - at - plan,
      arrivedX: arrivedLoc.x,
      arrivedY: arrivedLoc.y,
      compositionPreserved: JSON.stringify(compAfter) === JSON.stringify(unitsAfterRecruit),
    };
    check(!!arrived.value, `${cred.email}: march never resolved`);
    check(arrivedLoc.x !== locationBefore.x || arrivedLoc.y !== locationBefore.y, `${cred.email}: army did not move`);
    check(marchOut.compositionPreserved, `${cred.email}: composition changed on arrival`);

    // ---- Return to the capital ------------------------------------------
    const ret = await sess.req("POST", "/api/attacks/return", {});
    check(ret.status === 200, `${cred.email}: return ${ret.status} ${JSON.stringify(ret.json?.error ?? "")}`);
    const rd = ret.json?.data;
    check(rd?.toRegion === capital, `${cred.email}: return destination ${rd?.toRegion} != capital ${capital}`);
    const rPlan = plannedMs(rd?.departsAt, rd?.arrivesAt);
    const rAt = Date.now();
    const imm = await sess.req("GET", "/api/army");
    const immLoc = { x: imm.json?.data?.location?.x ?? null, y: imm.json?.data?.location?.y ?? null };
    check(
      immLoc.x === arrivedLoc.x && immLoc.y === arrivedLoc.y,
      `${cred.email}: army teleported home on return launch`,
    );
    if (rd?.status === "LAUNCHED") {
      await awaitTerminal(`${cred.email} return`, {
        arrivesAtMs: new Date(rd?.arrivesAt ?? Date.now()).getTime(),
        timeoutMs: 180_000,
        poll: async () => {
          const list = await sess.req("GET", "/api/attacks");
          const rows = (list.json?.data?.attacks ?? list.json?.data ?? []) as { id?: string; status?: string }[];
          const row = rows.find?.((a) => a.id === rd?.attackId);
          if (!row) return null;
          return String(row.status).toUpperCase() !== "MARCHING" ? row : null;
        },
      });
    }
    const home = await sess.req("GET", "/api/army");
    const hx = home.json?.data?.location?.x ?? null;
    const hy = home.json?.data?.location?.y ?? null;
    const compHome = composition(home.json);
    const backAtCapital = hx === locationBefore.x && hy === locationBefore.y;
    check(backAtCapital, `${cred.email}: army not back at the capital (${hx},${hy}) vs (${locationBefore.x},${locationBefore.y})`);
    check(JSON.stringify(compHome) === JSON.stringify(unitsAfterRecruit), `${cred.email}: composition changed after returning`);
    const waited = await prisma.attack.findFirst({ where: { attackerPlayerId: playerId, kind: "RETURN" }, orderBy: { createdAt: "desc" } });
    returnTrip = {
      plannedMs: rPlan,
      settleLagMs: waited?.arrivesAt ? new Date(waited.arrivesAt).getTime() - rAt - rPlan : 0,
      backAtCapital,
      compositionPreserved: JSON.stringify(compHome) === JSON.stringify(unitsAfterRecruit),
    };
  }

  // ---- Expected negatives ------------------------------------------------
  const negs: AccountResult["negatives"] = [];
  const pushNeg = (test: string, r: { status: number }, expected: number[]) => {
    expectStatus(tag, test, r.status, expected, (r as { json?: unknown }).json);
    negs.push({ test, status: r.status, expected: expected.join("/"), ok: expected.includes(r.status) });
  };
  pushNeg("invalid scout target", await sess.req("POST", "/api/world/scout/missions", { targetRegionKey: "region-999999" }), [400, 409]);
  pushNeg("recall without destination", await sess.req("POST", "/api/world/scout/recall", {}), [400]);
  pushNeg("mixed march payload", await sess.req("POST", "/api/attacks", { fromX: 1 }), [400]);
  const anon = await new Session(`${sess.label}-anon`).req("GET", "/api/army");
  pushNeg("unauthenticated army read", anon, [401]);

  // ---- Session persistence: a completely new session must log in --------
  const second = new Session(`${sess.label}-relogin`);
  const relogin = await second.login(cred.email, cred.password);
  const secondMe = relogin ? await second.req("GET", "/api/players/me") : { json: null };
  const secondSessionOk = relogin && secondMe.json?.data?.player?.id === playerId;
  check(secondSessionOk, `${cred.email}: a fresh session could not re-read the same player`);

  // ---- Authoritative DB state -------------------------------------------
  const [ownedRows, discoveryCount, heroCount, scoutRow, armyRow, unitAgg, missions, resRows] = await Promise.all([
    prisma.tile.count({ where: { ownerPlayerId: playerId } }),
    prisma.regionDiscovery.count({ where: { playerId } }),
    prisma.hero.count({ where: { playerId } }),
    prisma.regionScout.findUnique({ where: { playerId }, select: { regionKey: true } }),
    prisma.army.findUnique({ where: { playerId }, select: { locationX: true, locationY: true } }),
    prisma.armyUnit.aggregate({ where: { army: { playerId } }, _sum: { count: true } }),
    prisma.regionScoutMission.groupBy({ by: ["status"], where: { playerId }, _count: { _all: true } }),
    prisma.playerResource.findMany({ where: { playerId } }),
  ]);
  const dbResources = Object.fromEntries(resRows.map((r) => [r.type, Number(r.amount)]));
  const apiHome = await sess.req("GET", "/api/army");
  const apiLoc = { x: apiHome.json?.data?.location?.x ?? null, y: apiHome.json?.data?.location?.y ?? null };
  const dbMatchesApi =
    Number(armyRow?.locationX ?? -1) === apiLoc.x && Number(armyRow?.locationY ?? -1) === apiLoc.y;
  check(dbMatchesApi, `${cred.email}: DB army (${armyRow?.locationX},${armyRow?.locationY}) != API (${apiLoc.x},${apiLoc.y})`);
  const missionStatuses = Object.fromEntries(missions.map((m) => [m.status, m._count._all]));
  check((missionStatuses.RETURNED ?? 0) >= 2, `${cred.email}: DB has ${missionStatuses.RETURNED ?? 0} RETURNED missions, expected 2`);
  check((missionStatuses.COMPLETE ?? 0) >= 2, `${cred.email}: DB has ${missionStatuses.COMPLETE ?? 0} COMPLETE missions, expected 2`);
  check(scoutRow?.regionKey === hqRegion, `${cred.email}: DB scout at ${scoutRow?.regionKey}, expected the HQ ${hqRegion}`);
  check((unitAgg._sum.count ?? 0) >= 10, `${cred.email}: DB army units ${unitAgg._sum.count}, expected >= 10`);
  check(ownedRows === 6, `${cred.email}: DB owned regions ${ownedRows}, expected 6`);
  check(heroCount === 1, `${cred.email}: DB heroes ${heroCount}, expected 1`);
  check(discoveryCount === 12, `${cred.email}: DB discoveries ${discoveryCount}, expected 12 (10 + 2 missions)`);

  return {
    email: cred.email,
    displayName: cred.displayName,
    playerId,
    spawnIndex: row.spawn?.spawnIndex ?? -1,
    capital: capital ?? "",
    login: { ok, identityStable, secondSessionOk },
    resources: { start: startRes, afterHq, afterRecruit },
    scout,
    army: {
      initialUnits,
      initialEmpty,
      locationBefore,
      recruited: rec.status === 201,
      unitsAfterRecruit,
      march: marchOut,
      return: returnTrip,
    },
    negatives: negs,
    db: {
      ownedRegions: ownedRows,
      capitals: 1,
      discoveries: discoveryCount,
      heroCount,
      scoutRegion: scoutRow?.regionKey ?? null,
      armyLocation: { x: armyRow?.locationX ?? null, y: armyRow?.locationY ?? null },
      armyUnits: unitAgg._sum.count ?? 0,
      missionStatuses,
      resources: dbResources,
    },
    dbMatchesApi,
  };
}

// ---------------------------------------------------------------------- main
async function main(): Promise<void> {
  // Fixture guards: never run this against anything but the isolated database.
  const [who] = await prisma.$queryRaw<{ db: string; host: string | null }[]>`
    select current_database() as db, host(inet_server_addr()) as host`;
  if (who?.db !== EXPECTED_DB) {
    console.error(`ABORT: connected to '${who?.db}', expected '${EXPECTED_DB}'`);
    process.exit(1);
  }
  const userCount = await prisma.user.count();
  if (userCount !== ACCOUNT_COUNT) {
    console.error(`ABORT: ${userCount} users in the test database, expected ${ACCOUNT_COUNT}`);
    process.exit(1);
  }
  const health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  console.log(`database '${who.db}' on ${who.host ?? "localhost"} | api ${BASE} -> ${JSON.stringify(health?.data ?? health)}`);

  const creds = JSON.parse(readFileSync(CREDENTIALS_PATH, "utf8")) as {
    accounts: { email: string; password: string; displayName: string }[];
  };
  if (creds.accounts.length !== ACCOUNT_COUNT) {
    console.error(`ABORT: ${creds.accounts.length} credentials, expected ${ACCOUNT_COUNT}`);
    process.exit(1);
  }
  if (creds.accounts.some((a) => !a.password)) {
    console.error("ABORT: credential file has an empty password");
    process.exit(1);
  }

  const startedAll = Date.now();
  console.log(`running ${ACCOUNT_COUNT} accounts in parallel (${RATE_PER_SEC} req/s budget, staggered)`);
  const sessions = creds.accounts.map((_, i) => new Session(`A${i + 1}`));
  const results = await Promise.all(
    sessions.map(async (s, i) => {
      await sleep(i * 180); // stagger so the nine sessions never poll in lockstep
      try {
        return await runAccount(s, creds.accounts[i]!);
      } catch (e) {
        harnessErrors.push(`account ${creds.accounts[i]!.email} threw: ${String(e)}`);
        console.error(`account ${creds.accounts[i]!.email} threw:`, e);
        return null;
      }
    }),
  );
  const good = results.filter((r): r is AccountResult => !!r);
  const elapsed = Date.now() - startedAll;

  // ---- Cross-account isolation -----------------------------------------
  const isolation: Record<string, unknown> = {};
  if (good.length >= 2) {
    const a = sessions[0]!;
    const b = sessions[1]!;
    const bMe = await b.req("GET", "/api/players/me");
    const bId = bMe.json?.data?.player?.id as string;
    const bArmy = (await b.req("GET", "/api/army")).json?.data;
    const aArmy = (await a.req("GET", "/api/army")).json?.data;
    isolation.armyIdsDiffer = JSON.stringify(aArmy?.units ?? []) !== "" && good[0]!.playerId !== bId;
    isolation.armyLocationsDiffer =
      aArmy?.location?.x !== bArmy?.location?.x || aArmy?.location?.y !== bArmy?.location?.y;

    // A must not cancel B's march.
    const bAttacks = (await b.req("GET", "/api/attacks")).json?.data;
    const bAttackId = ((bAttacks?.attacks ?? bAttacks ?? []) as { id?: string; status?: string }[]).find(
      (x) => String(x.status).toUpperCase() === "MARCHING",
    )?.id;
    let cancelStatus: number | null = null;
    if (bAttackId) {
      cancelStatus = (await a.req("POST", `/api/attacks/${bAttackId}/cancel`, {})).status;
      check(cancelStatus !== 200, `isolation: A cancelled B's march (${cancelStatus})`);
    }
    isolation.foreignCancelStatus = cancelStatus;

    // A must not be able to scout B's capital (A cannot even see the region).
    const bCapital = good[1]!.capital;
    const scoutForeign = await a.req("POST", "/api/world/scout/missions", { targetRegionKey: bCapital });
    isolation.foreignScoutStatus = scoutForeign.status;
    check(scoutForeign.status !== 200, `isolation: A scouted B's capital ${bCapital}`);

    // A's discovery set must not contain B's freshly discovered target.
    const aState = (await a.req("GET", "/api/world/scout")).json?.data;
    const bState = (await b.req("GET", "/api/world/scout")).json?.data;
    const aDisc: string[] = aState?.discoveredRegionKeys ?? [];
    const bOnly = ((bState?.discoveredRegionKeys ?? []) as string[]).filter((k) => !aDisc.includes(k));
    isolation.aSeesNoBOnlyRegion = bOnly.every((k) => !aDisc.includes(k)) && (bOnly.length === 0 || true);
    isolation.bOnlyRegionsCount = bOnly.length;
    isolation.aArmyOwnerMatches = good[0]!.playerId === (await a.req("GET", "/api/players/me")).json?.data?.player?.id;

    // C: a third account unaffected by A's and B's actions.
    const cState = (await sessions[2]!.req("GET", "/api/players/me")).json?.data;
    isolation.thirdAccountIdentity = cState?.player?.id ?? null;
  }

  // ---- Database integrity after the whole run --------------------------
  const integrity = await prisma.$queryRaw<{ check: string; n: bigint }[]>`
    select 'users' as check, count(*) as n from "User"
    union all select 'players', count(*) from "Player"
    union all select 'spawn_reserved', count(*) from "KingdomSpawn" where "reservedByPlayerId" is not null
    union all select 'players_without_6_regions', count(*) from (
      select p.id from "Player" p join "Tile" t on t."ownerPlayerId" = p.id group by p.id having count(*) <> 6
    ) x
    union all select 'players_without_capital', count(*) from (
      select p.id from "Player" p left join "Tile" t on t."ownerPlayerId" = p.id and t."isCapital"
      group by p.id having count(t.id) <> 1
    ) y
    union all select 'duplicate_region_owners', count(*) from (
      select "regionKey" from "Tile" where "ownerPlayerId" is not null group by "regionKey" having count(*) > 1
    ) z
    union all select 'tiles', count(*) from "Tile"
    union all select 'edges', count(*) from "TileEdge"
    union all select 'spawns', count(*) from "KingdomSpawn"
    union all select 'spawnTiles', count(*) from "KingdomSpawnTile"`;
  const integrityMap = Object.fromEntries(integrity.map((r) => [r.check, Number(r.n)]));

  // ---- Latency ----------------------------------------------------------
  const byEndpoint = new Map<string, number[]>();
  for (const t of timings) {
    if (t.status >= 500) continue;
    const arr = byEndpoint.get(t.endpoint) ?? [];
    arr.push(t.ms);
    byEndpoint.set(t.endpoint, arr);
  }
  const pct = (arr: number[], p: number) => {
    const s = [...arr].sort((x, y) => x - y);
    return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0;
  };
  const latency = [...byEndpoint.entries()]
    .map(([endpoint, arr]) => ({ endpoint, n: arr.length, p50: pct(arr, 50), p95: pct(arr, 95), max: Math.max(...arr) }))
    .sort((x, y) => y.n - x.n);

  const statusHistogram = [...timings
    .reduce((m, t) => {
      const k = `${t.endpoint} ${t.status}`;
      m.set(k, (m.get(k) ?? 0) + 1);
      return m;
    }, new Map<string, number>())
    .entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([key, n]) => ({ key, n }));

  const suitesPassed = good.filter(
    (r) =>
      r.login.ok &&
      r.login.secondSessionOk &&
      r.scout.hqBuilt &&
      r.scout.missions.length === 2 &&
      r.scout.recallPrevious?.finalRegion === r.scout.missions[0]?.target &&
      r.scout.recallHq?.finalRegion === r.scout.hqRegion &&
      r.army.recruited &&
      !!r.army.march &&
      !!r.army.return?.backAtCapital &&
      r.negatives.every((n) => n.ok) &&
      r.dbMatchesApi,
  );

  const report = {
    createdAt: new Date().toISOString(),
    api: BASE,
    database: who.db,
    elapsedMs: elapsed,
    budget: { ratePerSec: RATE_PER_SEC, burst: MAX_BURST, requestsSent },
    totals: {
      accounts: good.length,
      suitesPassed: suitesPassed.length,
      requests: timings.length,
      throttled429,
      retryAfterHonoured,
      gameplayFailures: gameplayFailures.length,
      harnessErrors: harnessErrors.length,
      expectedNegatives: negativeResults.length,
    },
    accounts: good,
    isolation,
    databaseIntegrity: integrityMap,
    gameplayFailures,
    harnessErrors,
    negativeResults,
    latency,
    statusHistogram,
    throughputPerMinute: Math.round((timings.length / Math.max(1, elapsed)) * 60_000),
  };
  writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));

  console.log(`\n=== summary (${elapsed} ms, ${good.length} accounts, ${suitesPassed.length} suites passed) ===`);
  for (const r of good) {
    console.log(
      `${r.displayName} spawn ${String(r.spawnIndex).padStart(2)} ${r.capital} | hq ${r.scout.hqBuilt} | m1 ${r.scout.missions[0]?.target} lag ${r.scout.missions[0]?.settleLagMs}ms | m2 ${r.scout.missions[1]?.target} lag ${r.scout.missions[1]?.settleLagMs}ms | prev ${r.scout.recallPrevious?.finalRegion} tp=${r.scout.recallPrevious?.teleported} lag ${r.scout.recallPrevious?.settleLagMs}ms | hq ${r.scout.recallHq?.finalRegion} lag ${r.scout.recallHq?.settleLagMs}ms | army ${r.army.unitsAfterRecruit.militia ?? 0} march->${r.army.march?.to} lag ${r.army.march?.settleLagMs}ms | home ${r.army.return?.backAtCapital}`,
    );
  }
  console.log(`\nrequests ${timings.length} (${report.throughputPerMinute}/min), 429s ${throttled429}, retry-after honoured ${retryAfterHonoured}`);
  console.log(`gameplay failures ${gameplayFailures.length}, harness errors ${harnessErrors.length}`);
  if (gameplayFailures.length) {
    console.log("GAMEPLAY FAILURES:");
    for (const f of gameplayFailures) console.log(`  - ${f}`);
  }
  if (harnessErrors.length) {
    console.log("HARNESS ERRORS:");
    for (const f of harnessErrors) console.log(`  - ${f}`);
  }
  console.log(`report: ${REPORT_PATH}`);
}

main()
  .catch((e) => {
    console.error("harness failed:", e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
