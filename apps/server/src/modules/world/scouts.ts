import { Prisma } from "@prisma/client";
import { prisma } from "../../app.js";
import { gameConfig } from "../../game/config.js";
import { findKnownRegionRoute, findScoutRoute, frontierCandidates } from "../../game/world/scoutRoute.js";
import { regionGraphFor } from "./regiongraph.js";
import {
  REGION_KEY_RE,
  ensureDiscoveredRegionKeys,
  ensureDiscoveredRegionSet,
} from "./discovery.js";

/**
 * Phase 25 — persisted, server-authoritative frontier scouting.
 *
 * The client only ever submits a target region id. Every rule is revalidated
 * here against live rows: ownership of a Scout HQ, the scout's persisted
 * position, the ruler's confirmed discovery set, real TileEdge adjacency, and
 * a route that never crosses an unexplored region. Movement and discovery
 * durations come from server timestamps (10s per edge, then 5s discovery); no
 * client-supplied timing, route or completion flag is accepted.
 */

const MOVING = "MOVING";
const DISCOVERING = "DISCOVERING";
const RETURNING = "RETURNING";
const RETURNED = "RETURNED";
const COMPLETE = "COMPLETE";
const CANCELLED = "CANCELLED";
const ACTIVE_STATUSES = [MOVING, DISCOVERING, RETURNING] as const;

