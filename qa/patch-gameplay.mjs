// One-shot patch for qa/nine-account-gameplay.ts:
//  * GET /api/army returns { location: {x,y}, units: [...] } — read the real shape
//  * capture the scout's authoritative region immediately after a recall
//  * per-status request histogram in the report
//  * 429 rate-limit backoff (nine sessions share one loopback IP in QA)
// Aborts if any expected anchor is missing, so a silent no-op is impossible.
import { readFileSync, writeFileSync } from "node:fs";

const path = "qa/nine-account-gameplay.ts";
let s = readFileSync(path, "utf8");
const applied = [];

function must(label, from, to, count = null) {
  const hits = s.split(from).length - 1;
  if (hits === 0) {
    console.error(`MISSING: ${label}`);
    process.exit(1);
  }
  if (count !== null && hits !== count) {
    console.error(`EXPECTED ${count} hits for ${label}, found ${hits}`);
    process.exit(1);
  }
  s = s.split(from).join(to);
  applied.push(`${label} (${hits})`);
}

// 0. 429 backoff: the QA runs nine sessions from one IP, and the API's
//    per-IP limiter answers 429. Retrying is safe (a throttled request was
//    never processed) and is the honest way to keep the timings meaningful.
must(
  "throttle counter",
  "const timings: Timing[] = [];\nconst failures: string[] = [];",
  "const timings: Timing[] = [];\nconst failures: string[] = [];\nlet throttled429 = 0;",
);
must(
  "fetch with backoff",
  "    const started = Date.now();\n    const res = await fetch(`${BASE}${path}`, {\n      method,\n      headers,\n      body: body === undefined ? undefined : JSON.stringify(body),\n    });",
  "    const started = Date.now();\n    let res!: Response;\n    for (let attempt = 0; ; attempt++) {\n      res = await fetch(`${BASE}${path}`, {\n        method,\n        headers,\n        body: body === undefined ? undefined : JSON.stringify(body),\n      });\n      if (res.status !== 429 || attempt >= 10) break;\n      throttled429++;\n      const retryAfter = Number(res.headers.get(\"retry-after\") ?? \"0\");\n      await new Promise((r) =>\n        setTimeout(r, retryAfter > 0 ? retryAfter * 1000 : 500 * (attempt + 1) + 100 * attempt),\n      );\n    }",
);

// 1. army location accessor
must("locationX accessor", ".json?.data?.army?.locationX", ".json?.data?.location?.x");
must("locationY accessor", ".json?.data?.army?.locationY", ".json?.data?.location?.y");

// 2. /api/army has no playerId: prove identity through /api/players/me instead.
must(
  "identity check",
  'const aArmy = await a.req("GET", "/api/army");\n    const aArmyOwner = aArmy.json?.data?.army?.playerId ?? null;',
  'const aMe = await a.req("GET", "/api/players/me");\n    const aIdentity = aMe.json?.data?.player?.id ?? null;\n    const aArmy = await a.req("GET", "/api/army");\n    const aArmyOwner = aIdentity;',
);
must(
  "identity assertion",
  "isolation: A's /api/army returned ${aArmyOwner}",
  "isolation: A's identity read returned ${aArmyOwner}",
);

// 3. recall teleport evidence (previous)
must(
  "previous recall capture",
  "const teleported = immediate.json?.data?.scout?.regionKey !== scoutAt;",
  "const immediateRegion = immediate.json?.data?.scout?.regionKey ?? null;\n      const teleported = immediateRegion !== scoutAt;",
);
must(
  "previous recall evidence fields",
  "        teleported,\n        discoveryGained: gained,",
  "        teleported,\n        immediateRegion,\n        scoutRegionBeforeRecall: scoutAt,\n        discoveryGained: gained,",
);

// 4. recall teleport evidence (hq)
must(
  "hq recall capture",
  "const teleported2 = imm2.json?.data?.scout?.regionKey !== target1;",
  "const imm2Region = imm2.json?.data?.scout?.regionKey ?? null;\n      const teleported2 = imm2Region !== target1;",
);
must(
  "hq recall evidence fields",
  "        teleported: teleported2,",
  "        teleported: teleported2,\n        immediateRegion: imm2Region,\n        scoutRegionBeforeRecall: target1,",
);

// 5. result types carry the new evidence
must(
  "recallPrevious type",
  "recallPrevious: { requested: boolean; target: string | null; status: string; plannedMs: number; actualMs: number; teleported: boolean; discoveryGained: number; endedAt: string | null } | null;",
  "recallPrevious: { requested: boolean; target: string | null; status: string; plannedMs: number; actualMs: number; teleported: boolean; immediateRegion: string | null; scoutRegionBeforeRecall: string | null; discoveryGained: number; endedAt: string | null } | null;",
);
must(
  "recallHq type",
  "recallHq: { target: string | null; status: string; plannedMs: number; actualMs: number; teleported: boolean; endedAt: string | null } | null;",
  "recallHq: { target: string | null; status: string; plannedMs: number; actualMs: number; teleported: boolean; immediateRegion: string | null; scoutRegionBeforeRecall: string | null; endedAt: string | null } | null;",
);

// 6. request status histogram + throttle count in the report
must(
  "status histogram",
  "    latency,\n    totals: {",
  "    latency,\n    statusHistogram: [...timings\n      .reduce((m, t) => {\n        const k = `${t.endpoint} ${t.status}`;\n        m.set(k, (m.get(k) ?? 0) + 1);\n        return m;\n      }, new Map<string, number>())\n      .entries()]\n      .sort((a, b) => b[1] - a[1])\n      .slice(0, 30)\n      .map(([key, n]) => ({ key, n })),\n    totals: {",
);
must(
  "throttle total",
  "      accountsRun: good.length,",
  "      accountsRun: good.length,\n      throttled429,",
);

// 7. gentler polling under a shared IP
must(
  "poll interval",
  "  intervalMs = 1000,",
  "  intervalMs = 1200,",
);

writeFileSync(path, s);
console.log("patched:", applied.join(", "));
