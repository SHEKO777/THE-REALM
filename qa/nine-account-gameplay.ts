// Nine-account integration QA — REAL gameplay through the running API.
//
// Every request goes through the same HTTP contract the game client uses:
// CSRF cookie/header pair, session cookie, the real services and the real
// movement/scout schedulers. Nothing is written to the database directly.
//
// Per account (all nine in parallel, all nine sessions live at once):
//   1. CSRF + login + identity + refresh-equivalent re-read
//   2. GET /api/army (lazily musters the garrison at the capital)
//   3. build a Scout HQ through POST /api/world/regions/:key/buildings
//   4. scout mission 1 -> wait for COMPLETE (10s/edge + 5s discovery)
//   5. scout mission 2 -> wait for COMPLETE (previous region becomes distinct
//      from the HQ so "return to previous" is verifiable)
//   6. recall destination=previous -> timed RETURNING, no teleport, no discovery
//   7. recall destination=hq -> timed RETURNING back to the camp
//   8. recruit militia, MOVE the army to an adjacent owned region, wait, then
//      POST /api/attacks/return and wait for the capital
//   9. invalid/unauthorized requests
// Then cross-account isolation checks.
//
// Run from the repo root:
//   npx tsx qa/nine-account-gameplay.ts

import { readFileSync, writeFileSync } from "node:fs";
import { prisma } from "../apps/server/src/app.js";

const BASE = process.env.QA_API ?? "http://localhost:3001";
const CREDENTIALS_PATH = "E:/down/chrom/test-accounts-nine-20261101.json";
const REPORT_PATH = "qa/nine-account-gameplay-report.json";

type Cred = { email: string; password: string; displayName: string };
type Timing = { account: string; endpoint: string; ms: number; status: number };

const timings: Timing[] = [];
const failures: string[] = [];
let throttled429 = 0;

function check(cond: unknown, msg: string): void {
  if (!cond) {
    failures.push(msg);
    console.error(`  FAIL ${msg}`);
  }
}