function coded(message: string, code: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

export type RegionScoutMissionView = {
  id: string;
  originRegionKey: string;
  targetRegionKey: string;
  route: string[];
  routeIndex: number;
  startFraction: number;
  status: string;
  departsAt: string;
  arrivesAt: string;
  discoveryEndsAt: string;
  completedAt: string | null;
  cancelledAt: string | null;
};

export type RegionScoutStateView = {
  hq: { regionKey: string; level: number } | null;
  scout: { regionKey: string; status: string } | null;
  mission: RegionScoutMissionView | null;
  discoveredRegionKeys: string[];
  candidates: { targetRegionKey: string; steps: number; fromRegionKey: string }[];
  canLaunch: boolean;
  reason: "NO_SCOUT_HQ" | "SCOUT_BUSY" | "NO_FRONTIER" | null;
  recall: {
    previousRegionKey: string | null;
    canReturnToPrevious: boolean;
    previousReason: string | null;
    canReturnToHq: boolean;
    hqReason: string | null;
    returningTo: RecallDestination | null;
  };
};

type MissionRow = {
  id: string;
  playerId: string;
  worldId: string;
  scoutId: string;
  originRegionKey: string;
  targetRegionKey: string;
  route: Prisma.JsonValue;
  routeIndex: number;
  startFraction: number;
  status: string;
  departsAt: Date;
  arrivesAt: Date;
  discoveryEndsAt: Date;
  completedAt: Date | null;
  cancelledAt: Date | null;
};

function routeOf(value: Prisma.JsonValue): string[] {
  if (!Array.isArray(value)) return [];
  const keys = value.filter((v): v is string => typeof v === "string" && REGION_KEY_RE.test(v));
  return keys.length === value.length ? keys : [];
}

function missionView(m: MissionRow): RegionScoutMissionView {
  return {
    id: m.id,
    originRegionKey: m.originRegionKey,
    targetRegionKey: m.targetRegionKey,
    route: routeOf(m.route),
    routeIndex: m.routeIndex,
    startFraction: m.startFraction,
    status: m.status,
    departsAt: m.departsAt.toISOString(),
    arrivesAt: m.arrivesAt.toISOString(),
    discoveryEndsAt: m.discoveryEndsAt.toISOString(),
    completedAt: m.completedAt?.toISOString() ?? null,
    cancelledAt: m.cancelledAt?.toISOString() ?? null,
  };
}

async function loadRegionPlayer(userId: string) {
  const player = await prisma.player.findUnique({
    where: { userId },
    select: { id: true, worldId: true, spawnId: true },
  });
  if (!player) throw coded("No character yet.", "NO_PLAYER");
  if (!player.worldId) throw coded("Region scouting is unavailable in a grid world.", "NOT_AVAILABLE_IN_WORLD");
  const world = await prisma.world.findUnique({ where: { id: player.worldId }, select: { id: true, kind: true } });
  if (!world || world.kind !== "region") {
    throw coded("Region scouting is unavailable in a grid world.", "NOT_AVAILABLE_IN_WORLD");
  }
  return { player, worldId: world.id };
}

async function hqFor(playerId: string, worldId: string) {
  return prisma.territoryBuilding.findFirst({
    where: { type: "scout_hq", tile: { worldId, ownerPlayerId: playerId } },
    select: { level: true, tile: { select: { regionKey: true } } },
    orderBy: { createdAt: "asc" },
  });
}

async function activeMissionFor(playerId: string): Promise<MissionRow | null> {
  return prisma.regionScoutMission.findFirst({
    where: { playerId, status: { in: [...ACTIVE_STATUSES] } },
    orderBy: { createdAt: "desc" },
  });
}

async function ensureScout(playerId: string, worldId: string, regionKey: string) {
  return prisma.regionScout.upsert({
    where: { playerId },
    create: { playerId, worldId, regionKey, status: "IDLE" },
    update: {},
    select: { id: true, regionKey: true, status: true },
  });
}

/** Concatenate inclusive routes, dropping the duplicate joint between parts. */
function joinRoutes(parts: string[][]): string[] {
  const out: string[] = [];
  for (const part of parts) {
    for (const key of part) {
      if (out.length === 0 || out[out.length - 1] !== key) out.push(key);
    }
  }
  return out;
}

type RecallDestination = "hq" | "previous";

type ReturnPlan = {
  originRegionKey: string;
  targetRegionKey: string;
  route: string[];
  startFraction: number;
  departsAt: Date;
  arrivesAt: Date;
};

/** Terminal missions that actually ended at `regionKey` are the authoritative
 *  record of the region the scout occupied before it. Active missions carry the
 *  same fact in `originRegionKey` (the region the current leg departed). */
function terminalEndingAt(playerId: string, regionKey: string) {
  return {
    where: {
      playerId,
      status: { in: [COMPLETE, RETURNED] },
      targetRegionKey: regionKey,
      originRegionKey: { not: regionKey },
    },
    orderBy: [{ completedAt: "desc" as const }, { createdAt: "desc" as const }],
    select: { originRegionKey: true },
  };
}

function previousRegionFrom(
  active: MissionRow | null,
  terminal: { originRegionKey: string } | null,
  scoutRegionKey: string,
): string | null {
  if (active) return active.originRegionKey || null;
  if (!terminal) return null;
  return terminal.originRegionKey !== scoutRegionKey ? terminal.originRegionKey : null;
}

/**
 * Phase 28.1 — the authoritative route home for an ACTIVE mission.
 *
 * MOVING: the scout keeps its exact interpolated position. The new route
 * continues to the next region of the old segment, then retraces the known
 * outward path back to the mission origin before joining the known-only leg to
 * the destination. `startFraction` records the fraction of the new route
 * already covered, so the client's interpolation begins exactly where the old
 * one ended.
 *
 * DISCOVERING (or already at the target): the scout walks the outward route in
 * reverse, then the known-only leg to the destination. No discovery is granted.
 *
 * Recall fix: `destinationRegionKey` is resolved by the caller from authoritative
 * state (`hq` or `previous`); this function never invents a fallback.
 */
function activeReturnPlan(
  graph: Awaited<ReturnType<typeof regionGraphFor>>,
  mission: MissionRow,
  destinationRegionKey: string,
  discovered: ReadonlySet<string>,
  now: number,
): ReturnPlan | null {
  const route = routeOf(mission.route);
  if (route.length < 2) return null;
  const stepMs = Math.max(1, gameConfig.regionScouting.msPerEdge);
  const destinationLeg = findKnownRegionRoute(graph, route[0]!, destinationRegionKey, discovered);
  if (!destinationLeg) return null;

  if (mission.status === MOVING && now < mission.arrivesAt.getTime()) {
    const edges = route.length - 1;
    const duration = Math.max(1, mission.arrivesAt.getTime() - mission.departsAt.getTime());
    const elapsed = Math.max(0, now - mission.departsAt.getTime());
    const interpolated =
      mission.startFraction + (elapsed / duration) * (1 - mission.startFraction);
    const progress = Math.min(edges, Math.max(mission.routeIndex, interpolated * edges));
    // Keep an in-flight scout strictly inside a segment; arrival is handled by
    // the normal MOVING -> DISCOVERING transition after advancement.
    const bounded = Math.min(Math.max(0, progress), edges - 1e-9);
    const index = Math.floor(bounded);
    const fraction = bounded - index;
    const next = joinRoutes([
      [route[index]!, route[index + 1]!],
      route.slice(0, index + 1).reverse(),
      destinationLeg,
    ]);
    const newEdges = next.length - 1;
    if (newEdges < 1) return null;
    return {
      originRegionKey: next[0]!,
      targetRegionKey: destinationRegionKey,
      route: next,
      startFraction: fraction / newEdges,
      departsAt: new Date(now),
      arrivesAt: new Date(now + (newEdges - fraction) * stepMs),
    };
  }

  const back = [...route].reverse();
  const next = joinRoutes([back, destinationLeg]);
  if (next.length < 2) return null;
  return {
    originRegionKey: next[0]!,
    targetRegionKey: destinationRegionKey,
    route: next,
    startFraction: 0,
    departsAt: new Date(now),
    arrivesAt: new Date(now + (next.length - 1) * stepMs),
  };
}

/** A fresh return for an IDLE scout parked anywhere other than `target`. */
function idleReturnPlan(
  graph: Awaited<ReturnType<typeof regionGraphFor>>,
  fromRegionKey: string,
  targetRegionKey: string,
  discovered: ReadonlySet<string>,
  now: number,
): ReturnPlan | null {
  if (fromRegionKey === targetRegionKey) return null;
  const route = findKnownRegionRoute(graph, fromRegionKey, targetRegionKey, discovered);
  if (!route || route.length < 2) return null;
  const stepMs = Math.max(1, gameConfig.regionScouting.msPerEdge);
  return {
    originRegionKey: route[0]!,
    targetRegionKey,
    route,
    startFraction: 0,
    departsAt: new Date(now),
    arrivesAt: new Date(now + (route.length - 1) * stepMs),
  };
}

async function completeMission(m: MissionRow, now: number): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.regionScoutMission.updateMany({
      where: { id: m.id, status: DISCOVERING, discoveryEndsAt: { lte: new Date(now) } },
      data: { status: COMPLETE, completedAt: new Date(now) },
    });
    if (claimed.count === 0) return false;
    await tx.regionDiscovery.upsert({
      where: {
        playerId_worldId_regionKey: {
          playerId: m.playerId,
          worldId: m.worldId,
          regionKey: m.targetRegionKey,
        },
      },
      create: { playerId: m.playerId, worldId: m.worldId, regionKey: m.targetRegionKey },
      update: {},
    });
    await tx.regionScout.updateMany({
      where: { id: m.scoutId },
      data: { regionKey: m.targetRegionKey, status: "IDLE" },
    });
    await tx.gameEventLog.create({
      data: {
        playerId: m.playerId,
        actorType: "USER",
        eventType: "scout.region.completed",
        payload: {
          missionId: m.id,
          regionKey: m.targetRegionKey,
          route: routeOf(m.route),
        } as Prisma.InputJsonValue,
      },
    });
    return true;
  });
}

