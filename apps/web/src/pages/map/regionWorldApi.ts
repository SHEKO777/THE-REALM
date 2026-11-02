import type {
  RegionArmyReturnAck,
  RegionAttackView,
  RegionConquestInfoView,
  RegionMapView,
  RegionScoutMissionView,
  RegionScoutRecallAck,
  RegionScoutRecallDestination,
  RegionScoutView,
  RegionStrongholdView,
  SpawnView,
} from "@the-realm/shared";

/**
 * Map Phase 13C — typed fetchers for the region-world endpoints, matching the
 * server routes exactly (apps/server/src/modules/{world,buildings,conquest,combat}).
 * Every error carries the server's own `code` so the UI can map
 * NOT_AVAILABLE_IN_WORLD / NO_REGION_WORLD / NO_ROUTE / SPAWNS_FULL etc. to
 * honest messages instead of guessing.
 *
 * The server is the ONLY authority for ownership, slots, costs, timing,
 * adjacency, protection and conquest outcomes. Nothing here recomputes rules.
 */

export type ApiError = Error & { code: string; status: number };

/** GET /api/world — follows the ruler's own world (kind: "grid" | "region"). */
export type WorldMetaView = {
  id: string;
  name: string;
  kind: string;
  size: number;
  tileCount: number;
  /** Grid worlds only. Region worlds get synthetic coords here — NEVER render them. */
  myCapital: { x: number; y: number } | null;
  chunkSize: number;
  maxViewportTiles: number;
  startingRegionCount: number;
};

/** GET /api/world/spawns — the ten approved starting areas (13A contract). */
export type SpawnsView = {
  world: { name: string; kind: string };
  spawns: SpawnView[];
};

/**
 * GET /api/world/regions/:regionKey/buildings — same view as the grid
 * buildings endpoint, keyed by region id. `slots` is the server-computed
 * limit (6 capital / 3 normal), so the client never re-implements it.
 */
export type RegionBuildingsView = {
  tile: { regionKey: string; isCapital: boolean; owner: { displayName: string } | null };
  isOwner: boolean;
  slotsUsed: number;
  slots: number;
  buildings: { type: string; level: number }[];
  available: {
    type: string;
    name: string;
    description: string;
    level: number;
    maxLevel: number;
    produces: string | null;
    basePerHourPerLevel: number;
    ratePerHour: number;
    nextRatePerHour: number;
    /** BuildingCost from the server's catalog: {gold, wood, stone}. */
    nextCost: { gold: number; wood: number; stone: number } | null;
  }[];
};

/** POST /api/attacks (region body) — the server's authoritative march ack. */
export type RegionMarchAck = {
  id: string;
  fromRegion?: string;
  toRegion?: string;
  status: string;
  path: string[];
  distanceTiles: number;
  speed: number;
  departsAt: string;
  arrivesAt: string;
};

export type RegionMarchRow = RegionAttackView;

/** The subset of GET /api/army this panel needs. The server owns every value. */
export type ArmyDetailView = {
  location: { x: number; y: number } | null;
  commander: { heroId: string; name: string; level: number } | null;
  units: { type: string; count: number }[];
  mercenaryUnits: { type: string; count: number; expiresAt: string | null }[];
  used: number;
  status: string;
  attack: number;
  defense: number;
  marchSpeed: number;
};

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: "include", ...init });
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    const err = new Error(`Server returned HTTP ${res.status}.`) as ApiError;
    err.code = "INTERNAL";
    err.status = res.status;
    throw err;
  }
  const env = body as { success: true; data: T } | { success: false; error: { code: string; message: string } };
  if (!env || typeof env !== "object" || !("success" in env)) {
    const err = new Error("Unrecognized server response.") as ApiError;
    err.code = "INTERNAL";
    err.status = res.status;
    throw err;
  }
  if (!env.success) {
    const err = new Error(env.error.message) as ApiError;
    err.code = env.error.code;
    err.status = res.status;
    throw err;
  }
  return env.data;
}

async function csrfHeader(): Promise<Record<string, string>> {
  const res = await fetch("/api/auth/csrf", { credentials: "include" });
  const body = (await res.json()) as { data: { csrfToken: string } };
  return { "x-csrf-token": body.data.csrfToken };
}

