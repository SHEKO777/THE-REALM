import { planCaravanRoute } from "../caravan/service.js";
import { Prisma } from "@prisma/client";
import { prisma } from "../../app.js";
import { gridWorldOf } from "../world/resolve.js";
import { devResourcesEnabled } from "../../config/devResources.js";

function coded(message: string, code: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

const dec = (v: unknown): number => Number(v as number);

// Caravan trades settle only at a protected castle, after both deliveries
// land and both rulers confirm the delivered goods. States:
//   PROPOSED -> ACCEPTED -> IN_TRANSIT -> DELIVERED -> SETTLED
// plus terminal CANCELLED / EXPIRED / FAILED. Every forward step is a
// conditional write, so retries, sweeps and double clicks settle at most once.
export const TRADE_EXPIRY_MS = 48 * 3_600_000;

export type TradeItemRef = { inventoryItemId: string; itemId: string };
export type TradeOffer = { items: TradeItemRef[]; gold: number; resources: Record<string, number> };

const MAX_QTY = 1_000_000;

function normalizeResources(input: unknown): Record<string, number> {
  if (input === undefined || input === null) return {};
  if (typeof input !== "object") throw coded("Invalid resources.", "VALIDATION");
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (typeof k !== "string" || k.length === 0 || k.length > 32) throw coded("Invalid resources.", "VALIDATION");
    const n = typeof v === "number" ? Math.floor(v) : NaN;
    if (!Number.isInteger(n) || n < 0 || n > MAX_QTY) throw coded("Invalid resources.", "VALIDATION");
    if (n > 0) out[k] = n;
  }
  return out;
}

function normalizeOffer(input: unknown, allowEmpty: boolean): TradeOffer {
  if (typeof input !== "object" || input === null) throw coded("Invalid offer.", "VALIDATION");
  const o = input as { items?: unknown; gold?: unknown; resources?: unknown };
  const items = Array.isArray(o.items) ? o.items : [];
  const gold = (o.gold ?? 0) as number;
  if (!Number.isInteger(gold) || gold < 0 || gold > MAX_QTY) throw coded("Invalid gold amount.", "VALIDATION");
  if (items.length > 10) throw coded("Too many items.", "VALIDATION");
  const seen = new Set<string>();
  const refs: TradeItemRef[] = items.map((entry) => {
    if (typeof entry !== "object" || entry === null) throw coded("Invalid item.", "VALIDATION");
    const { inventoryItemId, itemId } = entry as { inventoryItemId?: unknown; itemId?: unknown };
    if (typeof inventoryItemId !== "string" || typeof itemId !== "string") throw coded("Invalid item.", "VALIDATION");
    if (seen.has(inventoryItemId)) throw coded("Duplicate item.", "VALIDATION");
    seen.add(inventoryItemId);
    return { inventoryItemId, itemId };
  });
  const resources = normalizeResources(o.resources);
  // The offer must carry value; the request side may be empty (a gift), in
  // which case that side satisfies delivery without wagons but must still
  // confirm the exchange.
  if (!allowEmpty && refs.length === 0 && gold === 0 && Object.keys(resources).length === 0) {
    throw coded("Offer must include something.", "VALIDATION");
  }
  return { items: refs, gold, resources };
}

async function lockItems(tx: Prisma.TransactionClient, playerId: string, refs: TradeItemRef[]): Promise<void> {
  for (const ref of refs) {
    const locked = await tx.inventoryItem.updateMany({
      where: { id: ref.inventoryItemId, playerId, locked: false, equipped: false },
      data: { locked: true },
    });
    if (locked.count === 0) throw coded("Offered item unavailable.", "ITEM_LOCKED");
    const row = await tx.inventoryItem.findUniqueOrThrow({ where: { id: ref.inventoryItemId } });
    if (row.itemId !== ref.itemId) throw coded("Offered item mismatch.", "VALIDATION");
  }
}

async function unlockItems(tx: Prisma.TransactionClient, refs: TradeItemRef[]): Promise<void> {
  for (const ref of refs) {
    await tx.inventoryItem.update({ where: { id: ref.inventoryItemId }, data: { locked: false } });
  }
}

