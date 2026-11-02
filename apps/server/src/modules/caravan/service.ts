import { Prisma } from "@prisma/client";
import { prisma } from "../../app.js";
import { gameConfig } from "../../game/config.js";
import { armyStats } from "../../game/army/config.js";
import { TERRAIN_MOVE_COST } from "../../game/world/pathing.js";
import { chebyshev } from "../../game/world/coords.js";
import { commandBonusFor } from "../heroes/service.js";
import { spendResourcesAtomic } from "../economy/service.js";
import { gridWorldOf } from "../world/resolve.js";

function coded(message: string, code: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

const dec = (v: unknown): number => Number(v as number);

// ---------------------------------------------------------------------------
// Tuning. Documented where players can read the rules (caravan panel).
export const CARAVAN_MS_PER_COST = 30_000;
export const CARAVAN_MIN_MS = 60_000;
export const CARAVAN_MAX_MS = 12 * 3_600_000;
/** How close an interceptor's army must be to the caravan's position. */
export const INTERCEPT_RANGE = 8;
/** Paper escort for an unescorted caravan (a driver with a cudgel). */
export const UNESCORTED_DEFENSE = 5;
/**
 * Capture distribution after a WON interception. Sums to exactly 1:
 *  - 0.333 captured: the cargo changes hands, exactly once;
 *  - 0.333 destroyed: scattered and burned, gone for everyone;
 *  - 0.334 survives: the caravan limps on with its cargo intact.
 */
export const CAPTURE_SHARE = 1 / 3;
export const DESTROY_SHARE = 1 / 3;

export type CargoInput = {
  gold?: number;
  resources?: Record<string, number>;
  items?: string[];
};

export type Cargo = {
  gold: number;
  resources: Record<string, number>;
  items: string[];
};

function cleanCargo(input: CargoInput): Cargo {
  const gold = Math.floor(input.gold ?? 0);
  if (gold < 0) throw coded("Negative cargo.", "VALIDATION");
  const resources: Record<string, number> = {};
  for (const [k, v] of Object.entries(input.resources ?? {})) {
    const n = Math.floor(Number(v) || 0);
    if (n < 0) throw coded("Negative cargo.", "VALIDATION");
    if (n > 0) resources[k] = n;
  }
  const items = [...new Set(input.items ?? [])];
  return { gold, resources, items };
}

/** Route-aware caravan time: terrain cost along the path, slower than armies. */
export function caravanDurationMs(routeCost: number): number {
  return Math.max(CARAVAN_MIN_MS, Math.min(CARAVAN_MAX_MS, Math.round(routeCost * CARAVAN_MS_PER_COST)));
}

type TerrainFn = (x: number, y: number) => string | null;

async function routeBetween(worldId: string, size: number, from: { x: number; y: number }, to: { x: number; y: number }) {
  const { findRoute } = await import("../../game/world/pathing.js");
  const margin = 8;
  const box = {
    minX: Math.max(0, Math.min(from.x, to.x) - margin),
    maxX: Math.min(size - 1, Math.max(from.x, to.x) + margin),
    minY: Math.max(0, Math.min(from.y, to.y) - margin),
    maxY: Math.min(size - 1, Math.max(from.y, to.y) + margin),
  };
  const rows = await prisma.tile.findMany({
    where: { worldId, x: { gte: box.minX, lte: box.maxX }, y: { gte: box.minY, lte: box.maxY } },
    select: { x: true, y: true, terrain: true },
  });
  const at = new Map(rows.map((r) => [`${r.x},${r.y}`, r.terrain]));
  const terrainAt: TerrainFn = (x, y) => at.get(`${x},${y}`) ?? null;
  // Outside the box reads as water (impassable), same contract as marches.
  const bounded: TerrainFn = (x, y) => {
    if (x < box.minX || x > box.maxX || y < box.minY || y > box.maxY) return "water";
    return terrainAt(x, y) ?? "water";
  };
  void TERRAIN_MOVE_COST;
  const route = findRoute(size, bounded as (x: number, y: number) => "plains", from, to);
  return route;
}

/**
 * Shared route planner for anything that rolls: returns the waypoint path,
 * its cost, and the caravan travel time. Read-only (tiles are never written).
 */
export async function planCaravanRoute(
  worldId: string,
  size: number,
  from: { x: number; y: number },
  to: { x: number; y: number },
): Promise<{ path: { x: number; y: number }[]; cost: number; durationMs: number } | null> {
  const route = await routeBetween(worldId, size, from, to);
  if (!route) return null;
  return { path: route.path, cost: route.cost, durationMs: caravanDurationMs(route.cost) };
}

async function playerOf(userId: string) {
  const player = await prisma.player.findUnique({ where: { userId } });
  if (!player) throw coded("No character yet.", "NO_PLAYER");
  return player;
}

async function caravanOrigin(playerId: string): Promise<{ x: number; y: number }> {
  const army = await prisma.army.findUnique({ where: { playerId }, select: { locationX: true, locationY: true } });
  if (army && army.locationX !== null && army.locationY !== null) return { x: army.locationX, y: army.locationY };
  const capital = await prisma.tile.findFirst({ where: { ownerPlayerId: playerId, isCapital: true }, select: { x: true, y: true } });
  if (!capital) throw coded("No ground to dispatch from yet.", "NO_TERRITORY");
  return { x: capital.x, y: capital.y };
}

/** Snapshot of the ruler's current host strength for the escort. */
async function escortSnapshot(tx: Prisma.TransactionClient, playerId: string): Promise<{ power: number; by: string | null }> {
  const army = await tx.army.findUnique({ where: { playerId }, include: { units: true } });
  if (!army) return { power: 0, by: null };
  const comp = Object.fromEntries(army.units.map((u) => [u.type, u.count]));
  let power = armyStats(comp).attack;
  const cmd = await commandBonusFor(tx, playerId);
  if (cmd) {
    const hero = await tx.hero.findUnique({ where: { id: cmd.heroId } });
    power = Math.round(power * cmd.bonus.attackMult + (hero?.attack ?? 0));
  }
  const holder = await tx.player.findUnique({ where: { id: playerId }, select: { displayName: true } });
  return { power, by: holder?.displayName ?? null };
}

export type DispatchInput = {
  toX: number;
  toY: number;
  cargo: CargoInput;
  escort?: boolean;
  kind?: string;
  missionType?: string;
  missionId?: string;
};

/**
 * Dispatch a caravan. Reserves everything up front, in ONE transaction:
 * gold + resources are deducted, item rows are locked, and the caravan is
 * created TRAVELING. Nothing the caravan carries can be spent twice.
 */
export async function dispatchCaravan(userId: string, input: DispatchInput, now = Date.now()) {
  const player = await playerOf(userId);
  // Map Phase 13: raw-coordinate caravans are grid-only.
  const world = await gridWorldOf(prisma, player);
  if (!Number.isInteger(input.toX) || !Number.isInteger(input.toY) || input.toX < 0 || input.toY < 0 || input.toX >= world.size || input.toY >= world.size) {
    throw coded("Destination is outside the world.", "BAD_TARGET");
  }
  const cargo = cleanCargo(input.cargo);
  const cargoEmpty = cargo.gold <= 0 && Object.keys(cargo.resources).length === 0 && cargo.items.length === 0;
  if (cargoEmpty) throw coded("A caravan with no cargo goes nowhere.", "EMPTY_CARGO");
  const from = await caravanOrigin(player.id);
  if (from.x === input.toX && from.y === input.toY) throw coded("The caravan is already there.", "BAD_TARGET");

  const route = await routeBetween(world.id, world.size, from, { x: input.toX, y: input.toY });
  if (!route) throw coded("No passable route for the wagons.", "NO_ROUTE");
  const duration = caravanDurationMs(route.cost);

  return prisma.$transaction((tx) => dispatchInTx(tx, player, from, input, cargo, route, duration, now));
}

type RoutePlan = { path: { x: number; y: number }[]; cost: number };

async function dispatchInTx(
  tx: Prisma.TransactionClient,
  player: { id: string },
  from: { x: number; y: number },
  input: DispatchInput,
  cargo: Cargo,
  route: RoutePlan,
  duration: number,
  now: number,
) {
    // Reserve gold + resources (throws INSUFFICIENT when short).
    const costs: Record<string, number> = {};
    if (cargo.gold > 0) costs["gold"] = cargo.gold;
    for (const [k, v] of Object.entries(cargo.resources)) costs[k] = v;
    if (Object.keys(costs).length > 0) await spendResourcesAtomic(player.id, costs, tx);
    // Reserve item rows: must exist, be ours, unlocked and unworn-by-ruler...
    // worn-by-HERO gear may travel (it rides along); only market escrow blocks.
    if (cargo.items.length > 0) {
      const rows = await tx.inventoryItem.findMany({ where: { id: { in: cargo.items } } });
      if (rows.length !== cargo.items.length) throw coded("Cargo item not found.", "NO_ITEM");
      for (const r of rows) {
        if (r.playerId !== player.id || r.locked) throw coded("Cargo item unavailable.", "CARGO_LOCKED");
      }
      await tx.inventoryItem.updateMany({ where: { id: { in: cargo.items } }, data: { locked: true } });
    }
    let escortPower = 0;
    let escortedBy: string | null = null;
    if (input.escort) {
      const snap = await escortSnapshot(tx, player.id);
      if (snap.power <= 0) throw coded("No host to escort with.", "NO_ARMY");
      escortPower = snap.power;
      escortedBy = snap.by;
    }
    const caravan = await tx.caravan.create({
      data: {
        ownerId: player.id,
        kind: input.kind ?? "TRADE",
        status: "TRAVELING",
        fromX: from.x,
        fromY: from.y,
        toX: input.toX,
        toY: input.toY,
        route: route.path as unknown as Prisma.InputJsonValue,
        routeCost: route.cost,
        departsAt: new Date(now),
        arrivesAt: new Date(now + duration),
        cargoGold: cargo.gold,
        cargoResource: cargo.resources as Prisma.InputJsonValue,
        cargoItems: cargo.items as unknown as Prisma.InputJsonValue,
        escortPower,
        escortedBy,
        missionType: input.missionType ?? null,
        missionId: input.missionId ?? null,
      },
    });
    return {
      id: caravan.id,
      from,
      to: { x: input.toX, y: input.toY },
      departsAt: caravan.departsAt,
      arrivesAt: caravan.arrivesAt,
      durationMs: duration,
      escortPower,
      escortedBy,
    };
}

/** Same reservation + creation, joinable to a caller's transaction. */
export async function dispatchCaravanInTx(
  tx: Prisma.TransactionClient,
  userId: string,
  input: DispatchInput,
  now = Date.now(),
) {
  const player = await tx.player.findUniqueOrThrow({ where: { userId }, select: { id: true, worldId: true } });
  // Map Phase 13: raw-coordinate caravans are grid-only.
  const world = await gridWorldOf(tx, player);
  if (!Number.isInteger(input.toX) || !Number.isInteger(input.toY) || input.toX < 0 || input.toY < 0 || input.toX >= world.size || input.toY >= world.size) {
    throw coded("Destination is outside the world.", "BAD_TARGET");
  }
  const cargo = cleanCargo(input.cargo);
  const army = await tx.army.findUnique({ where: { playerId: player.id }, select: { locationX: true, locationY: true } });
  const from =
    army && army.locationX !== null && army.locationY !== null
      ? { x: army.locationX, y: army.locationY }
      : await tx.tile
          .findFirst({ where: { ownerPlayerId: player.id, isCapital: true }, select: { x: true, y: true } })
          .then((cap) => {
            if (!cap) throw coded("No ground to dispatch from yet.", "NO_TERRITORY");
            return { x: cap.x, y: cap.y };
          });
  if (from.x === input.toX && from.y === input.toY) throw coded("The caravan is already there.", "BAD_TARGET");
  // Route planning reads tiles outside the tx (read-only, same as marches).
  const route = await routeBetween(world.id, world.size, from, { x: input.toX, y: input.toY });
  if (!route) throw coded("No passable route for the wagons.", "NO_ROUTE");
  if (cargo.gold <= 0 && Object.keys(cargo.resources).length === 0 && cargo.items.length === 0) {
    throw coded("A caravan with no cargo goes nowhere.", "EMPTY_CARGO");
  }
  return dispatchInTx(tx, player, from, input, cargo, route, caravanDurationMs(route.cost), now);
}

export type CaravanView = {
  id: string;
  kind: string;
  status: string;
  from: { x: number; y: number };
  to: { x: number; y: number };
  departsAt: Date;
  arrivesAt: Date;
  progress: number;
  position: { x: number; y: number } | null;
  escorted: boolean;
  escortedBy: string | null;
  cargo?: Cargo;
  missionType: string | null;
  missionId: string | null;
  result: unknown;
};

function viewOf(row: {
  id: string;
  kind: string;
  status: string;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  departsAt: Date;
  arrivesAt: Date;
  route: unknown;
  cargoGold: number;
  cargoResource: unknown;
  cargoItems: unknown;
  escortPower: number;
  escortedBy: string | null;
  missionType: string | null;
  missionId: string | null;
  result: unknown;
}, includeCargo: boolean, now: number): CaravanView {
  const path = Array.isArray(row.route) ? (row.route as { x: number; y: number }[]) : [];
  const span = Math.max(1, row.arrivesAt.getTime() - row.departsAt.getTime());
  const progress = Math.max(0, Math.min(1, (now - row.departsAt.getTime()) / span));
  let position: { x: number; y: number } | null = null;
  if (path.length > 0) {
    const idx = Math.min(path.length - 1, Math.floor(progress * path.length));
    const p = path[idx]!;
    position = { x: p.x, y: p.y };
  }
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    from: { x: row.fromX, y: row.fromY },
    to: { x: row.toX, y: row.toY },
    departsAt: row.departsAt,
    arrivesAt: row.arrivesAt,
    progress,
    position,
    escorted: row.escortPower > 0,
    escortedBy: row.escortedBy,
    ...(includeCargo
      ? { cargo: { gold: row.cargoGold, resources: (row.cargoResource ?? {}) as Record<string, number>, items: (row.cargoItems ?? []) as string[] } }
      : {}),
    missionType: row.missionType,
    missionId: row.missionId,
    result: row.result,
  };
}

