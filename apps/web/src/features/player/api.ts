export type ArchetypeView = {
  id: string;
  name: string;
  title: string;
  description: string;
  advantages: string[];
  disadvantages: string[];
  /** Phase D: successor-nation heraldry (present on nation catalogue rows). */
  colors?: { primary: string; secondary: string };
  emblem?: string;
  nationId?: string;
  nationName?: string;
};

export type PlayerData = {
  player: { id: string; displayName: string; classId: string; level: number; xp: number };
  stats: { attack: number; defense: number; vitality: number; power: number } | null;
  xpNext: number;
  /** Phase 16: the ruler archetype behind `player.classId`. */
  archetype?: ArchetypeView;
};

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { credentials: "include" });
  const body = (await res.json()) as
    | { success: true; data: T }
    | { success: false; error: { code: string; message: string } };
  if (!body.success) throw new Error(body.error.message);
  return (body as { success: true; data: T }).data;
}

async function postPlayer<T>(url: string, payload: unknown): Promise<T> {
  const csrfRes = await fetch("/api/auth/csrf", { credentials: "include" });
  const csrfBody = (await csrfRes.json()) as { data: { csrfToken: string } };
  const res = await fetch(url, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json", "x-csrf-token": csrfBody.data.csrfToken },
    body: JSON.stringify(payload),
  });
  const body = (await res.json()) as
    | { success: true; data: T }
    | { success: false; error: { code: string; message: string } };
  if (!body.success) {
    const err = new Error(body.error.message) as Error & { code: string };
    err.code = body.error.code;
    throw err;
  }
  return (body as { success: true; data: T }).data;
}

export const playerApi = {
  async me(): Promise<PlayerData | null> {
    const res = await fetch("/api/players/me", { credentials: "include" });
    if (res.status === 404) return null;
    if (res.status === 401) throw new Error("Not authenticated.");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as { success: boolean; data: PlayerData };
    return body.data;
  },
  create: (displayName: string, classId: string) =>
    postPlayer<PlayerData>("/api/players", { displayName, classId }),
  /** Phase D: nation catalogue for the creation screen (canonical). */
  nations: () => getJson<ArchetypeView[]>("/api/nations"),
  /** Legacy alias: serves the same nation catalogue. */
  archetypes: () => getJson<ArchetypeView[]>("/api/archetypes"),
};