export const regionWorldApi = {
  worldMeta: () => requestJson<WorldMetaView>("/api/world"),
  spawns: () => requestJson<SpawnsView>("/api/world/spawns"),
  regionMap: () => requestJson<RegionMapView>("/api/world/regionmap"),
  stronghold: (regionKey: string) =>
    requestJson<RegionStrongholdView>(`/api/world/regions/${encodeURIComponent(regionKey)}/stronghold`),
  conquestInfo: (regionKey: string) =>
    requestJson<RegionConquestInfoView>(`/api/world/regions/${encodeURIComponent(regionKey)}/conquest-info`),
  buildings: (regionKey: string) =>
    requestJson<RegionBuildingsView>(`/api/world/regions/${encodeURIComponent(regionKey)}/buildings`),
  construct: async (regionKey: string, type: string) => {
    const headers = { ...(await csrfHeader()), "content-type": "application/json" };
    return requestJson<{ type: string; level: number }>(
      `/api/world/regions/${encodeURIComponent(regionKey)}/buildings`,
      { method: "POST", headers, body: JSON.stringify({ type }) },
    );
  },
  upgrade: async (regionKey: string, type: string) => {
    const headers = { ...(await csrfHeader()), "content-type": "application/json" };
    return requestJson<{ type: string; level: number }>(
      `/api/world/regions/${encodeURIComponent(regionKey)}/buildings/${encodeURIComponent(type)}/upgrade`,
      { method: "POST", headers, body: JSON.stringify({}) },
    );
  },
  /** All of the ruler's marches; region-world rows carry fromRegion/toRegion. */
  attacks: () => requestJson<RegionMarchRow[]>("/api/attacks"),
  /** Region-only launch body. The server validates everything (13B schema). */
  launch: async (body: { fromRegion: string; toRegion: string; kind: "ATTACK" | "MOVE"; units: Record<string, number> }) => {
    const headers = { ...(await csrfHeader()), "content-type": "application/json" };
    return requestJson<RegionMarchAck>("/api/attacks", { method: "POST", headers, body: JSON.stringify(body) });
  },
  cancel: async (id: string) => {
    const headers = { ...(await csrfHeader()), "content-type": "application/json" };
    return requestJson<{ id: string; status: string }>(`/api/attacks/${encodeURIComponent(id)}/cancel`, {
      method: "POST",
      headers,
      body: JSON.stringify({}),
    });
  },
  /** Phase 28.1: return the standing host to the server-derived capital. The
   *  body only carries the army id (stale-click check); no destination. */
  returnArmy: async (armyId?: string) => {
    const headers = { ...(await csrfHeader()), "content-type": "application/json" };
    return requestJson<RegionArmyReturnAck>("/api/attacks/return", {
      method: "POST",
      headers,
      body: JSON.stringify(armyId ? { armyId } : {}),
    });
  },
  /** The ruler's own host details (same authoritative endpoint as the army page). */
  army: () => requestJson<ArmyDetailView>("/api/army"),
  /** Phase 25: the caller's private scout state + real frontier candidates. */
  scout: () => requestJson<RegionScoutView>("/api/world/scout"),
  /** The body carries ONLY the target region; the server owns route + timing. */
  launchScout: async (targetRegionKey: string) => {
    const headers = { ...(await csrfHeader()), "content-type": "application/json" };
    return requestJson<{ mission: RegionScoutMissionView }>("/api/world/scout/missions", {
      method: "POST",
      headers,
      body: JSON.stringify({ targetRegionKey }),
    });
  },
  cancelScout: async (missionId: string, destination: RegionScoutRecallDestination) => {
    const headers = { ...(await csrfHeader()), "content-type": "application/json" };
    return requestJson<RegionScoutRecallAck>(
      `/api/world/scout/missions/${encodeURIComponent(missionId)}/cancel`,
      { method: "POST", headers, body: JSON.stringify({ destination }) },
    );
  },
  /** Phase 28 / 29A: return a field scout to an EXPLICIT destination. */
  recallScout: async (destination: RegionScoutRecallDestination) => {
    const headers = { ...(await csrfHeader()), "content-type": "application/json" };
    return requestJson<RegionScoutRecallAck>("/api/world/scout/recall", {
      method: "POST",
      headers,
      body: JSON.stringify({ destination }),
    });
  },
};