export async function listCaravans(userId: string, now = Date.now()) {
  const player = await playerOf(userId);
  const rows = await prisma.caravan.findMany({ where: { ownerId: player.id }, orderBy: { createdAt: "desc" }, take: 50 });
  return rows.map((r) => viewOf(r, true, now));
}

/** Public markers for the map: position and status, never cargo. */
export async function listCaravanMarkers(now = Date.now(), viewerId?: string) {
  // Map Phase 13: the marker feed is a grid-world surface; a region ruler gets
  // the clear refusal instead of another world's roads.
  if (viewerId) {
    const viewer = await prisma.player.findUnique({ where: { userId: viewerId }, select: { worldId: true } });
    if (viewer?.worldId) await gridWorldOf(prisma, viewer);
  }
  const rows = await prisma.caravan.findMany({
    where: { status: "TRAVELING" },
    select: {
      id: true, kind: true, status: true, fromX: true, fromY: true, toX: true, toY: true,
      departsAt: true, arrivesAt: true, route: true, escortPower: true, escortedBy: true,
      missionType: true, missionId: true, result: true, cargoGold: true, cargoResource: true,
      cargoItems: true, owner: { select: { displayName: true } },
    },
  });
  return rows.map((r) => ({ ...viewOf(r, false, now), owner: r.owner.displayName }));
}