async function deductGold(tx: Prisma.TransactionClient, playerId: string, amount: number): Promise<boolean> {
  if (amount <= 0) return true;
  if (devResourcesEnabled()) {
    const row = await tx.playerResource.findUnique({ where: { playerId_type: { playerId, type: "gold" } } });
    if (!row) throw coded("Economy not initialized.", "NO_ECONOMY");
    return true;
  }
  const taken = await tx.playerResource.updateMany({
    where: { playerId, type: "gold", amount: { gte: amount } },
    data: { amount: { decrement: amount } },
  });
  return taken.count === 1;
}

async function deductResources(tx: Prisma.TransactionClient, playerId: string, resources: Record<string, number>): Promise<void> {
  for (const [type, amount] of Object.entries(resources)) {
    if (devResourcesEnabled()) {
      const row = await tx.playerResource.findUnique({ where: { playerId_type: { playerId, type } } });
      if (!row) throw coded("Economy not initialized.", "NO_ECONOMY");
      continue;
    }
    const taken = await tx.playerResource.updateMany({
      where: { playerId, type, amount: { gte: amount } },
      data: { amount: { decrement: amount } },
    });
    if (taken.count === 0) throw coded(`Insufficient ${type}.`, "INSUFFICIENT");
  }
}

async function creditGold(tx: Prisma.TransactionClient, playerId: string, amount: number): Promise<void> {
  if (amount <= 0) return;
  const row = await tx.playerResource.findUnique({ where: { playerId_type: { playerId, type: "gold" } } });
  if (!row) throw coded("Economy not initialized.", "NO_ECONOMY");
  await tx.playerResource.update({
    where: { id: row.id },
    data: { amount: Math.round((dec(row.amount) + amount) * 1_000_000) / 1_000_000 },
  });
}

async function creditResources(tx: Prisma.TransactionClient, playerId: string, resources: Record<string, number>, now: number): Promise<void> {
  for (const [type, amount] of Object.entries(resources)) {
    if (amount <= 0) continue;
    const row = await tx.playerResource.findUnique({ where: { playerId_type: { playerId, type } } });
    if (row) {
      await tx.playerResource.update({
        where: { id: row.id },
        data: { amount: Math.round((dec(row.amount) + amount) * 1_000_000) / 1_000_000 },
      });
    } else {
      await tx.playerResource.create({ data: { playerId, type, amount, lastCollectedAt: new Date(now) } });
    }
  }
}

async function transferItem(tx: Prisma.TransactionClient, inventoryItemId: string, toPlayerId: string): Promise<void> {
  await tx.inventoryItem.update({
    where: { id: inventoryItemId },
    data: { playerId: toPlayerId, locked: false, equipped: false, equippedHeroId: null },
  });
}

type Side = "proposer" | "partner";

function sideOf(trade: { proposerId: string; partnerId: string }, playerId: string): Side | null {
  if (trade.proposerId === playerId) return "proposer";
  if (trade.partnerId === playerId) return "partner";
  return null;
}

export async function proposeTrade(userId: string, partnerDisplayName: string, offerInput: unknown, requestInput: unknown, castleId: string) {
  const offer = normalizeOffer(offerInput, false);
  const request = normalizeOffer(requestInput, true);
  const player = await prisma.player.findUnique({ where: { userId } });
  if (!player) throw coded("No character yet.", "NO_PLAYER");
  const partner = await prisma.player.findUnique({ where: { displayNameLower: partnerDisplayName.toLowerCase().trim() } });
  if (!partner) throw coded("Partner not found.", "NOT_FOUND");
  if (partner.id === player.id) throw coded("Cannot trade with yourself.", "SELF_TRADE");
  const castle = await prisma.tradeCastle.findUnique({ where: { id: castleId } });
  if (!castle) throw coded("Trade castle not found.", "NO_CASTLE");
  return prisma.$transaction(async (tx) => {
    await lockItems(tx, player.id, offer.items);
    if (!(await deductGold(tx, player.id, offer.gold))) throw coded("Insufficient gold for offer.", "INSUFFICIENT");
    await deductResources(tx, player.id, offer.resources);
    const trade = await tx.trade.create({
      data: {
        proposerId: player.id,
        partnerId: partner.id,
        castleId: castle.id,
        offerItems: offer.items as unknown as Prisma.InputJsonValue,
        offerGold: offer.gold,
        offerResources: offer.resources as unknown as Prisma.InputJsonValue,
        requestItems: request.items as unknown as Prisma.InputJsonValue,
        requestGold: request.gold,
        requestResources: request.resources as unknown as Prisma.InputJsonValue,
        status: "PROPOSED",
      },
    });
    await tx.gameEventLog.create({
      data: { playerId: player.id, actorType: "USER", eventType: "trade.proposed", payload: { tradeId: trade.id } as Prisma.InputJsonValue },
    });
    return { id: trade.id, status: "PROPOSED" };
  });
}