/**
 * Phase 28.1 — a RETURNING mission reaches its HQ. Terminal RETURNED, scout
 * IDLE at HQ, and deliberately NO discovery grant (the return leg never
 * surveys anything). Conditional claim keeps concurrent workers idempotent.
 */
async function completeReturnMission(m: MissionRow, now: number): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.regionScoutMission.updateMany({
      where: { id: m.id, status: RETURNING, arrivesAt: { lte: new Date(now) } },
      data: { status: RETURNED, completedAt: new Date(now) },
    });
    if (claimed.count === 0) return false;
    await tx.regionScout.updateMany({
      where: { id: m.scoutId },
      data: { regionKey: m.targetRegionKey, status: "IDLE" },
    });
    await tx.gameEventLog.create({
      data: {
        playerId: m.playerId,
        actorType: "SYSTEM",
        eventType: "scout.region.returned",
        payload: {
          missionId: m.id,
          regionKey: m.targetRegionKey,
          route: routeOf(m.route),
        } as Prisma.InputJsonValue,
      },
    });
    return true;
  });
}

/** Fraction of a mission route covered at `now` (0..1). */
function missionProgress(m: MissionRow, now: number): number {
  const duration = Math.max(1, m.arrivesAt.getTime() - m.departsAt.getTime());
  const elapsed = Math.max(0, now - m.departsAt.getTime());
  const start = Math.min(1, Math.max(0, m.startFraction));
  return Math.min(1, Math.max(0, start + (elapsed / duration) * (1 - start)));
}

/** Advance one persisted mission using only server timestamps. */
async function advanceMission(m: MissionRow, now: number): Promise<{ completed: boolean; moved: boolean }> {
  let completed = false;
  let moved = false;
  let status = m.status;
  let routeIndex = m.routeIndex;
  const route = routeOf(m.route);

  if (status === MOVING) {
    const edges = Math.max(0, route.length - 1);
    if (now >= m.arrivesAt.getTime()) {
      const claimed = await prisma.regionScoutMission.updateMany({
        where: { id: m.id, status: MOVING },
        data: { status: DISCOVERING, routeIndex: edges },
      });
      if (claimed.count > 0) {
        status = DISCOVERING;
        routeIndex = edges;
        moved = true;
      }
    } else {
      const idx = Math.min(Math.max(0, edges - 1), Math.floor(missionProgress(m, now) * edges));
      if (idx > routeIndex) {
        const claimed = await prisma.regionScoutMission.updateMany({
          where: { id: m.id, status: MOVING },
          data: { routeIndex: idx },
        });
        if (claimed.count > 0) {
          routeIndex = idx;
          moved = true;
        }
      }
    }
  }

  if (status === RETURNING) {
    const edges = Math.max(0, route.length - 1);
    if (now >= m.arrivesAt.getTime()) {
      const done = await completeReturnMission({ ...m, status, routeIndex }, now);
      if (done) {
        completed = true;
        moved = true;
        status = RETURNED;
      }
    } else {
      const idx = Math.min(Math.max(0, edges - 1), Math.floor(missionProgress(m, now) * edges));
      if (idx > routeIndex) {
        const claimed = await prisma.regionScoutMission.updateMany({
          where: { id: m.id, status: RETURNING },
          data: { routeIndex: idx },
        });
        if (claimed.count > 0) {
          routeIndex = idx;
          moved = true;
        }
      }
    }
  }

  if (status === DISCOVERING && now >= m.discoveryEndsAt.getTime()) {
    completed = await completeMission({ ...m, status, routeIndex }, now);
    if (completed) moved = true;
  }
  return { completed, moved };
}

/** Lazy advancement on every authenticated scout/regionmap read. */
export async function advanceRegionScoutForPlayer(
  playerId: string,
  now = Date.now(),
): Promise<{ completed: number; moved: number }> {
  const mission = await activeMissionFor(playerId);
  if (!mission) return { completed: 0, moved: 0 };
  const result = await advanceMission(mission, now);
  return { completed: result.completed ? 1 : 0, moved: result.moved ? 1 : 0 };
}