export async function getCaravan(userId: string, id: string, now = Date.now()) {
  const player = await playerOf(userId);
  const row = await prisma.caravan.findUnique({ where: { id } });
  if (!row) throw coded("Caravan not found.", "NOT_FOUND");
  // Owners see everything; anyone else sees the public marker only.
  return viewOf(row, row.ownerId === player.id, now);
}

// ---------------------------------------------------------------------------
// Sweep: arrivals, returns, and mission handoffs. Mission owners (crafting,
// trade) run their own sweeps off ARRIVED rows, so this file never imports
// them and no import cycle can form.

export async function resolveDueCaravans(now = Date.now()): Promise<{ arrived: number; completed: number }> {
  const due = await prisma.caravan.findMany({
    where: { status: "TRAVELING", arrivesAt: { lte: new Date(now) } },
    select: { id: true },
  });
  let arrived = 0;
  let completed = 0;
  for (const row of due) {
    const claimed = await prisma.caravan.updateMany({
      where: { id: row.id, status: "TRAVELING" },
      data: { status: "ARRIVING" },
    });
    if (claimed.count === 0) continue;
    await prisma.$transaction(async (tx) => {
      const c = await tx.caravan.findUniqueOrThrow({ where: { id: row.id } });
      if (c.kind === "RETURN") {
        // Home: the wagons stand down. Cargo on a return leg belongs to the
        // mission that loaded it (trade settlement loads at the castle).
        await tx.caravan.update({
          where: { id: c.id },
          data: { status: "COMPLETED", resolvedAt: new Date(now), result: { ...(c.result as object ?? {}), completedAt: now } },
        });
        completed++;
        return;
      }
      const duration = Math.max(CARAVAN_MIN_MS, c.arrivesAt.getTime() - c.departsAt.getTime());
      await tx.caravan.update({
        where: { id: c.id },
        data: { status: "ARRIVED", resolvedAt: new Date(now), result: { ...(c.result as object ?? {}), arrivedAt: now } },
      });
      // The wagons turn around empty (missions load return cargo themselves).
      await tx.caravan.create({
        data: {
          ownerId: c.ownerId,
          kind: "RETURN",
          status: "TRAVELING",
          fromX: c.toX,
          fromY: c.toY,
          toX: c.fromX,
          toY: c.fromY,
          route: [...(Array.isArray(c.route) ? (c.route as { x: number; y: number }[]) : [])].reverse() as unknown as Prisma.InputJsonValue,
          routeCost: c.routeCost,
          departsAt: new Date(now),
          arrivesAt: new Date(now + duration),
          returnOfId: c.id,
        },
      });
      arrived++;
    });
  }
  return { arrived, completed };
}