export async function acceptTrade(userId: string, tradeId: string, now = Date.now()) {
  const player = await prisma.player.findUnique({ where: { userId } });
  if (!player) throw coded("No character yet.", "NO_PLAYER");
  return prisma.$transaction(async (tx) => {
    // Claim first: exactly one accept wins.
    const claimed = await tx.trade.updateMany({
      where: { id: tradeId, partnerId: player.id, status: "PROPOSED" },
      data: { status: "ACCEPTED", expiresAt: new Date(now + TRADE_EXPIRY_MS) },
    });
    if (claimed.count === 0) throw coded("Trade not available.", "TRADE_INVALID");
    const trade = await tx.trade.findUniqueOrThrow({ where: { id: tradeId } });
    const request = {
      items: trade.requestItems as unknown as TradeItemRef[],
      gold: trade.requestGold,
      resources: (trade.requestResources as unknown as Record<string, number>) ?? {},
    };
    // Partner side reservation: lock requested items + deduct requested gold
    // and resources, mirroring the proposer's escrow at proposal time.
    await lockItems(tx, player.id, request.items);
    if (!(await deductGold(tx, player.id, request.gold))) throw coded("Insufficient gold.", "INSUFFICIENT");
    await deductResources(tx, player.id, request.resources);
    await tx.gameEventLog.create({
      data: { playerId: player.id, actorType: "USER", eventType: "trade.accepted", payload: { tradeId } as Prisma.InputJsonValue },
    });
    return { id: trade.id, status: "ACCEPTED" };
  });
}

/**
 * Dispatch this ruler's side: creates their caravan already laden with the
 * escrowed contribution, bound for the trade castle. Gold, resources and item
 * locks were taken at propose/accept time, so dispatch only moves the
 * accounting reference onto the wagons — never deducts twice.
 */