/** Worker sweep: idempotent, safe with overlapping processes. */
export async function advanceRegionScoutMissions(
  now = Date.now(),
): Promise<{ completed: number; moved: number }> {
  const rows = await prisma.regionScoutMission.findMany({
    where: { status: { in: [...ACTIVE_STATUSES] } },
    orderBy: { discoveryEndsAt: "asc" },
    take: 200,
  });
  let completed = 0;
  let moved = 0;
  for (const row of rows) {
    const result = await advanceMission(row, now);
    if (result.completed) completed++;
    if (result.moved) moved++;
  }
  return { completed, moved };
}

/** Recall fix: derive the two explicit recall destinations and whether each is
 *  reachable from the scout's authoritative position. Nothing here falls back
 *  to the camp: an unavailable previous region is explained, never replaced. */
function recallOptionsFor(
  graph: Awaited<ReturnType<typeof regionGraphFor>> | null,
  args: {
    hqRegionKey: string | null;
    scoutRegionKey: string | null;
    mission: MissionRow | null;
    previousRegionKey: string | null;
    discovered: ReadonlySet<string>;
    now: number;
  },
): RegionScoutStateView["recall"] {
  const { hqRegionKey, scoutRegionKey, mission, previousRegionKey, discovered, now } = args;
  const returningTo: RecallDestination | null =
    mission?.status === RETURNING
      ? mission.targetRegionKey === hqRegionKey
        ? "hq"
        : "previous"
      : null;

  let canReturnToHq = false;
  let hqReason: string | null = null;
  if (!hqRegionKey) {
    hqReason = "Build a Scout Headquarters before recalling a scout.";
  } else if (returningTo) {
    hqReason =
      returningTo === "hq"
        ? "The scout is already returning to the Scout HQ."
        : "The scout is already returning to its previous region. Wait for arrival before ordering a Scout HQ return.";
  } else if (!scoutRegionKey) {
    hqReason = "No scout is stationed in this realm.";
  } else if (mission) {
    canReturnToHq = !!graph && !!activeReturnPlan(graph, mission, hqRegionKey, discovered, now);
    if (!canReturnToHq) hqReason = "No known land route to the Scout HQ.";
  } else if (scoutRegionKey === hqRegionKey) {
    hqReason = "The scout is already at the Scout HQ.";
  } else if (graph) {
    const route = findKnownRegionRoute(graph, scoutRegionKey, hqRegionKey, discovered);
    canReturnToHq = !!route && route.length >= 2;
    if (!canReturnToHq) hqReason = "No known land route to the Scout HQ.";
  }

  let canReturnToPrevious = false;
  let previousReason: string | null = null;
  if (!previousRegionKey) {
    previousReason = "No previous region is recorded for this scout.";
  } else if (returningTo) {
    previousReason =
      returningTo === "previous"
        ? "The scout is already returning to its previous region."
        : "The scout is already returning to the Scout HQ. Wait for arrival before ordering another return.";
  } else if (!discovered.has(previousRegionKey)) {
    previousReason = "The previous region is no longer in known territory.";
  } else if (mission) {
    canReturnToPrevious =
      !!graph && !!activeReturnPlan(graph, mission, previousRegionKey, discovered, now);
    if (!canReturnToPrevious) previousReason = "No known land route back to the previous region.";
  } else if (scoutRegionKey === previousRegionKey) {
    previousReason = "The scout is already in its previous region.";
  } else if (graph && scoutRegionKey) {
    const route = findKnownRegionRoute(graph, scoutRegionKey, previousRegionKey, discovered);
    canReturnToPrevious = !!route && route.length >= 2;
    if (!canReturnToPrevious) previousReason = "No known land route to the previous region.";
  }

  return {
    previousRegionKey,
    canReturnToPrevious,
    previousReason,
    canReturnToHq,
    hqReason,
    returningTo,
  };
}

