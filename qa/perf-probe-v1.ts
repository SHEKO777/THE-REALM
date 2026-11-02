// Read-only latency probe for the optimization audit.
//
// The nine-account harness times a request from before its shared token bucket,
// so burst-phase queueing is included in the reported milliseconds. This probe
// measures the same endpoints (a) sequentially with no bucket, and (b) with nine
// concurrent callers, so server work can be separated from client waiting.
//
// It performs GETs only: no gameplay state is created or mutated.
import { readFileSync } from "node:fs";

const BASE = process.env.API_BASE ?? "http://localhost:3001";
const CREDS = "E:/down/chrom/test-accounts-nine-20261101c.json";

type Cred = { email: string; password: string; displayName: string };

function pct(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const i = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[i];
}

function stats(label: string, samples: number[]): string {
  const s = [...samples].sort((a, b) => a - b);
  return `${label} n=${s.length} p50=${pct(s, 50)}ms p95=${pct(s, 95)}ms max=${s[s.length - 1]}ms`;
}

class Session {
  private cookies = new Map<string, string>();
  csrf = "";

  private absorb(res: Response): void {
    const list = res.headers.getSetCookie?.() ?? [];
    for (const raw of list) {
      const [pair] = raw.split(";");
      const idx = pair.indexOf("=");
      if (idx > 0) this.cookies.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
    }
  }

  private header(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }

  async get(path: string): Promise<{ status: number; ms: number }> {
    const started = performance.now();
    const res = await fetch(`${BASE}${path}`, { headers: { accept: "application/json", cookie: this.header() } });
    const ms = Math.round(performance.now() - started);
    this.absorb(res);
    await res.arrayBuffer();
    return { status: res.status, ms };
  }

  async post(path: string, body: unknown): Promise<{ status: number; ms: number }> {
    const started = performance.now();
    const res = await fetch(`${BASE}${path}`, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json", cookie: this.header(), "x-csrf-token": this.csrf },
      body: JSON.stringify(body),
    });
    const ms = Math.round(performance.now() - started);
    this.absorb(res);
    await res.arrayBuffer();
    return { status: res.status, ms };
  }

  async login(email: string, password: string): Promise<void> {
    // One response must supply both the cookie and the matching token, otherwise
    // the CSRF pair is inconsistent and login answers 403.
    const res = await fetch(`${BASE}/api/auth/csrf`, { headers: { accept: "application/json", cookie: this.header() } });
    this.absorb(res);
    const body = (await res.json()) as { data?: { csrfToken?: string } } | null;
    this.csrf = body?.data?.csrfToken ?? "";
    if (!this.csrf) throw new Error("no csrf token");
    const login = await this.post("/api/auth/login", { email, password });
    if (login.status !== 200) throw new Error(`login ${login.status}`);
  }
}

const ENDPOINTS = ["/api/players/me", "/api/economy", "/api/army", "/api/world/scout", "/api/world/regionmap"];

async function main(): Promise<void> {
  const rawCreds = JSON.parse(readFileSync(CREDS, "utf8")) as
    | Cred[]
    | { accounts?: Cred[] };
  const creds: Cred[] = Array.isArray(rawCreds) ? rawCreds : (rawCreds.accounts ?? []);
  if (creds.length !== 9) throw new Error(`expected 9 credentials, got ${creds.length}`);

  const health = await fetch(`${BASE}/api/health`).then((r) => r.json() as Promise<unknown>).catch(() => null);
  console.log(`api ${BASE} health=${JSON.stringify(health)}`);

  // (a) sequential, single caller, no token bucket
  const solo = new Session();
  await solo.login(creds[0].email, creds[0].password);
  for (const path of ENDPOINTS) {
    const samples: number[] = [];
    for (let i = 0; i < 20; i++) {
      const r = await solo.get(path);
      if (r.status !== 200) throw new Error(`${path} -> ${r.status}`);
      samples.push(r.ms);
    }
    console.log(`sequential ${stats(path, samples)}`);
  }

  // (b) nine callers at once, same instant, no throttle — measures queueing pressure
  const sessions = await Promise.all(
    creds.map(async (c) => {
      const s = new Session();
      await s.login(c.email, c.password);
      return s;
    }),
  );
  console.log(`nine sessions authenticated (${sessions.length})`);
  const burstStatuses = new Map<string, number>();
  for (const path of ENDPOINTS) {
    const rounds: number[] = [];
    for (let round = 0; round < 10; round++) {
      const started = performance.now();
      const results = await Promise.all(sessions.map((s) => s.get(path)));
      // A burst with no client-side throttle is expected to meet the production
      // limiter; 429s are recorded as data, not as probe failures.
      for (const r of results) burstStatuses.set(String(r.status), (burstStatuses.get(String(r.status)) ?? 0) + 1);
      rounds.push(Math.round(performance.now() - started));
    }
    console.log(`burst9 ${stats(`${path} (whole round of 9)`, rounds)}`);
  }
  console.log(`burst9 statuses ${JSON.stringify(Object.fromEntries(burstStatuses))}`);
}

await main();