export async function dispatchTradeCaravan(userId: string, tradeId: string, now = Date.now()) {
  const player = await prisma.player.findUnique({ where: { userId } });
  if (!player) throw coded("No character yet.", "NO_PLAYER");
  return prisma.$transaction(async (tx) => {
    const trade = await tx.trade.findUnique({ where: { id: tradeId } });
    if (!trade) throw coded("Trade not found.", "NOT_FOUND");
    const side = sideOf(trade, player.id);
    if (!side) throw coded("Trade not found.", "NOT_FOUND");
    if (trade.status !== "ACCEPTED" && trade.status !== "IN_TRANSIT") throw coded("Trade is not awaiting wagons.", "TRADE_INVALID");
    if (!trade.castleId) throw coded("Trade has no castle.", "TRADE_INVALID");
    const field = side === "proposer" ? "proposerCaravanId" : "partnerCaravanId";
    if (trade[field]) throw coded("Your wagons are already on the road.", "ALREADY_DISPATCHED");
    const castle = await tx.tradeCastle.findUniqueOrThrow({ where: { id: trade.castleId } });
    // Map Phase 13: trade wagons ride the grid world only.
    const world = await gridWorldOf(tx, player);
    const army = await tx.army.findUnique({ where: { playerId: player.id }, select: { locationX: true, locationY: true } });
    let from = army && army.locationX !== null && army.locationY !== null ? { x: army.locationX, y: army.locationY } : null;
    if (!from) {
      const cap = await tx.tile.findFirst({ where: { ownerPlayerId: player.id, isCapital: true }, select: { x: true, y: true } });
      if (!cap) throw coded("No ground to dispatch from yet.", "NO_TERRITORY");
      from = { x: cap.x, y: cap.y };
    }
    const plan = await planCaravanRoute(world.id, world.size, from, { x: castle.x, y: castle.y });
    if (!plan) throw coded("No passable route for the wagons.", "NO_ROUTE");
    const isOffer = side === "proposer";
    const items = ((isOffer ? trade.offerItems : trade.requestItems) as unknown as TradeItemRef[]).map((r) => r.inventoryItemId);
    const gold = isOffer ? trade.offerGold : trade.requestGold;
    const resources = ((isOffer ? trade.offerResources : trade.requestResources) as unknown as Record<string, number>) ?? {};
    const caravan = await tx.caravan.create({
      data: {
        ownerId: player.id,
        kind: "TRADE",
        status: "TRAVELING",
        fromX: from.x,
        fromY: from.y,
        toX: castle.x,
        toY: castle.y,
        route: plan.path as unknown as Prisma.InputJsonValue,
        routeCost: plan.cost,
        departsAt: new Date(now),
        arrivesAt: new Date(now + plan.durationMs),
        cargoGold: gold,
        cargoResource: resources as Prisma.InputJsonValue,
        cargoItems: items as unknown as Prisma.InputJsonValue,
        missionType: "TRADE",
        missionId: trade.id,
      },
    });
    await tx.trade.update({
      where: { id: trade.id },
      data: { [field]: caravan.id, status: "IN_TRANSIT" },
    });
    return { id: trade.id, caravanId: caravan.id, arrivesAt: caravan.arrivesAt };
  });
}

export async function confirmTrade(userId: string, tradeId: string, now = Date.now()) {
  const player = await prisma.player.findUnique({ where: { userId } });
  if (!player) throw coded("No character yet.", "NO_PLAYER");
  return prisma.$transaction(async (tx) => {
    const trade = await tx.trade.findUnique({ where: { id: tradeId } });
    if (!trade) throw coded("Trade not found.", "NOT_FOUND");
    const side = sideOf(trade, player.id);
    if (!side) throw coded("Trade not found.", "NOT_FOUND");
    if (trade.status !== "DELIVERED") throw coded("Nothing to confirm yet.", "TRADE_INVALID");
    await tx.trade.update({
      where: { id: trade.id },
      data: side === "proposer" ? { proposerConfirm: true } : { partnerConfirm: true },
    });
    return { id: trade.id, confirmed: side };
  }).then(async (out) => {
    // Try to settle immediately so the confirmer sees the result; the sweep
    // remains the backstop for crashes between confirm and settle.
    await settleTrades(now);
    return out;
  });
}

function sideEmpty(trade: {
  offerItems: unknown;
  offerGold: number;
  offerResources: unknown;
  requestItems: unknown;
  requestGold: number;
  requestResources: unknown;
}, side: Side): boolean {
  const items = ((side === "proposer" ? trade.offerItems : trade.requestItems) as unknown as TradeItemRef[]);
  const gold = side === "proposer" ? trade.offerGold : trade.requestGold;
  const resources = ((side === "proposer" ? trade.offerResources : trade.requestResources) as unknown as Record<string, number>) ?? {};
  return items.length === 0 && gold === 0 && Object.keys(resources).length === 0;
}

/**
 * Promote fully-delivered trades and settle doubly-confirmed ones. Every step
 * is conditional, so the sweep, a confirmer's inline attempt, and retries all
 * converge on exactly one settlement.
 */