/** GET /api/world/scout — server-confirmed scout state + frontier options. */
export async function getRegionScoutState(userId: string, now = Date.now()): Promise<RegionScoutStateView> {
  const { player, worldId } = await loadRegionPlayer(userId);
  await advanceRegionScoutForPlayer(player.id, now);

  const [hq, discovered] = await Promise.all([
    hqFor(player.id, worldId),
    ensureDiscoveredRegionKeys(player),
  ]);
  const discoveredSet = new Set(discovered);
  let scoutRow = hq?.tile.regionKey
    ? await ensureScout(player.id, worldId, hq.tile.regionKey)
    : await prisma.regionScout.findUnique({
        where: { playerId: player.id },
        select: { id: true, regionKey: true, status: true },
      });

  const mission = await activeMissionFor(player.id);
  if (!mission && scoutRow && scoutRow.status !== "IDLE") {
    // Recover a scout left non-idle by an interrupted process. No route is
    // invented; the persisted region remains authoritative.
    await prisma.regionScout.updateMany({ where: { id: scoutRow.id }, data: { status: "IDLE" } });
    scoutRow = { ...scoutRow, status: "IDLE" };
  }
  if (mission && scoutRow && scoutRow.status !== mission.status) {
    await prisma.regionScout.updateMany({ where: { id: scoutRow.id }, data: { status: mission.status } });
    scoutRow = { ...scoutRow, status: mission.status };
  }

  const graph = hq || scoutRow || mission ? await regionGraphFor(worldId) : null;
  let candidates: RegionScoutStateView["candidates"] = [];
  if (hq && scoutRow && graph) {
    candidates = frontierCandidates(graph, scoutRow.regionKey, discoveredSet);
  }

  const terminal =
    !mission && scoutRow
      ? await prisma.regionScoutMission.findFirst(terminalEndingAt(player.id, scoutRow.regionKey))
      : null;
  const derivedPrevious = scoutRow
    ? previousRegionFrom(mission, terminal, scoutRow.regionKey)
    : null;
  // While RETURNING, the persisted destination is the only trustworthy
  // "previous": the converted route's origin is a segment start, not a region
  // the scout ever occupied. A return to camp has no meaningful previous.
  const previousRegionKey =
    mission?.status === RETURNING
      ? mission.targetRegionKey === hq?.tile.regionKey
        ? null
        : mission.targetRegionKey
      : derivedPrevious;

  const reason: RegionScoutStateView["reason"] = !hq
    ? "NO_SCOUT_HQ"
    : mission
      ? "SCOUT_BUSY"
      : candidates.length === 0
        ? "NO_FRONTIER"
        : null;

  return {
    hq: hq?.tile.regionKey ? { regionKey: hq.tile.regionKey, level: hq.level } : null,
    scout: scoutRow ? { regionKey: scoutRow.regionKey, status: scoutRow.status } : null,
    mission: mission ? missionView(mission) : null,
    discoveredRegionKeys: discovered,
    candidates,
    canLaunch: reason === null,
    reason,
    recall: recallOptionsFor(graph, {
      hqRegionKey: hq?.tile.regionKey ?? null,
      scoutRegionKey: scoutRow?.regionKey ?? null,
      mission,
      previousRegionKey,
      discovered: discoveredSet,
      now,
    }),
  };
}

/** POST /api/world/scout/missions — launch a sequential frontier mission. */
export async function launchRegionScoutMission(
  userId: string,
  targetRegionKey: string,
  now = Date.now(),
): Promise<{ mission: RegionScoutMissionView }> {
  if (!REGION_KEY_RE.test(targetRegionKey)) throw coded("Invalid region id.", "VALIDATION");
  const { player, worldId } = await loadRegionPlayer(userId);
  if (now > Number.MAX_SAFE_INTEGER) throw coded("Invalid server clock.", "VALIDATION");
  await advanceRegionScoutForPlayer(player.id, now);

  const [hq, discovered, active] = await Promise.all([
    hqFor(player.id, worldId),
    ensureDiscoveredRegionSet(player),
    activeMissionFor(player.id),
  ]);
  if (!hq?.tile.regionKey) {
    throw coded("Build a Scout Headquarters in a region you own before scouting.", "NO_SCOUT_HQ");
  }
  if (active) throw coded("Your scout is already on a mission.", "SCOUT_BUSY");
  if (discovered.has(targetRegionKey)) {
    throw coded("That region is already discovered.", "ALREADY_DISCOVERED");
  }

  const scout = await ensureScout(player.id, worldId, hq.tile.regionKey);
  if (scout.status !== "IDLE") throw coded("Your scout is already on a mission.", "SCOUT_BUSY");
  const graph = await regionGraphFor(worldId);
  const route = findScoutRoute(graph, scout.regionKey, targetRegionKey, discovered);
  if (!route || route.length < 2 || route[route.length - 1] !== targetRegionKey) {
    throw coded(
      "That region is not on your frontier. Scouts must cross known land and stop at the first unexplored region.",
      "NOT_FRONTIER",
    );
  }

  const edges = route.length - 1;
  const departsMs = now;
  const arrivesMs = departsMs + edges * gameConfig.regionScouting.msPerEdge;
  const discoveryEndsMs = arrivesMs + gameConfig.regionScouting.discoveryMs;

  const created = await prisma.$transaction(async (tx) => {
    const claimed = await tx.regionScout.updateMany({
      where: { id: scout.id, status: "IDLE" },
      data: { status: MOVING },
    });
    if (claimed.count === 0) throw coded("Your scout is already on a mission.", "SCOUT_BUSY");
    const stillActive = await tx.regionScoutMission.count({
      where: { playerId: player.id, status: { in: [...ACTIVE_STATUSES] } },
    });
    if (stillActive > 0) throw coded("Your scout is already on a mission.", "SCOUT_BUSY");
    return tx.regionScoutMission.create({
      data: {
        playerId: player.id,
        worldId,
        scoutId: scout.id,
        originRegionKey: scout.regionKey,
        targetRegionKey,
        route: route as Prisma.InputJsonValue,
        routeIndex: 0,
        status: MOVING,
        departsAt: new Date(departsMs),
        arrivesAt: new Date(arrivesMs),
        discoveryEndsAt: new Date(discoveryEndsMs),
      },
    });
  });

  return { mission: missionView(created) };
}