// ---------------------------------------------------------------------------
// Interception. Only a TRAVELING caravan can be cut off, only by a ruler whose
// own host stands within INTERCEPT_RANGE of the wagons' current position, and
// each interception resolves at most once (conditional FAILED write wins the
// race; losers see a caravan that is no longer TRAVELING).

export type InterceptRolls = [battle: number, capture: number];

export async function interceptCaravan(
  userId: string,
  caravanId: string,
  rolls: InterceptRolls = [Math.random(), Math.random()],
  now = Date.now(),
) {
  const player = await playerOf(userId);
  const c = await prisma.caravan.findUnique({ where: { id: caravanId } });
  if (!c) throw coded("Caravan not found.", "NOT_FOUND");
  if (c.ownerId === player.id) throw coded("Those are your own wagons.", "OWN_CARAVAN");
  if (c.status !== "TRAVELING") throw coded("That caravan is beyond reach.", "CARAVAN_GONE");

  const where = viewOf(c, false, now).position;
  if (!where) throw coded("That caravan is beyond reach.", "CARAVAN_GONE");
  const hunter = await prisma.army.findUnique({ where: { playerId: player.id }, include: { units: true } });
  const hx = hunter?.locationX;
  const hy = hunter?.locationY;
  if (hx === null || hx === undefined || hy === null || hy === undefined) {
    throw coded("Your host must be mustered on the map to intercept.", "NO_POSITION");
  }
  if (chebyshev({ x: hx, y: hy }, where) > INTERCEPT_RANGE) {
    throw coded("Your host is too far from those wagons.", "OUT_OF_RANGE");
  }
  const comp: Record<string, number> = {};
  for (const u of hunter?.units ?? []) comp[u.type] = (comp[u.type] ?? 0) + u.count;
  if (Object.values(comp).reduce((a, b) => a + b, 0) === 0) throw coded("Your host is empty.", "EMPTY_FORCE");

  const { resolveBattle } = await import("../../game/combat/resolve.js");
  const cmd = await commandBonusFor(prisma, player.id);
  // The escort fights as a token levy sized to its snapshot power; an
  // unescorted train gets the driver's cudgel (UNESCORTED_DEFENSE).
  const escort = c.escortPower > 0 ? c.escortPower : UNESCORTED_DEFENSE;
  const levy = Math.max(3, Math.min(200, Math.round(escort / 2)));
  const battle = resolveBattle({
    attackId: `intercept:${c.id}:${now}`,
    attackerUnits: comp,
    attackerMult: 0.75 + 0.5 * rolls[0],
    attackerArchetypeId: player.classId,
    attackerHero: cmd?.bonus ?? null,
    defenderUnits: { militia: levy },
    defenderMult: 1,
    defenderLevel: 1,
  });

  if (!battle.attackerWins) {
    const prior = (c.result ?? {}) as { attempts?: { by: string; at: number; outcome: string }[] };
    await prisma.caravan.update({
      where: { id: c.id },
      data: {
        result: {
          ...prior,
          attempts: [...(prior.attempts ?? []), { by: player.displayName, at: now, outcome: "REPELLED" }],
        } as unknown as Prisma.InputJsonValue,
      },
    });
    // The ambush costs the hunters their dead.
    await prisma.$transaction(async (tx) => {
      for (const [type, lost] of Object.entries(battle.attackerLosses)) {
        if ((lost as number) <= 0) continue;
        await tx.armyUnit.updateMany({
          where: { army: { playerId: player.id }, type, count: { gte: lost as number } },
          data: { count: { decrement: lost as number } },
        });
      }
    });
    return { outcome: "REPELLED" as const, losses: battle.attackerLosses };
  }

  // The ambush succeeds: the wagons are taken. Exactly one of three fates,
  // drawn once, on the documented shares.
  const claimed = await prisma.caravan.updateMany({
    where: { id: c.id, status: "TRAVELING" },
    data: { status: "RESOLVING" },
  });
  if (claimed.count === 0) throw coded("Those wagons are already taken.", "CARAVAN_GONE");
  const r = rolls[1];
  if (r < CAPTURE_SHARE + DESTROY_SHARE && r >= CAPTURE_SHARE) {
    // Destroyed: scattered and burned. Gone for everyone, exactly once.
    await prisma.$transaction(async (tx) => {
      const ids = (c.cargoItems ?? []) as string[];
      if (ids.length > 0) await tx.inventoryItem.deleteMany({ where: { id: { in: ids } } });
      await tx.caravan.update({
        where: { id: c.id },
        data: { status: "FAILED", resolvedAt: new Date(now), result: { outcome: "DESTROYED", by: player.displayName, at: now } },
      });
    });
    return { outcome: "DESTROYED" as const };
  }
  if (r < CAPTURE_SHARE) {
    // Captured: the whole cargo changes hands, exactly once.
    const gold = c.cargoGold;
    const resources = (c.cargoResource ?? {}) as Record<string, number>;
    const ids = (c.cargoItems ?? []) as string[];
    await prisma.$transaction(async (tx) => {
      if (gold > 0) {
        const row = await tx.playerResource.findUnique({ where: { playerId_type: { playerId: player.id, type: "gold" } } });
        if (row) await tx.playerResource.update({ where: { id: row.id }, data: { amount: dec(row.amount) + gold } });
      }
      for (const [type, amount] of Object.entries(resources)) {
        const row = await tx.playerResource.findUnique({ where: { playerId_type: { playerId: player.id, type } } });
        if (row) {
          await tx.playerResource.update({ where: { id: row.id }, data: { amount: dec(row.amount) + amount } });
        } else {
          await tx.playerResource.create({ data: { playerId: player.id, type, amount, lastCollectedAt: new Date(now) } });
        }
      }
      if (ids.length > 0) {
        await tx.inventoryItem.updateMany({ where: { id: { in: ids } }, data: { playerId: player.id, locked: false, equipped: false, equippedHeroId: null } });
      }
      await tx.caravan.update({
        where: { id: c.id },
        data: { status: "FAILED", resolvedAt: new Date(now), result: { outcome: "CAPTURED", by: player.id, at: now } },
      });
    });
    return { outcome: "CAPTURED" as const };
  }
  // Survived: the escort rallies and the wagons limp on with cargo intact.
  await prisma.caravan.update({
    where: { id: c.id, status: "RESOLVING" },
    data: { status: "TRAVELING", result: { outcome: "SURVIVED", by: player.displayName, at: now } },
  });
  return { outcome: "SURVIVED" as const };
}