export async function settleTrades(now = Date.now()): Promise<{ delivered: number; settled: number; expired: number; failed: number }> {
  let delivered = 0;
  let settled = 0;
  let expired = 0;
  let failed = 0;

  // 1) Both wagons home at the castle -> DELIVERED (inspectable, confirmable).
  // A side promising nothing is satisfied without wagons (it must still
  // confirm the exchange explicitly).
  const transit = await prisma.trade.findMany({
    where: { status: "IN_TRANSIT" },
    select: { id: true, proposerCaravanId: true, partnerCaravanId: true },
  });
  for (const t of transit) {
    const full = await prisma.trade.findUnique({ where: { id: t.id } });
    if (!full || !full.proposerCaravanId || (!full.partnerCaravanId && !sideEmpty(full, "partner"))) continue;
    const ids = [full.proposerCaravanId, full.partnerCaravanId].filter((id): id is string => !!id);
    const cars = await prisma.caravan.findMany({ where: { id: { in: ids } }, select: { id: true, status: true } });
    const arrived = new Map(cars.map((c) => [c.id, c.status === "ARRIVED"]));
    const propOk = sideEmpty(full, "proposer") || arrived.get(full.proposerCaravanId) === true;
    const partOk = sideEmpty(full, "partner") || (full.partnerCaravanId ? arrived.get(full.partnerCaravanId) === true : false);
    if (propOk && partOk) {
      const done = await prisma.trade.updateMany({ where: { id: t.id, status: "IN_TRANSIT" }, data: { status: "DELIVERED" } });
      if (done.count > 0) delivered++;
    }
  }

  // 2) Doubly-confirmed deliveries settle atomically.
  const ready = await prisma.trade.findMany({
    where: { status: "DELIVERED", proposerConfirm: true, partnerConfirm: true },
    select: { id: true },
  });
  for (const t of ready) {
    if ((await settleOne(t.id, now))) settled++;
  }

  // 3) Expiry + failure refunds.
  const past = await prisma.trade.findMany({
    where: { status: { in: ["ACCEPTED", "IN_TRANSIT", "DELIVERED"] }, expiresAt: { lte: new Date(now) } },
    select: { id: true },
  });
  for (const t of past) {
    if (await expireOne(t.id, now)) expired++;
  }
  const doomed = await prisma.trade.findMany({
    where: { status: { in: ["IN_TRANSIT", "DELIVERED"] } },
    select: { id: true, proposerCaravanId: true, partnerCaravanId: true },
  });
  for (const t of doomed) {
    if (await failIfCaravanLost(t.id, now)) failed++;
  }
  // 4) Late arrivals on dead trades: wagons that reach the castle after
  // expiry/failure refund to their sender (never settle, never vanish).
  await refundDeadTradeArrivals(now);
  return { delivered, settled, expired, failed };
}

/** Refund ARRIVED cargo on terminal trades exactly once per caravan. */
async function refundDeadTradeArrivals(now: number): Promise<void> {
  const dead = await prisma.trade.findMany({
    where: { status: { in: ["EXPIRED", "FAILED"] } },
    select: { id: true, proposerCaravanId: true, partnerCaravanId: true },
  });
  for (const t of dead) {
    const ids = [t.proposerCaravanId, t.partnerCaravanId].filter((id): id is string => !!id);
    if (ids.length === 0) continue;
    await prisma.$transaction(async (tx) => {
      const cars = await tx.caravan.findMany({ where: { id: { in: ids }, status: "ARRIVED" } });
      for (const c of cars) {
        if ((c.result as { refunded?: boolean } | null)?.refunded) continue;
        await refundSide(tx, c.ownerId, c, now);
        await tx.caravan.update({
          where: { id: c.id },
          data: { result: { ...((c.result as object) ?? {}), refunded: true } },
        });
      }
    });
  }
}

