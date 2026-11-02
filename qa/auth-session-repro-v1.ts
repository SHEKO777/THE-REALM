/**
 * Read-only auth/session reproduction probe.
 * Prints statuses, bodies (redacted of token values) and Set-Cookie *attributes*
 * so a "Session expired" failure can be attributed to a specific layer.
 */
const CREDS = "E:/down/chrom/test-accounts-nine-20261101c.json";

type Account = { email: string; password: string; displayName?: string };

function attrs(setCookie: string[]): string[] {
  return setCookie.map((c) => {
    const [pair, ...rest] = c.split(";");
    const name = pair.split("=")[0];
    const value = pair.slice(pair.indexOf("=") + 1);
    return `${name}(len=${value.length}) ${rest.map((s) => s.trim()).join(" | ")}`;
  });
}

function show(label: string, res: Response, body: unknown) {
  console.log(`\n### ${label}`);
  console.log(`status: ${res.status}`);
  console.log(`content-type: ${res.headers.get("content-type")}`);
  const sc = res.headers.getSetCookie?.() ?? [];
  console.log(`set-cookie: ${sc.length ? attrs(sc).join("\n            ") : "(none)"}`);
  console.log(`body: ${JSON.stringify(body)}`);
}

async function json(res: Response): Promise<unknown> {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return text.slice(0, 300);
  }
}

/** Minimal cookie jar so the flow matches a browser exactly. */
function jarFrom(res: Response, jar: Map<string, string>) {
  for (const c of res.headers.getSetCookie?.() ?? []) {
    const [pair] = c.split(";");
    const i = pair.indexOf("=");
    jar.set(pair.slice(0, i), pair.slice(i + 1));
  }
}

function cookieHeader(jar: Map<string, string>): string {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

async function main() {
  const { accounts } = JSON.parse(await import("node:fs/promises").then((fs) => fs.readFile(CREDS, "utf8"))) as {
    accounts: Account[];
  };
  const acc = accounts[0];
  console.log(`account: ${acc.email}`);

  for (const base of ["http://localhost:3001", "http://localhost:5173"]) {
    console.log(`\n================ BASE ${base} ================`);
    const jar = new Map<string, string>();

    const csrfRes = await fetch(`${base}/api/auth/csrf`, { credentials: "include" });
    const csrfBody = (await json(csrfRes)) as { data?: { csrfToken?: string } };
    jarFrom(csrfRes, jar);
    show("GET /api/auth/csrf", csrfRes, { success: csrfBody.data ? true : "no data" });
    const csrf = csrfBody.data?.csrfToken ?? jar.get("csrf_token") ?? "";

    const loginRes = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-csrf-token": csrf, cookie: cookieHeader(jar) },
      body: JSON.stringify({ email: acc.email, password: acc.password }),
    });
    jarFrom(loginRes, jar);
    show("POST /api/auth/login", loginRes, await json(loginRes));

    const meRes = await fetch(`${base}/api/auth/me`, { headers: { cookie: cookieHeader(jar) } });
    show("GET /api/auth/me", meRes, await json(meRes));

    const playerRes = await fetch(`${base}/api/players/me`, { headers: { cookie: cookieHeader(jar) } });
    show("GET /api/players/me", playerRes, await json(playerRes));

    const armyRes = await fetch(`${base}/api/army`, { headers: { cookie: cookieHeader(jar) } });
    show("GET /api/army", armyRes, await json(armyRes));

    // A harmless authenticated POST: scout mission list is GET, so use economy collect
    // on the throwaway account? No: keep read-only. Instead re-check /api/auth/me twice.
    const meRes2 = await fetch(`${base}/api/auth/me`, { headers: { cookie: cookieHeader(jar) } });
    show("GET /api/auth/me (second read)", meRes2, await json(meRes2));
  }
}

await main();
