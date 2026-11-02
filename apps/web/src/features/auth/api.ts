import { ApiRequestError, apiGet, apiPost } from "@/lib/api";

export type PublicUser = { id: string; email: string; role: "USER" | "ADMIN" };

/**
 * Auth endpoints. `notifyOnAuthError: false` everywhere: a 401 here means "bad
 * credentials" or "nobody is signed in", not "your session just expired", so it
 * must not bounce the user through the expired-session flow.
 */
export const authApi = {
  /** Returns null when signed out; any other failure is a real error. */
  async me(): Promise<PublicUser | null> {
    try {
      const data = await apiGet<{ user: PublicUser }>("/api/auth/me", { notifyOnAuthError: false });
      return data.user;
    } catch (e) {
      if (e instanceof ApiRequestError && e.status === 401) return null;
      throw e;
    }
  },
  register: (email: string, password: string) =>
    apiPost<{ user: PublicUser }>("/api/auth/register", { email, password }, { notifyOnAuthError: false }),
  login: (email: string, password: string) =>
    apiPost<{ user: PublicUser }>("/api/auth/login", { email, password }, { notifyOnAuthError: false }),
  async logout(): Promise<{ ok: boolean }> {
    try {
      return await apiPost<{ ok: boolean }>("/api/auth/logout", {});
    } catch (e) {
      // Already signed out server-side: the intent is satisfied either way.
      if (e instanceof ApiRequestError && e.status === 401) return { ok: true };
      throw e;
    }
  },
  forgot: (email: string) =>
    apiPost<{ ok: boolean }>("/api/auth/forgot-password", { email }, { notifyOnAuthError: false }),
  reset: (token: string, newPassword: string) =>
    apiPost<{ ok: boolean }>("/api/auth/reset-password", { token, newPassword }, { notifyOnAuthError: false }),
};