async function settleOne(tradeId: string, now: number): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.trade.updateMany({
      where: { id: tradeId, status: "DELIVERED", proposerConfirm: true, partnerConfirm: true },
      data: { status: "SETTLING" },
    });
    if (claimed.count === 0) return false;
    const trade = await tx.trade.findUniqueOrThrow({ where: { id: tradeId } });
    if (!trade.proposerCaravanId || !trade.partnerCaravanId) {
      await tx.trade.update({ where: { id: tradeId }, data: { status: "DELIVERED" } });
      return false;
    }
    const cars = await tx.caravan.findMany({ where: { id: { in: [trade.proposerCaravanId, trade.partnerCaravanId].filter((id): id is string => !!id) } } });
    const arrived = new Map(cars.map((c) => [c.id, c.status === "ARRIVED"]));
    const propOk = sideEmpty(trade, "proposer") || (trade.proposerCaravanId ? arrived.get(trade.proposerCaravanId) === true : false);
    const partOk = sideEmpty(trade, "partner") || (trade.partnerCaravanId ? arrived.get(trade.partnerCaravanId) === true : false);
    if (!propOk || !partOk) {
      // A wagon moved on (or vanished) mid-settlement: stand down, stay DELIVERED.
      await tx.trade.update({ where: { id: tradeId }, data: { status: "DELIVERED" } });
      return false;
    }
    const offer = {
      items: trade.offerItems as unknown as TradeItemRef[],
      gold: trade.offerGold,
      resources: (trade.offerResources as unknown as Record<string, number>) ?? {},
    };
    const request = {
      items: trade.requestItems as unknown as TradeItemRef[],
      gold: trade.requestGold,
      resources: (trade.requestResources as unknown as Record<string, number>) ?? {},
    };
    // Crosswise swap. Every row/credit moves exactly once, inside this tx.
    for (const ref of offer.items) await transferItem(tx, ref.inventoryItemId, trade.partnerId);
    for (const ref of request.items) await transferItem(tx, ref.inventoryItemId, trade.proposerId);
    await creditGold(tx, trade.partnerId, offer.gold);
    await creditGold(tx, trade.proposerId, request.gold);
    await creditResources(tx, trade.partnerId, offer.resources, now);
    await creditResources(tx, trade.proposerId, request.resources, now);
    // Laden the homeward wagons with what their rulers received (display +
    // consistency for the return legs; ownership already moved above).
    const propRet = await tx.caravan.findFirst({ where: { returnOfId: trade.proposerCaravanId, status: "TRAVELING" } });
    if (propRet) {
      await tx.caravan.update({
        where: { id: propRet.id },
        data: {
          cargoGold: request.gold,
          cargoResource: request.resources as unknown as Prisma.InputJsonValue,
          cargoItems: request.items.map((r) => r.inventoryItemId) as unknown as Prisma.InputJsonValue,
        },
      });
    }
    const partRet = await tx.caravan.findFirst({ where: { returnOfId: trade.partnerCaravanId, status: "TRAVELING" } });
    if (partRet) {
      await tx.caravan.update({
        where: { id: partRet.id },
        data: {
          cargoGold: offer.gold,
          cargoResource: offer.resources as unknown as Prisma.InputJsonValue,
          cargoItems: offer.items.map((r) => r.inventoryItemId) as unknown as Prisma.InputJsonValue,
        },
      });
    }
    await tx.trade.update({ where: { id: tradeId }, data: { status: "SETTLED", settledAt: new Date(now) } });
    await tx.gameEventLog.create({
      data: { playerId: trade.proposerId, actorType: "SYSTEM", eventType: "trade.settled", payload: { tradeId } as Prisma.InputJsonValue },
    });
    return true;
  });
}

/** Refund one side's arrived cargo back to its sender (unlock + credit). */
async function refundSide(
  tx: Prisma.TransactionClient,
  ownerId: string,
  caravan: { cargoGold: number; cargoResource: unknown; cargoItems: unknown },
  now: number,
): Promise<void> {
  await creditGold(tx, ownerId, caravan.cargoGold);
  await creditResources(tx, ownerId, (caravan.cargoResource ?? {}) as Record<string, number>, now);
  const ids = (caravan.cargoItems ?? []) as string[];
  if (ids.length > 0) {
    await tx.inventoryItem.updateMany({ where: { id: { in: ids } }, data: { locked: false } });
  }
}

/** Refund one side's escrow (gold + resources + item locks from the trade row). */
async function refundEscrow(
  tx: Prisma.TransactionClient,
  ownerId: string,
  escrow: { items: TradeItemRef[]; gold: number; resources: Record<string, number> },
  now: number,
): Promise<void> {
  await creditGold(tx, ownerId, escrow.gold);
  await creditResources(tx, ownerId, escrow.resources, now);
  if (escrow.items.length > 0) {
    await tx.inventoryItem.updateMany({ where: { id: { in: escrow.items.map((r) => r.inventoryItemId) } }, data: { locked: false } });
  }
}