/**
 * Phase 28.1 / recall fix - POST /api/world/scout/recall.
 *
 * Recall is a real timed return, never a teleport, and it now requires an
 * explicit `destination`:
 *  - `hq`: the Scout HQ, as in Phase 28.1;
 *  - `previous`: the region the scout actually occupied before its current
 *    one, derived from the persisted mission history (or the active mission's
 *    origin). It is never the current region, a waypoint, the spawn, or a
 *    client-supplied region id.
 *
 * An ACTIVE MOVING/DISCOVERING mission is converted in place to RETURNING,
 * keeping its row and starting from the scout's current interpolated spot. An
 * IDLE scout starts one fresh RETURNING mission. A scout already at the
 * requested destination is an idempotent no-op; a mission already RETURNING to
 * the same destination is returned as-is. A different destination while
 * RETURNING is refused with SCOUT_RETURN_LOCKED instead of silently re-routing.
 *
 * The route is discovered-only (plus the scout's current frontier segment), so
 * a return can never cross or reveal unknown regions. Arrival grants no
 * discovery. Every timestamp is server-side.
 */
export async function recallRegionScout(
  userId: string,
  destination: RecallDestination,
  now = Date.now(),
): Promise<{
  id: string;
  status: "IDLE" | "RETURNING";
  regionKey: string;
  recalled: boolean;
  destination: RecallDestination;
  targetRegionKey: string;
  mission: RegionScoutMissionView | null;
}> {
  const { player, worldId } = await loadRegionPlayer(userId);
  await advanceRegionScoutForPlayer(player.id, now);

  const [hq, discovered, graph] = await Promise.all([
    hqFor(player.id, worldId),
    ensureDiscoveredRegionSet(player),
    regionGraphFor(worldId),
  ]);
  if (destination === "hq" && !hq?.tile.regionKey) {
    throw coded("Build a Scout Headquarters before recalling a scout.", "NO_SCOUT_HQ");
  }

  return prisma.$transaction(async (tx) => {
    // Re-read HQ, scout and mission at the write boundary. A concurrent launch
    // wins via the conditional scout update below, never via a fabricated move.
    const hqNow =
      destination === "hq"
        ? await tx.territoryBuilding.findFirst({
            where: { type: "scout_hq", tile: { worldId, ownerPlayerId: player.id } },
            select: { tile: { select: { regionKey: true } } },
            orderBy: { createdAt: "asc" },
          })
        : null;
    const hqRegionKey = hqNow?.tile.regionKey ?? null;
    if (destination === "hq" && !hqRegionKey) {
      throw coded("Build a Scout Headquarters before recalling a scout.", "NO_SCOUT_HQ");
    }
    const scout = await tx.regionScout.findUnique({
      where: { playerId: player.id },
      select: { id: true, regionKey: true, status: true },
    });
    if (!scout) throw coded("No scout is stationed in this realm.", "NO_SCOUT");

    const active = await tx.regionScoutMission.findFirst({
      where: { playerId: player.id, status: { in: [...ACTIVE_STATUSES] } },
      orderBy: { createdAt: "desc" },
    });
    const terminal = active
      ? null
      : await tx.regionScoutMission.findFirst(terminalEndingAt(player.id, scout.regionKey));
    const previousRegionKey = previousRegionFrom(active, terminal, scout.regionKey);
    const ack = (
      status: "IDLE" | "RETURNING",
      recalled: boolean,
      target: string,
      mission: RegionScoutMissionView | null,
    ) => ({
      id: scout.id,
      status,
      regionKey: scout.regionKey,
      recalled,
      destination,
      targetRegionKey: target,
      mission,
    });

    if (active) {
      if (active.status === RETURNING) {
        // The persisted destination is authoritative. Re-deriving "previous"
        // from the converted route would point at the segment start and could
        // silently re-route an in-flight return.
        const activeDestination =
          hqRegionKey && active.targetRegionKey === hqRegionKey ? "hq" : "previous";
        if (activeDestination === destination) {
          return ack("RETURNING", false, active.targetRegionKey, missionView(active));
        }
        throw coded(
          "This scout is already returning to another region. Wait for that return to finish.",
          "SCOUT_RETURN_LOCKED",
        );
      }
      const targetRegionKey =
        destination === "hq" ? hqRegionKey : active.originRegionKey || null;
      if (!targetRegionKey) {
        throw coded("No previous region is recorded for this scout.", "NO_PREVIOUS_REGION");
      }
      const plan = activeReturnPlan(graph, active, targetRegionKey, discovered, now);
      if (!plan) {
        throw coded(
          destination === "hq"
            ? "No known route back to your Scout HQ."
            : "No known route back to the previous region.",
          destination === "hq" ? "NO_ROUTE" : "NO_PREVIOUS_ROUTE",
        );
      }
      const claimed = await tx.regionScoutMission.updateMany({
        where: { id: active.id, status: active.status },
        data: {
          originRegionKey: plan.originRegionKey,
          targetRegionKey: plan.targetRegionKey,
          route: plan.route as Prisma.InputJsonValue,
          routeIndex: 0,
          startFraction: plan.startFraction,
          status: RETURNING,
          departsAt: plan.departsAt,
          arrivesAt: plan.arrivesAt,
          discoveryEndsAt: plan.arrivesAt,
          completedAt: null,
          cancelledAt: null,
        },
      });
      if (claimed.count === 0) {
        const latest = await tx.regionScoutMission.findUnique({ where: { id: active.id } });
        if (latest?.status === RETURNING && latest.targetRegionKey === targetRegionKey) {
          return ack("RETURNING", false, targetRegionKey, missionView(latest));
        }
        if (latest?.status === RETURNING) {
          throw coded(
            "This scout is already returning to another region. Wait for that return to finish.",
            "SCOUT_RETURN_LOCKED",
          );
        }
        throw coded("Your scout is already on a mission.", "SCOUT_BUSY");
      }
      await tx.regionScout.updateMany({
        where: { id: scout.id },
        data: { status: RETURNING },
      });
      await tx.gameEventLog.create({
        data: {
          playerId: player.id,
          actorType: "USER",
          eventType: "scout.region.recalled",
          payload: {
            scoutId: scout.id,
            missionId: active.id,
            destination,
            fromRegion: plan.originRegionKey,
            toRegion: plan.targetRegionKey,
            route: plan.route,
            startFraction: plan.startFraction,
            arrivesAt: plan.arrivesAt.toISOString(),
          } as Prisma.InputJsonValue,
        },
      });
      const updated = await tx.regionScoutMission.findUniqueOrThrow({ where: { id: active.id } });
      return ack("RETURNING", true, plan.targetRegionKey, missionView(updated));
    }

    const targetRegionKey = destination === "hq" ? hqRegionKey : previousRegionKey;
    if (!targetRegionKey) {
      throw coded("No previous region is recorded for this scout.", "NO_PREVIOUS_REGION");
    }
    if (scout.regionKey === targetRegionKey) {
      return ack("IDLE", false, targetRegionKey, null);
    }

    const plan = idleReturnPlan(graph, scout.regionKey, targetRegionKey, discovered, now);
    if (!plan) {
      throw coded(
        destination === "hq"
          ? "No known route back to your Scout HQ."
          : "No known route back to the previous region.",
        destination === "hq" ? "NO_ROUTE" : "NO_PREVIOUS_ROUTE",
      );
    }
    const claimed = await tx.regionScout.updateMany({
      where: { id: scout.id, status: "IDLE" },
      data: { status: RETURNING },
    });
    if (claimed.count === 0) {
      const concurrent = await tx.regionScoutMission.findFirst({
        where: { playerId: player.id, status: { in: [...ACTIVE_STATUSES] } },
        orderBy: { createdAt: "desc" },
      });
      if (concurrent?.status === RETURNING && concurrent.targetRegionKey === targetRegionKey) {
        return ack("RETURNING", false, targetRegionKey, missionView(concurrent));
      }
      if (concurrent?.status === RETURNING) {
        throw coded(
          "This scout is already returning to another region. Wait for that return to finish.",
          "SCOUT_RETURN_LOCKED",
        );
      }
      throw coded("Your scout is already on a mission.", "SCOUT_BUSY");
    }
    const stillActive = await tx.regionScoutMission.count({
      where: { playerId: player.id, status: { in: [...ACTIVE_STATUSES] } },
    });
    if (stillActive > 0) {
      const concurrent = await tx.regionScoutMission.findFirst({
        where: { playerId: player.id, status: { in: [...ACTIVE_STATUSES] } },
        orderBy: { createdAt: "desc" },
      });
      if (concurrent?.status === RETURNING && concurrent.targetRegionKey === targetRegionKey) {
        return ack("RETURNING", false, targetRegionKey, missionView(concurrent));
      }
      if (concurrent?.status === RETURNING) {
        throw coded(
          "This scout is already returning to another region. Wait for that return to finish.",
          "SCOUT_RETURN_LOCKED",
        );
      }
      throw coded("Your scout is already on a mission.", "SCOUT_BUSY");
    }
    const created = await tx.regionScoutMission.create({
      data: {
        playerId: player.id,
        worldId,
        scoutId: scout.id,
        originRegionKey: plan.originRegionKey,
        targetRegionKey: plan.targetRegionKey,
        route: plan.route as Prisma.InputJsonValue,
        routeIndex: 0,
        startFraction: plan.startFraction,
        status: RETURNING,
        departsAt: plan.departsAt,
        arrivesAt: plan.arrivesAt,
        discoveryEndsAt: plan.arrivesAt,
      },
    });
    await tx.gameEventLog.create({
      data: {
        playerId: player.id,
        actorType: "USER",
        eventType: "scout.region.recalled",
        payload: {
          scoutId: scout.id,
          missionId: created.id,
          destination,
          fromRegion: scout.regionKey,
          toRegion: plan.targetRegionKey,
          route: plan.route,
          arrivesAt: plan.arrivesAt.toISOString(),
        } as Prisma.InputJsonValue,
      },
    });
    return ack("RETURNING", true, targetRegionKey, missionView(created));
  });
}

