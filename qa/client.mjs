// QA HTTP client: per-player cookie jars against the QA instance (:3002).
export const BASE = "http://localhost:3002";

export function session(rawToken) {
  // Pass a raw session token (from seeded QA accounts) to skip login.
  return { cookies: rawToken ? `session=${rawToken}` : "" };
}

async function req(s, method, path, body, csrf) {
  const headers = {};
  if (s.cookies) headers.cookie = s.cookies;
  let token = csrf;
  if (method !== "GET" && !token) {
    const r = await fetch(`${BASE}/api/auth/csrf`, { headers: s.cookies ? { cookie: s.cookies } : {} });
    const sets = typeof r.headers.getSetCookie === "function" ? r.headers.getSetCookie() : [];
    if (sets.length) s.cookies = sets.map((c) => c.split(";")[0]).join("; ");
    const j = await r.json();
    token = j.data.csrfToken;
    if (process.env.QA_DEBUG) console.log("CSRFDBG", path, "cookies:", s.cookies.slice(0, 100), "token:", String(token).slice(0, 12));
  }
  if (method !== "GET") {
    headers["content-type"] = "application/json";
    headers["x-csrf-token"] = token;
  }
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  for (const sc of typeof r.headers.getSetCookie === "function" ? r.headers.getSetCookie() : []) {
    const pair = sc.split(";")[0];
    const name = pair.split("=")[0];
    const rest = s.cookies ? s.cookies.split("; ").filter((c) => !c.startsWith(name + "=")) : [];
    s.cookies = [...rest, pair].join("; ");
  }
  let json = null;
  try {
    json = await r.json();
  } catch {
    json = { success: false, error: { code: "NO_JSON", message: "empty body" } };
  }
  return { status: r.status, body: json };
}

export const get = (s, path) => req(s, "GET", path);
export const post = (s, path, body) => req(s, "POST", path, body);

export function assert(cond, msg) {
  if (!cond) throw new Error("ASSERT: " + msg);
}

const evidence = [];
export function log(phase, check, data) {
  evidence.push({ phase, check, data });
  console.log(`[${phase}] ${check}: ${JSON.stringify(data).slice(0, 220)}`);
}
export function saveEvidence() {
  return evidence;
}