type TradeRow = {
  id: string;
  proposerId: string;
  partnerId: string;
  proposerCaravanId: string | null;
  partnerCaravanId: string | null;
  offerItems: unknown;
  offerGold: number;
  offerResources: unknown;
  requestItems: unknown;
  requestGold: number;
  requestResources: unknown;
};

function sideEscrow(
  trade: TradeRow,
  side: Side,
): { items: TradeItemRef[]; gold: number; resources: Record<string, number> } {
  return side === "proposer"
    ? {
        items: trade.offerItems as unknown as TradeItemRef[],
        gold: trade.offerGold,
        resources: (trade.offerResources as unknown as Record<string, number>) ?? {},
      }
    : {
        items: trade.requestItems as unknown as TradeItemRef[],
        gold: trade.requestGold,
        resources: (trade.requestResources as unknown as Record<string, number>) ?? {},
      };
}

/**
 * Final refund for one side of a dead trade, exactly once. Exactly one of:
 *  - its caravan FAILED: goods lost in the field, nothing to refund;
 *  - its caravan ARRIVED unrefunded: refund the cargo, mark refunded;
 *  - otherwise (still rolling, or never dispatched): refund the escrow now
 *    and mark the caravan (if any) refunded so its later arrival skips it.
 */
async function finalizeSide(tx: Prisma.TransactionClient, trade: TradeRow, side: Side, now: number): Promise<void> {
  const ownerId = side === "proposer" ? trade.proposerId : trade.partnerId;
  const caravanId = side === "proposer" ? trade.proposerCaravanId : trade.partnerCaravanId;
  const escrow = sideEscrow(trade, side);
  if (!caravanId) {
    await refundEscrow(tx, ownerId, escrow, now);
    return;
  }
  const c = await tx.caravan.findUnique({ where: { id: caravanId } });
  if (!c) {
    await refundEscrow(tx, ownerId, escrow, now);
    return;
  }
  if (c.status === "FAILED") return;
  if ((c.result as { refunded?: boolean } | null)?.refunded) return;
  if (c.status === "ARRIVED") {
    await refundSide(tx, ownerId, c, now);
  } else {
    await refundEscrow(tx, ownerId, escrow, now);
  }
  await tx.caravan.update({
    where: { id: c.id },
    data: { result: { ...((c.result as object) ?? {}), refunded: true } },
  });
}

async function expireOne(tradeId: string, now: number): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.trade.updateMany({
      where: { id: tradeId, status: { in: ["ACCEPTED", "IN_TRANSIT", "DELIVERED"] }, expiresAt: { lte: new Date(now) } },
      data: { status: "EXPIRING" },
    });
    if (claimed.count === 0) return false;
    const trade = await tx.trade.findUniqueOrThrow({ where: { id: tradeId } });
    // Finalize both sides: arrived cargo comes home, rolling wagons refund
    // from escrow now (their later arrival finds the refund mark and skips),
    // sides that never dispatched refund escrow. Lost caravans refund nothing.
    await finalizeSide(tx, trade, "proposer", now);
    await finalizeSide(tx, trade, "partner", now);
    await tx.trade.update({ where: { id: tradeId }, data: { status: "EXPIRED" } });
    await tx.gameEventLog.create({
      data: { playerId: trade.proposerId, actorType: "SYSTEM", eventType: "trade.expired", payload: { tradeId } as Prisma.InputJsonValue },
    });
    return true;
  });
}