/**
 * POST /api/world/scout/missions/:id/cancel — "cancel the outward trip and head
 * to an explicit destination". Phase 28.1 converts the active mission into the
 * same timed RETURNING trip as recall; it never teleports the scout. The recall fix
 * requires `destination`:
 *  - `hq`: the Scout HQ;
 *  - `previous`: the region this mission departed (`originRegionKey`), which is
 *    the authoritative previous region for an active leg.
 * Cancelling an already-returning mission is idempotent for the same target and
 * locked (`SCOUT_RETURN_LOCKED`) for a different one.
 */
export async function cancelRegionScoutMission(
  userId: string,
  missionId: string,
  destination: RecallDestination,
  now = Date.now(),
): Promise<{
  id: string;
  status: string;
  destination: RecallDestination;
  targetRegionKey: string;
  mission: RegionScoutMissionView | null;
}> {
  const { player, worldId } = await loadRegionPlayer(userId);
  await advanceRegionScoutForPlayer(player.id, now);
  const [hq, discovered, graph] = await Promise.all([
    hqFor(player.id, worldId),
    ensureDiscoveredRegionSet(player),
    regionGraphFor(worldId),
  ]);
  return prisma.$transaction(async (tx) => {
    // Ownership is checked before any destination/HQ precondition so a foreign
    // mission ID is always an opaque NOT_FOUND.
    const mission = await tx.regionScoutMission.findFirst({
      where: { id: missionId, playerId: player.id },
    });
    if (!mission) throw coded("Scout mission not found.", "NOT_FOUND");
    const ack = (status: string, target: string, view: RegionScoutMissionView | null) => ({
      id: mission.id,
      status,
      destination,
      targetRegionKey: target,
      mission: view,
    });
    if (mission.status === CANCELLED) {
      return ack(CANCELLED, mission.targetRegionKey, missionView(mission));
    }
    if (mission.status === RETURNING) {
      // Use the persisted destination, not a "previous" re-derived from the
      // converted route: that would point at the segment start and could
      // silently re-route an in-flight return.
      const activeDestination =
        hq?.tile.regionKey && mission.targetRegionKey === hq.tile.regionKey ? "hq" : "previous";
      if (activeDestination !== destination) {
        throw coded(
          "This scout is already returning to another region. Wait for that return to finish.",
          "SCOUT_RETURN_LOCKED",
        );
      }
      return ack(RETURNING, mission.targetRegionKey, missionView(mission));
    }
    if (mission.status !== MOVING && mission.status !== DISCOVERING) {
      throw coded("That scout mission has already finished.", "NOT_ACTIVE");
    }
    if (destination === "hq" && !hq?.tile.regionKey) {
      throw coded("Build a Scout Headquarters before recalling a scout.", "NO_SCOUT_HQ");
    }
    const targetRegionKey =
      destination === "hq" ? (hq?.tile.regionKey ?? null) : mission.originRegionKey || null;
    if (!targetRegionKey) {
      throw coded("No previous region is recorded for this scout.", "NO_PREVIOUS_REGION");
    }
    const plan = activeReturnPlan(graph, mission, targetRegionKey, discovered, now);
    if (!plan) {
      throw coded(
        destination === "hq"
          ? "No known route back to your Scout HQ."
          : "No known route back to the previous region.",
        destination === "hq" ? "NO_ROUTE" : "NO_PREVIOUS_ROUTE",
      );
    }
    const claimed = await tx.regionScoutMission.updateMany({
      where: { id: mission.id, status: { in: [MOVING, DISCOVERING] } },
      data: {
        originRegionKey: plan.originRegionKey,
        targetRegionKey: plan.targetRegionKey,
        route: plan.route as Prisma.InputJsonValue,
        routeIndex: 0,
        startFraction: plan.startFraction,
        status: RETURNING,
        departsAt: plan.departsAt,
        arrivesAt: plan.arrivesAt,
        discoveryEndsAt: plan.arrivesAt,
        completedAt: null,
        cancelledAt: null,
      },
    });
    if (claimed.count === 0) {
      const latest = await tx.regionScoutMission.findUnique({ where: { id: mission.id } });
      if (latest?.status === RETURNING) {
        const latestDestination =
          hq?.tile.regionKey && latest.targetRegionKey === hq.tile.regionKey ? "hq" : "previous";
        if (latestDestination === destination) {
          return ack(RETURNING, latest.targetRegionKey, missionView(latest));
        }
        throw coded(
          "This scout is already returning to another region. Wait for that return to finish.",
          "SCOUT_RETURN_LOCKED",
        );
      }
      throw coded("That scout mission has already finished.", "NOT_ACTIVE");
    }
    await tx.regionScout.updateMany({
      where: { id: mission.scoutId, playerId: player.id },
      data: { status: RETURNING },
    });
    await tx.gameEventLog.create({
      data: {
        playerId: player.id,
        actorType: "USER",
        eventType: "scout.region.recalled",
        payload: {
          scoutId: mission.scoutId,
          missionId: mission.id,
          destination,
          fromRegion: plan.originRegionKey,
          toRegion: plan.targetRegionKey,
          route: plan.route,
          startFraction: plan.startFraction,
          arrivesAt: plan.arrivesAt.toISOString(),
          reason: "cancelled-outward",
        } as Prisma.InputJsonValue,
      },
    });
    const updated = await tx.regionScoutMission.findUniqueOrThrow({ where: { id: mission.id } });
    return ack(RETURNING, plan.targetRegionKey, missionView(updated));
  });
}
