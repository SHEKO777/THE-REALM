// Generic CSRF-authenticated POST helper (JSON in/out, server envelope out).
// Moved here from the deleted map feature; used by ArmyPage and any page that
// needs to POST without its own fetch boilerplate.
export async function csrfToken(): Promise<string> {
  const res = await fetch("/api/auth/csrf", { credentials: "include" });
  const body = (await res.json()) as { data: { csrfToken: string } };
  return body.data.csrfToken;
}

export async function postJson<T>(url: string, payload: unknown): Promise<T> {
  const token = await csrfToken();
  const res = await fetch(url, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json", "x-csrf-token": token },
    body: JSON.stringify(payload ?? {}),
  });
  const body = (await res.json()) as
    | { success: true; data: T }
    | { success: false; error: { code: string; message: string } };
  if (!body.success) {
    const err = new Error(body.error.message) as Error & { code: string; status: number };
    err.code = body.error.code;
    err.status = res.status;
    throw err;
  }
  return (body as { success: true; data: T }).data;
}