async function failIfCaravanLost(tradeId: string, now: number): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const trade = await tx.trade.findUnique({ where: { id: tradeId } });
    if (!trade || (trade.status !== "IN_TRANSIT" && trade.status !== "DELIVERED")) return false;
    const ids = [trade.proposerCaravanId, trade.partnerCaravanId].filter((id): id is string => !!id);
    if (ids.length === 0) return false;
    const cars = await tx.caravan.findMany({ where: { id: { in: ids } } });
    if (!cars.some((c) => c.status === "FAILED")) return false;
    const claimed = await tx.trade.updateMany({
      where: { id: tradeId, status: { in: ["IN_TRANSIT", "DELIVERED"] } },
      data: { status: "FAILING" },
    });
    if (claimed.count === 0) return false;
    // The lost side's goods are gone (captured or burned by interception);
    // finalize the surviving side (arrived cargo home, or escrow back).
    const full = await tx.trade.findUniqueOrThrow({ where: { id: tradeId } });
    await finalizeSide(tx, full, "proposer", now);
    await finalizeSide(tx, full, "partner", now);
    await tx.trade.update({ where: { id: tradeId }, data: { status: "FAILED" } });
    await tx.gameEventLog.create({
      data: { playerId: trade.proposerId, actorType: "SYSTEM", eventType: "trade.failed", payload: { tradeId } as Prisma.InputJsonValue },
    });
    return true;
  });
}

export async function cancelTrade(userId: string, tradeId: string) {
  const player = await prisma.player.findUnique({ where: { userId } });
  if (!player) throw coded("No character yet.", "NO_PLAYER");
  return prisma.$transaction(async (tx) => {
    const trade = await tx.trade.findUnique({ where: { id: tradeId } });
    if (!trade || (trade.proposerId !== player.id && trade.partnerId !== player.id)) {
      throw coded("Trade not found.", "NOT_FOUND");
    }
    // Cancellation policy: freely while PROPOSED (either side); once ACCEPTED
    // only before any wagon rolls (full refund both sides, nothing moved yet).
    const cancellable =
      trade.status === "PROPOSED" ||
      (trade.status === "ACCEPTED" && !trade.proposerCaravanId && !trade.partnerCaravanId);
    if (!cancellable) throw coded("Trade already settled.", "TRADE_INVALID");
    const closed = await tx.trade.updateMany({
      where: { id: trade.id, status: trade.status },
      data: { status: "CANCELLED" },
    });
    if (closed.count === 0) throw coded("Trade already settled.", "TRADE_INVALID");
    // Refund both escrows (proposer always reserved; partner reserved on accept).
    const offer = {
      items: trade.offerItems as unknown as TradeItemRef[],
      gold: trade.offerGold,
      resources: (trade.offerResources as unknown as Record<string, number>) ?? {},
    };
    const request = {
      items: trade.requestItems as unknown as TradeItemRef[],
      gold: trade.requestGold,
      resources: (trade.requestResources as unknown as Record<string, number>) ?? {},
    };
    await unlockItems(tx, offer.items);
    await creditGold(tx, trade.proposerId, offer.gold);
    await creditResources(tx, trade.proposerId, offer.resources, Date.now());
    if (trade.status === "ACCEPTED") {
      await unlockItems(tx, request.items);
      await creditGold(tx, trade.partnerId, request.gold);
      await creditResources(tx, trade.partnerId, request.resources, Date.now());
    }
    return { id: trade.id, status: "CANCELLED" };
  });
}

export async function listTrades(userId: string) {
  const player = await prisma.player.findUnique({ where: { userId } });
  if (!player) throw coded("No character yet.", "NO_PLAYER");
  const rows = await prisma.trade.findMany({
    where: { OR: [{ proposerId: player.id }, { partnerId: player.id }] },
    orderBy: { createdAt: "desc" },
    take: 50,
    include: {
      proposer: { select: { displayName: true } },
      partner: { select: { displayName: true } },
      castle: { select: { id: true, name: true, x: true, y: true } },
    },
  });
  return rows.map((t) => ({
    id: t.id,
    proposer: t.proposer.displayName,
    partner: t.partner.displayName,
    outgoing: t.proposerId === player.id,
    offerItems: t.offerItems,
    offerGold: t.offerGold,
    offerResources: t.offerResources,
    requestItems: t.requestItems,
    requestGold: t.requestGold,
    requestResources: t.requestResources,
    status: t.status,
    castle: t.castle,
    proposerConfirm: t.proposerConfirm,
    partnerConfirm: t.partnerConfirm,
    proposerCaravanId: t.proposerCaravanId,
    partnerCaravanId: t.partnerCaravanId,
    expiresAt: t.expiresAt,
    settledAt: t.settledAt,
  }));
}
