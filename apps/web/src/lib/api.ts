/**
 * Single HTTP entry point for the web app.
 *
 * Why this module exists (see docs/SESSION_EXPIRED_FIX.md):
 * every feature used to re-implement fetch + CSRF + error handling. They all
 * disagreed on what a 401 meant, some cached a CSRF token for the lifetime of
 * the tab (which stops matching the cookie as soon as another tab rotates it),
 * and a dead session could leave the SPA rendering a stale, "logged in" shell
 * that failed every subsequent action with no way back to the login screen.
 *
 * Rules enforced here, once:
 *  - every request is same-origin with cookies (`credentials: "include"`);
 *  - mutations fetch a fresh CSRF token, so the cookie set by
 *    GET /api/auth/csrf and the `x-csrf-token` header are always the same pair
 *    (one retry if another tab rotated the cookie in between);
 *  - a 401 notifies the auth layer exactly once per request and throws a typed
 *    error carrying the server's code/message — never swallowed, never faked;
 *  - non-2xx responses without a recognised envelope still throw with status.
 */

export type ApiErrorLike = Error & { code: string; status: number };

export class ApiRequestError extends Error implements ApiErrorLike {
  readonly code: string;
  readonly status: number;

  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = "ApiRequestError";
    this.code = code;
    this.status = status;
  }
}

/** Server message for an expired/revoked session, when the body has none. */
export const SESSION_EXPIRED_MESSAGE = "Session expired. Please sign in again.";

type SessionExpiredListener = () => void;
let sessionExpiredListener: SessionExpiredListener | null = null;

/** Registered by AuthProvider. Returns an unsubscribe for effect cleanup. */
export function setSessionExpiredHandler(fn: SessionExpiredListener | null): () => void {
  sessionExpiredListener = fn;
  return () => {
    if (sessionExpiredListener === fn) sessionExpiredListener = null;
  };
}

/**
 * Tells the app the session is gone. Idempotent by design: the handler clears
 * cached auth/player state, so several in-flight 401s are harmless.
 */
export function notifySessionExpired(): void {
  sessionExpiredListener?.();
}

type Envelope<T> =
  | { success: true; data: T }
  | { success: false; error: { code: string; message: string } };

export type RequestOptions = {
  /** Set false for endpoints where a 401 is an expected answer (login, me probe). */
  notifyOnAuthError?: boolean;
  signal?: AbortSignal;
};

/** GET /api/auth/csrf — the server sets the matching cookie in this response. */
export async function fetchCsrfToken(): Promise<string> {
  const res = await fetch("/api/auth/csrf", { credentials: "include", cache: "no-store" });
  const body = (await res.json().catch(() => null)) as { data?: { csrfToken?: string } } | null;
  const token = body?.data?.csrfToken;
  if (!res.ok || !token) {
    throw new ApiRequestError(`Could not obtain a CSRF token (HTTP ${res.status}).`, "CSRF_UNAVAILABLE", res.status);
  }
  return token;
}

async function request<T>(
  url: string,
  init: RequestInit,
  opts: RequestOptions,
  csrf?: string,
): Promise<T> {
  const headers = new Headers(init.headers);
  if (csrf) headers.set("x-csrf-token", csrf);
  if (init.body !== undefined && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }

  const res = await fetch(url, {
    credentials: "include",
    cache: "no-store",
    ...init,
    headers,
    signal: opts.signal,
  });

  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }
  const env = parsed as Envelope<T> | null;

  if (res.status === 401) {
    if (opts.notifyOnAuthError !== false) notifySessionExpired();
    const err = env && env.success === false ? env.error : null;
    throw new ApiRequestError(err?.message ?? SESSION_EXPIRED_MESSAGE, err?.code ?? "UNAUTHORIZED", 401);
  }

  if (!res.ok || !env || env.success !== true) {
    const err = env && env.success === false ? env.error : null;
    throw new ApiRequestError(
      err?.message ?? `Server returned HTTP ${res.status}.`,
      err?.code ?? "INTERNAL",
      res.status,
    );
  }

  return env.data;
}

export function apiGet<T>(url: string, opts: RequestOptions = {}): Promise<T> {
  return request<T>(url, { method: "GET" }, opts);
}

export async function apiPost<T>(
  url: string,
  payload?: unknown,
  opts: RequestOptions = {},
): Promise<T> {
  const body = JSON.stringify(payload ?? {});
  const send = (csrf: string) => request<T>(url, { method: "POST", body }, opts, csrf);

  try {
    return await send(await fetchCsrfToken());
  } catch (e) {
    // A second tab may have rotated the CSRF cookie between our GET and POST.
    // Re-read the pair once; anything else propagates unchanged.
    if (e instanceof ApiRequestError && e.status === 403 && e.code === "CSRF_INVALID") {
      return await send(await fetchCsrfToken());
    }
    throw e;
  }
}