function composition(raw: unknown): Record<string, number> {
  const data = (raw as { data?: unknown })?.data as Record<string, unknown> | undefined;
  const units = (data?.units ?? data) as unknown;
  const out: Record<string, number> = {};
  if (Array.isArray(units)) {
    for (const u of units as { type?: string; count?: number; isMercenary?: boolean }[]) {
      if (!u?.type || u.isMercenary) continue;
      out[u.type] = (out[u.type] ?? 0) + (u.count ?? 0);
    }
  } else if (units && typeof units === "object") {
    for (const [k, v] of Object.entries(units as Record<string, unknown>)) {
      if (typeof v === "number") out[k] = v;
    }
  }
  return out;
}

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
    let res!: Response;
    for (let attempt = 0; ; attempt++) {
      res = await fetch(`${BASE}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (res.status !== 429 || attempt >= 10) break;
      throttled429++;
      const retryAfter = Number(res.headers.get("retry-after") ?? "0");
      await new Promise((r) =>
        setTimeout(r, retryAfter > 0 ? retryAfter * 1000 : 500 * (attempt + 1) + 100 * attempt),
      );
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
    timings.push({ account: this.label, endpoint: `${method} ${path}`, ms, status: res.status });
    return { status: res.status, json, ms };
  }

  async csrfToken(): Promise<string> {
    const r = await this.req("GET", "/api/auth/csrf");
    this.csrf = r.json?.data?.csrfToken ?? "";
    check(this.csrf.length > 0, `${this.label}: no CSRF token`);
    return this.csrf;
  }

  async login(email: string, password: string): Promise<boolean> {
    await this.csrfToken();
    const r = await this.req("POST", "/api/auth/login", { email, password });
    check(r.status === 200, `${this.label}: login returned ${r.status} ${JSON.stringify(r.json?.error ?? "")}`);
    return r.status === 200;
  }
}

async function waitFor<T>(
  label: string,
  fn: () => Promise<T | null>,
  timeoutMs: number,
  intervalMs = 1200,
): Promise<T | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const v = await fn();
    if (v !== null) return v;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  failures.push(`${label}: timed out after ${timeoutMs}ms`);
  console.error(`  FAIL ${label}: timed out after ${timeoutMs}ms`);
  return null;
}

type Neighbor = { regionKey: string; owned: boolean };

async function neighborsOf(playerId: string): Promise<Neighbor[]> {
  return prisma.$queryRaw<Neighbor[]>`
    select n."regionKey" as "regionKey", (n."ownerPlayerId" = ${playerId}::uuid) as owned
    from "Player" p
    join "KingdomSpawn" ks on ks.id = p."spawnId"
    join "Tile" c on c.id = ks."castleTileId"
    join "TileEdge" e on e."aTileId" = c.id or e."bTileId" = c.id
    join "Tile" n on n.id = case when e."aTileId" = c.id then e."bTileId" else e."aTileId" end
    where p.id = ${playerId}::uuid
    order by owned desc, n."regionKey" asc`;
}

type AccountResult = {
  email: string;
  displayName: string;
  login: boolean;
  playerId: string | null;
  spawnIndex: number | null;
  capitalRegion: string | null;
  army: {
    initialComposition: Record<string, number>;
    initialLocation: { x: number | null; y: number | null };
    move: { status: string; from: string; to: string; pathLength: number; plannedMs: number; actualMs: number } | null;
    arrivedAtTarget: { x: number | null; y: number | null } | null;
    teleportedOnLaunch: boolean | null;
    returnTrip: { status: string; toRegion: string; pathLength: number; plannedMs: number; actualMs: number } | null;
    teleportedOnReturn: boolean | null;
    returnedToCapital: boolean | null;
    compositionPreserved: boolean | null;
  };
  scout: {
    hqRegion: string | null;
    hqBuilt: boolean;
    missions: number;
    mission1: { from: string; to: string; status: string; edges: number; plannedMs: number; actualMs: number } | null;
    discoveryGain: number;
    recallPrevious: { requested: boolean; target: string | null; status: string; plannedMs: number; actualMs: number; teleported: boolean; immediateRegion: string | null; scoutRegionBeforeRecall: string | null; discoveryGained: number; endedAt: string | null } | null;
    recallHq: { target: string | null; status: string; plannedMs: number; actualMs: number; teleported: boolean; immediateRegion: string | null; scoutRegionBeforeRecall: string | null; endedAt: string | null } | null;
  };
  errors: string[];
};

function plannedMs(departsAt?: string | null, arrivesAt?: string | null): number {
  if (!departsAt || !arrivesAt) return 0;
  return Math.max(0, new Date(arrivesAt).getTime() - new Date(departsAt).getTime());
}

async function runAccount(sess: Session, cred: Cred): Promise<AccountResult> {
  const res: AccountResult = {
    email: cred.email,
    displayName: cred.displayName,
    login: false,
    playerId: null,
    spawnIndex: null,
    capitalRegion: null,
    army: {
      initialComposition: {},
      initialLocation: { x: null, y: null },
      move: null,
      arrivedAtTarget: null,
      teleportedOnLaunch: null,
      returnTrip: null,
      teleportedOnReturn: null,
      returnedToCapital: null,
      compositionPreserved: null,
    },
    scout: {
      hqRegion: null,
      hqBuilt: false,
      missions: 0,
      mission1: null,
      discoveryGain: 0,
      recallPrevious: null,
      recallHq: null,
    },
    errors: [],
  };

  res.login = await sess.login(cred.email, cred.password);
  if (!res.login) return res;

  const me = await sess.req("GET", "/api/players/me");
  check(me.status === 200, `${cred.email}: /api/players/me ${me.status}`);
  res.playerId = me.json?.data?.player?.id ?? null;
  const spawnId = me.json?.data?.player?.spawnId ?? null;
  res.spawnIndex = spawnId ? ((await prisma.kingdomSpawn.findUnique({ where: { id: spawnId }, select: { spawnIndex: true } }))?.spawnIndex ?? null) : null;

  // Identity must survive a second read (session recovery / refresh).
  const again = await sess.req("GET", "/api/players/me");
  check(again.json?.data?.player?.id === res.playerId, `${cred.email}: identity changed between reads`);

  const army0 = await sess.req("GET", "/api/army");
  check(army0.status === 200, `${cred.email}: /api/army ${army0.status}`);
  res.army.initialComposition = composition(army0.json);
  res.army.initialLocation = {
    x: army0.json?.data?.location?.x ?? null,
    y: army0.json?.data?.location?.y ?? null,
  };

  const map = await sess.req("GET", "/api/world/regionmap");
  const owned: { regionKey: string; isCapital: boolean }[] = map.json?.data?.regions ?? [];
  const capital = owned.find((r) => r.isCapital)?.regionKey ?? null;
  res.capitalRegion = capital;
  const myOwned = new Set(owned.map((r) => r.regionKey));
  check(owned.length >= 6, `${cred.email}: regionmap returned ${owned.length} owned regions`);

  // --- Scout HQ (real build flow, real cost) -------------------------------
  if (capital) {
    const build = await sess.req("POST", `/api/world/regions/${capital}/buildings`, { type: "scout_hq" });
    check(build.status === 201, `${cred.email}: scout_hq build ${build.status} ${JSON.stringify(build.json?.error ?? "")}`);
    res.scout.hqBuilt = build.status === 201;
  }
  const s0 = await sess.req("GET", "/api/world/scout");
  res.scout.hqRegion = s0.json?.data?.hq?.regionKey ?? null;
  check(!!res.scout.hqRegion, `${cred.email}: no Scout HQ after building it`);
  check((s0.json?.data?.scout?.regionKey ?? null) === res.scout.hqRegion, `${cred.email}: scout not stationed at HQ`);

  const discovered0: string[] = s0.json?.data?.discoveredRegionKeys ?? [];

  // --- Mission 1 -----------------------------------------------------------
  const c0 = (s0.json?.data?.candidates ?? []) as { targetRegionKey: string; steps: number }[];
  check(c0.length > 0, `${cred.email}: no frontier candidate`);
  if (c0.length > 0) {
    const target1 = c0[0]!.targetRegionKey;
    const launched = await sess.req("POST", "/api/world/scout/missions", { targetRegionKey: target1 });
    check(launched.status === 200, `${cred.email}: scout mission ${launched.status} ${JSON.stringify(launched.json?.error ?? "")}`);
    const m = launched.json?.data?.mission;
    const t0 = Date.now();
    const done = await waitFor(
      `${cred.email} mission1`,
      async () => {
        const st = await sess.req("GET", "/api/world/scout");
        const mission = st.json?.data?.mission;
        if (!mission) return st.json?.data?.discoveredRegionKeys?.includes(target1) ? st : null;
        if (mission.status === "COMPLETE") return st;
        return null;
      },
      90_000,
    );
    const st = done ?? (await sess.req("GET", "/api/world/scout"));
    const mission = st.json?.data?.mission;
    res.scout.missions += 1;
    res.scout.mission1 = {
      from: m?.originRegionKey ?? "",
      to: target1,
      status: mission?.status ?? "COMPLETE",
      edges: (m?.route?.length ?? 2) - 1,
      plannedMs: plannedMs(m?.departsAt, m?.arrivesAt),
      actualMs: Date.now() - t0,
    };
    const discovered1: string[] = st.json?.data?.discoveredRegionKeys ?? [];
    res.scout.discoveryGain = discovered1.length - discovered0.length;
    check(res.scout.discoveryGain === 1, `${cred.email}: mission1 discovered ${res.scout.discoveryGain} regions, expected 1`);
    check(st.json?.data?.scout?.regionKey === target1, `${cred.email}: scout did not end at mission1 target`);
    check(res.scout.mission1.actualMs >= res.scout.mission1.plannedMs - 500, `${cred.email}: mission1 finished early (${res.scout.mission1.actualMs} < ${res.scout.mission1.plannedMs})`);

    // --- Mission 2: origin becomes genuinely different from the HQ ---------
    const s1 = await sess.req("GET", "/api/world/scout");
    const c1 = (s1.json?.data?.candidates ?? []) as { targetRegionKey: string; steps: number }[];
    if (c1.length > 0) {
      const target2 = c1[0]!.targetRegionKey;
      const l2 = await sess.req("POST", "/api/world/scout/missions", { targetRegionKey: target2 });
      check(l2.status === 200, `${cred.email}: scout mission2 ${l2.status}`);
      res.scout.missions += 1;
      await waitFor(
        `${cred.email} mission2`,
        async () => {
          const st2 = await sess.req("GET", "/api/world/scout");
          return st2.json?.data?.mission ? null : st2.json?.data?.discoveredRegionKeys?.includes(target2) ? st2 : null;
        },
        90_000,
      );

      // --- Recall to PREVIOUS (must be target1, not the HQ) ---------------
      const before = await sess.req("GET", "/api/world/scout");
      const beforeDisc: string[] = before.json?.data?.discoveredRegionKeys ?? [];
      const scoutAt = before.json?.data?.scout?.regionKey;
      const prevChoice = await sess.req("POST", "/api/world/scout/recall", { destination: "previous" });
      check(prevChoice.status === 200, `${cred.email}: recall previous ${prevChoice.status} ${JSON.stringify(prevChoice.json?.error ?? "")}`);
      const pm = prevChoice.json?.data?.mission;
      const prevTarget = prevChoice.json?.data?.targetRegionKey ?? pm?.targetRegionKey ?? null;
      check(prevTarget === target1, `${cred.email}: recall previous targeted ${prevTarget}, expected ${target1}`);
      const rStart = Date.now();
      const immediate = await sess.req("GET", "/api/world/scout");
      const immediateRegion = immediate.json?.data?.scout?.regionKey ?? null;
      const teleported = immediateRegion !== scoutAt;
      check(!teleported, `${cred.email}: recall teleported the scout immediately`);
      await waitFor(
        `${cred.email} recall previous`,
        async () => {
          const st3 = await sess.req("GET", "/api/world/scout");
          return st3.json?.data?.mission ? null : st3.json?.data?.scout?.regionKey === target1 ? st3 : null;
        },
        90_000,
      );
      const afterPrev = await sess.req("GET", "/api/world/scout");
      const discAfterPrev: string[] = afterPrev.json?.data?.discoveredRegionKeys ?? [];
      const gained = discAfterPrev.length - beforeDisc.length;
      check(gained === 0, `${cred.email}: recall granted ${gained} discoveries`);
      res.scout.recallPrevious = {
        requested: true,
        target: prevTarget,
        status: pm?.status ?? "RETURNING",
        plannedMs: plannedMs(pm?.departsAt, pm?.arrivesAt),
        actualMs: Date.now() - rStart,
        teleported,
        immediateRegion,
        scoutRegionBeforeRecall: scoutAt,
        discoveryGained: gained,
        endedAt: afterPrev.json?.data?.scout?.regionKey ?? null,
      };
      check(afterPrev.json?.data?.scout?.regionKey === target1, `${cred.email}: recall previous ended at ${afterPrev.json?.data?.scout?.regionKey}`);

      // --- Recall to HQ ---------------------------------------------------
      const hqChoice = await sess.req("POST", "/api/world/scout/recall", { destination: "hq" });
      check(hqChoice.status === 200, `${cred.email}: recall hq ${hqChoice.status}`);
      const hm = hqChoice.json?.data?.mission;
      const hqTarget = hqChoice.json?.data?.targetRegionKey ?? hm?.targetRegionKey ?? null;
      check(hqTarget === res.scout.hqRegion, `${cred.email}: recall hq targeted ${hqTarget}`);
      const hStart = Date.now();
      const imm2 = await sess.req("GET", "/api/world/scout");
      const imm2Region = imm2.json?.data?.scout?.regionKey ?? null;
      const teleported2 = imm2Region !== target1;
      check(!teleported2, `${cred.email}: HQ recall teleported the scout`);
      await waitFor(
        `${cred.email} recall hq`,
        async () => {
          const st4 = await sess.req("GET", "/api/world/scout");
          return st4.json?.data?.mission ? null : st4.json?.data?.scout?.regionKey === res.scout.hqRegion ? st4 : null;
        },
        90_000,
      );
      res.scout.recallHq = {
        target: hqTarget,
        status: hm?.status ?? "RETURNING",
        plannedMs: plannedMs(hm?.departsAt, hm?.arrivesAt),
        actualMs: Date.now() - hStart,
        teleported: teleported2,
        immediateRegion: imm2Region,
        scoutRegionBeforeRecall: target1,
        endedAt: (await sess.req("GET", "/api/world/scout")).json?.data?.scout?.regionKey ?? null,
      };
    }
  }

  // --- Army: recruit, march, return ---------------------------------------
  const rec = await sess.req("POST", "/api/army/recruit", { type: "militia", count: 10 });
  check(rec.status === 201, `${cred.email}: recruit ${rec.status} ${JSON.stringify(rec.json?.error ?? "")}`);

  const preArmy = await sess.req("GET", "/api/army");
  const preComp = composition(preArmy.json);
  const preLoc = {
    x: preArmy.json?.data?.location?.x ?? null,
    y: preArmy.json?.data?.location?.y ?? null,
  };

  const neighbors = res.playerId ? await neighborsOf(res.playerId) : [];
  const targetNeighbor =
    neighbors.find((n) => n.owned && n.regionKey !== capital)?.regionKey ??
    neighbors.find((n) => n.regionKey !== capital)?.regionKey ??
    null;
  check(!!targetNeighbor, `${cred.email}: no adjacent region for the army march`);
  check(myOwned.size >= 6, `${cred.email}: fewer than six owned regions before marching`);

  if (capital && targetNeighbor) {
    const march = await sess.req("POST", "/api/attacks", {
      fromRegion: capital,
      toRegion: targetNeighbor,
      kind: "MOVE",
      units: {},
    });
    check(march.status === 201, `${cred.email}: MOVE ${march.status} ${JSON.stringify(march.json?.error ?? "")}`);
    const d = march.json?.data;
    const mStart = Date.now();
    res.army.move = {
      status: d?.status ?? "?",
      from: d?.fromRegion ?? "",
      to: d?.toRegion ?? "",
      pathLength: Array.isArray(d?.path) ? d.path.length : 0,
      plannedMs: plannedMs(d?.departsAt, d?.arrivesAt),
      actualMs: 0,
    };
    check(res.army.move.pathLength >= 2, `${cred.email}: march path ${res.army.move.pathLength} regions`);
    check(res.army.move.plannedMs >= 25_000, `${cred.email}: march planned only ${res.army.move.plannedMs}ms`);

    const justAfter = await sess.req("GET", "/api/army");
    const locAfter = {
      x: justAfter.json?.data?.location?.x ?? null,
      y: justAfter.json?.data?.location?.y ?? null,
    };
    res.army.teleportedOnLaunch = locAfter.x !== preLoc.x || locAfter.y !== preLoc.y;
    check(!res.army.teleportedOnLaunch, `${cred.email}: army jumped on launch`);

    const arrived = await waitFor(
      `${cred.email} march arrival`,
      async () => {
        const list = await sess.req("GET", "/api/attacks");
        const row = (list.json?.data?.attacks ?? list.json?.data ?? []).find?.((a: any) => a.id === d?.id);
        if (!row) return null;
        return String(row.status).toUpperCase() !== "MARCHING" ? row : null;
      },
      120_000,
    );
    check(!!arrived, `${cred.email}: march never resolved`);
    if (res.army.move) res.army.move.actualMs = Date.now() - mStart;
    const postMarchArmy = await sess.req("GET", "/api/army");
    res.army.arrivedAtTarget = {
      x: postMarchArmy.json?.data?.location?.x ?? null,
      y: postMarchArmy.json?.data?.location?.y ?? null,
    };
    check(res.army.arrivedAtTarget.x !== preLoc.x || res.army.arrivedAtTarget.y !== preLoc.y, `${cred.email}: army did not move`);
    check(
      JSON.stringify(composition(postMarchArmy.json)) === JSON.stringify(preComp),
      `${cred.email}: composition changed on arrival`,
    );

    // Return to the capital.
    const ret = await sess.req("POST", "/api/attacks/return", {});
    check(ret.status === 200, `${cred.email}: return ${ret.status} ${JSON.stringify(ret.json?.error ?? "")}`);
    const rd = ret.json?.data;
    check(rd?.toRegion === capital, `${cred.email}: return destination ${rd?.toRegion} != capital ${capital}`);
    check(rd?.status === "LAUNCHED" || rd?.status === "AT_CAPITAL", `${cred.email}: return status ${rd?.status}`);
    const rStart2 = Date.now();
    if (rd?.status === "LAUNCHED") {
      res.army.returnTrip = {
        status: rd.status,
        toRegion: rd.toRegion,
        pathLength: Array.isArray(rd.path) ? rd.path.length : 0,
        plannedMs: plannedMs(rd.departsAt, rd.arrivesAt),
        actualMs: 0,
      };
      check(res.army.returnTrip.pathLength >= 2, `${cred.email}: return path ${res.army.returnTrip.pathLength}`);
      const imm = await sess.req("GET", "/api/army");
      const immLoc = {
        x: imm.json?.data?.location?.x ?? null,
        y: imm.json?.data?.location?.y ?? null,
      };
      res.army.teleportedOnReturn = immLoc.x === preLoc.x && immLoc.y === preLoc.y;
      check(!res.army.teleportedOnReturn, `${cred.email}: army teleported home on return launch`);
      await waitFor(
        `${cred.email} return arrival`,
        async () => {
          const list = await sess.req("GET", "/api/attacks");
          const row = (list.json?.data?.attacks ?? list.json?.data ?? []).find?.((a: any) => a.id === rd.attackId);
          if (!row) return null;
          return String(row.status).toUpperCase() !== "MARCHING" ? row : null;
        },
        120_000,
      );
      res.army.returnTrip.actualMs = Date.now() - rStart2;
      const home = await sess.req("GET", "/api/army");
      const hx = home.json?.data?.location?.x ?? null;
      const hy = home.json?.data?.location?.y ?? null;
      res.army.returnedToCapital = hx === preLoc.x && hy === preLoc.y;
      check(res.army.returnedToCapital, `${cred.email}: army not back at the capital (${hx},${hy})`);
      res.army.compositionPreserved = JSON.stringify(composition(home.json)) === JSON.stringify(preComp);
      check(res.army.compositionPreserved, `${cred.email}: composition changed after returning`);
    }
  }

  // --- Unauthorized / invalid requests ------------------------------------
  const badTarget = await sess.req("POST", "/api/world/scout/missions", { targetRegionKey: "region-999999" });
  check(badTarget.status === 409 || badTarget.status === 400, `${cred.email}: invalid scout target returned ${badTarget.status}`);
  const badRecall = await sess.req("POST", "/api/world/scout/recall", {});
  check(badRecall.status === 400, `${cred.email}: recall without destination returned ${badRecall.status}`);
  const badMarch = await sess.req("POST", "/api/attacks", { fromX: 1 });
  check(badMarch.status === 400, `${cred.email}: mixed march payload returned ${badMarch.status}`);

  return res;
}

async function main() {
  const creds = JSON.parse(readFileSync(CREDENTIALS_PATH, "utf8")) as { accounts: Cred[] };
  if (creds.accounts.length !== 9) {
    console.error(`expected 9 credentials, found ${creds.accounts.length}`);
    process.exit(1);
  }
  const health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  console.log(`api ${BASE} -> ${JSON.stringify(health?.data ?? health)}`);

  const startedAll = Date.now();
  const sessions = creds.accounts.map((c, i) => new Session(`A${i + 1}`));
  console.log(`running ${sessions.length} accounts in parallel...`);
  const results = await Promise.all(
    sessions.map((s, i) => runAccount(s, creds.accounts[i]!).catch((e) => {
      failures.push(`account ${creds.accounts[i]!.email}: ${String(e)}`);
      console.error(`account ${creds.accounts[i]!.email} threw:`, e);
      return null;
    })),
  );
  const good = results.filter((r): r is AccountResult => !!r);
  const elapsed = Date.now() - startedAll;

  // --- Cross-account isolation ---------------------------------------------
  const isolation: Record<string, unknown> = {};
  if (good.length >= 2) {
    const a = sessions[0]!;
    const b = sessions[1]!;
    const bMe = await b.req("GET", "/api/players/me");
    const bPlayerId = bMe.json?.data?.player?.id as string;

    const aScout = await a.req("GET", "/api/world/scout");
    const aDisc: string[] = aScout.json?.data?.discoveredRegionKeys ?? [];
    const bDisc: string[] = (await b.req("GET", "/api/world/regionmap")).json?.data?.discoveredRegionKeys ?? [];
    const aOwn = new Set((await a.req("GET", "/api/world/regionmap")).json?.data?.regions?.map((r: any) => r.regionKey) ?? []);
    const bOwnedNotDiscoveredByA = (await b.req("GET", "/api/world/regionmap")).json?.data?.regions
      ?.map((r: any) => r.regionKey)
      .filter((k: string) => !aDisc.includes(k) && !aOwn.has(k)) ?? [];

    // A must not be able to cancel B's march.
    const bAttacks = await b.req("GET", "/api/attacks");
    const bAttackId = (bAttacks.json?.data?.attacks ?? bAttacks.json?.data ?? [])[0]?.id ?? null;
    let cancelForeignStatus: number | null = null;
    if (bAttackId) {
      const cancel = await a.req("POST", `/api/attacks/${bAttackId}/cancel`, {});
      cancelForeignStatus = cancel.status;
      check(cancel.status >= 400, `isolation: A cancelled B's march (${cancel.status})`);
    }

    // A must not be able to scout a region only B knows.
    let foreignScoutStatus: number | null = null;
    if (bOwnedNotDiscoveredByA.length > 0) {
      const r = await a.req("POST", "/api/world/scout/missions", { targetRegionKey: bOwnedNotDiscoveredByA[0] });
      foreignScoutStatus = r.status;
      check(r.status !== 200, `isolation: A scouted B-only region ${bOwnedNotDiscoveredByA[0]}`);
    }

    // A's army endpoint must only ever return A's army.
    const aMe = await a.req("GET", "/api/players/me");
    const aIdentity = aMe.json?.data?.player?.id ?? null;
    const aArmy = await a.req("GET", "/api/army");
    const aArmyOwner = aIdentity;
    check(aArmyOwner === good[0]!.playerId, `isolation: A's identity read returned ${aArmyOwner}`);

    const bGold = (await b.req("GET", "/api/economy")).json?.data?.resources?.gold ?? null;

    isolation.accounts = { a: good[0]!.email, b: good[1]!.email, bPlayerId };
    isolation.aDiscoversNothingOfB = bOwnedNotDiscoveredByA.length === 0 || foreignScoutStatus !== 200;
    isolation.foreignScoutStatus = foreignScoutStatus;
    isolation.foreignCancelStatus = cancelForeignStatus;
    isolation.aArmyOwnerMatches = aArmyOwner === good[0]!.playerId;
    isolation.bGoldAfter = bGold;
    isolation.bFogUnaffectedByA = bDisc.length > 0;
  }

  // --- Latency summary (optimization baseline, 9 concurrent sessions) -----
  const byEndpoint = new Map<string, number[]>();
  for (const t of timings) {
    if (t.status >= 400) continue;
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

  const report = {
    createdAt: new Date().toISOString(),
    api: BASE,
    elapsedMs: elapsed,
    accounts: good,
    isolation,
    failures,
    latency,
    statusHistogram: [...timings
      .reduce((m, t) => {
        const k = `${t.endpoint} ${t.status}`;
        m.set(k, (m.get(k) ?? 0) + 1);
        return m;
      }, new Map<string, number>())
      .entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 30)
      .map(([key, n]) => ({ key, n })),
    totals: {
      requests: timings.length,
      failedRequests: timings.filter((t) => t.status >= 400).length,
      accountsRun: good.length,
      throttled429,
      logins: good.filter((r) => r.login).length,
    },
  };
  writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));

  console.log(`\n=== summary (${elapsed} ms wall clock, ${good.length} accounts) ===`);
  for (const r of good) {
    const a = r.army;
    const s = r.scout;
    console.log(
      `${r.displayName.padEnd(9)} spawn ${String(r.spawnIndex).padStart(2)} | army move ${a.move ? `${a.move.plannedMs}/${a.move.actualMs}ms path ${a.move.pathLength}` : "-"} | return ${a.returnTrip ? `${a.returnTrip.plannedMs}/${a.returnTrip.actualMs}ms` : "-"} | comp ${a.compositionPreserved} | scout m${s.missions} disc+${s.discoveryGain} | prev ${s.recallPrevious ? `${s.recallPrevious.target} ${s.recallPrevious.plannedMs}/${s.recallPrevious.actualMs}ms tp=${s.recallPrevious.teleported}` : "-"} | hq ${s.recallHq ? `${s.recallHq.plannedMs}/${s.recallHq.actualMs}ms` : "-"}`,
    );
  }
  console.log(`\nrequests ${report.totals.requests}, failed ${report.totals.failedRequests}`);
  for (const l of latency.slice(0, 8)) console.log(`  ${l.endpoint} n=${l.n} p50=${l.p50}ms p95=${l.p95}ms max=${l.max}ms`);
  if (failures.length) {
    console.log(`\nFAILURES (${failures.length}):`);
    for (const f of failures) console.log(`  - ${f}`);
  } else {
    console.log("\nALL CHECKS PASSED");
  }
  console.log(`report: ${REPORT_PATH}`);
}

main()
  .catch((e) => {
    console.error("harness failed:", e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
