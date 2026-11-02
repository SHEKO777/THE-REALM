import { Prisma } from "@prisma/client";
import { prisma } from "../../app.js";
import { devResourcesEnabled } from "../../config/devResources.js";

function coded(message: string, code: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

const dec = (v: unknown): number => Number(v as number);

async function playerOf(userId: string) {
  const player = await prisma.player.findUnique({ where: { userId } });
  if (!player) throw coded("No character yet.", "NO_PLAYER");
  return player;
}

// Conditional gold move inside a tx. Returns false instead of throwing when
// the balance is insufficient (caller maps to INSUFFICIENT).
async function moveGold(
  tx: Prisma.TransactionClient,
  fromPlayerId: string,
  toPlayerId: string,
  amount: number,
): Promise<boolean> {
  if (amount <= 0) return true;
  if (devResourcesEnabled()) {
    // Development buyers pay no gold, but the ledger row must still exist and
    // the seller is credited exactly as in a normal purchase.
    const from = await tx.playerResource.findUnique({
      where: { playerId_type: { playerId: fromPlayerId, type: "gold" } },
    });
    if (!from) throw coded("Economy not initialized.", "NO_ECONOMY");
  } else {
    const taken = await tx.playerResource.updateMany({
      where: { playerId: fromPlayerId, type: "gold", amount: { gte: amount } },
      data: { amount: { decrement: amount } },
    });
    if (taken.count === 0) return false;
  }
  const to = await tx.playerResource.findUnique({ where: { playerId_type: { playerId: toPlayerId, type: "gold" } } });
  if (!to) throw coded("Economy not initialized.", "NO_ECONOMY");
  await tx.playerResource.update({
    where: { id: to.id },
    data: { amount: Math.round((dec(to.amount) + amount) * 1_000_000) / 1_000_000 },
  });
  return true;
}

export async function listMarket(status = "ACTIVE") {
  const rows = await prisma.marketListing.findMany({
    where: { status },
    orderBy: { createdAt: "desc" },
    take: 50,
    include: { seller: { select: { displayName: true } } },
  });
  return rows.map((r) => ({
    id: r.id,
    itemId: r.itemId,
    priceGold: r.priceGold,
    seller: r.seller.displayName,
    status: r.status,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function createListing(userId: string, inventoryItemId: string, priceGold: number) {
  if (!Number.isInteger(priceGold) || priceGold < 1 || priceGold > 1_000_000) {
    throw coded("Price must be 1-1000000 gold.", "VALIDATION");
  }
  const player = await playerOf(userId);
  return prisma.$transaction(async (tx) => {
    // Lock the exact row: only succeeds if owned, unlocked, unequipped.
    const locked = await tx.inventoryItem.updateMany({
      where: { id: inventoryItemId, playerId: player.id, locked: false, equipped: false },
      data: { locked: true },
    });
    if (locked.count === 0) throw coded("Item unavailable for listing.", "ITEM_LOCKED");
    const row = await tx.inventoryItem.findUniqueOrThrow({ where: { id: inventoryItemId } });
    const listing = await tx.marketListing.create({
      data: { sellerId: player.id, inventoryItemId: row.id, itemId: row.itemId, priceGold, status: "ACTIVE" },
    });
    await tx.gameEventLog.create({
      data: { playerId: player.id, actorType: "USER", eventType: "market.listed", payload: { listingId: listing.id, itemId: row.itemId, priceGold } as Prisma.InputJsonValue },
    });
    return { id: listing.id, itemId: row.itemId, priceGold };
  });
}

export async function cancelListing(userId: string, listingId: string) {
  const player = await playerOf(userId);
  return prisma.$transaction(async (tx) => {
    const listing = await tx.marketListing.findUnique({ where: { id: listingId } });
    if (!listing || listing.sellerId !== player.id) throw coded("Listing not found.", "NOT_FOUND");
    const closed = await tx.marketListing.updateMany({
      where: { id: listing.id, status: "ACTIVE" },
      data: { status: "CANCELLED" },
    });
    if (closed.count === 0) throw coded("Listing no longer active.", "LISTING_GONE");
    await tx.inventoryItem.update({ where: { id: listing.inventoryItemId }, data: { locked: false } });
    return { id: listing.id, status: "CANCELLED" };
  });
}

export async function buyListing(userId: string, listingId: string) {
  const player = await playerOf(userId);
  return prisma.$transaction(async (tx) => {
    // Claim the listing first: exactly one buyer wins the race.
    const claimed = await tx.marketListing.updateMany({
      where: { id: listingId, status: "ACTIVE" },
      data: { status: "SOLD" },
    });
    if (claimed.count === 0) throw coded("Listing no longer available.", "LISTING_GONE");
    const listing = await tx.marketListing.findUniqueOrThrow({ where: { id: listingId } });
    if (listing.sellerId === player.id) throw coded("Cannot buy your own listing.", "SELF_TRADE");
    if (!(await moveGold(tx, player.id, listing.sellerId, listing.priceGold))) {
      throw coded("Insufficient gold.", "INSUFFICIENT");
    }
    // Transfer the escrowed row (still locked, still owned by seller until now).
    const item = await tx.inventoryItem.findUniqueOrThrow({ where: { id: listing.inventoryItemId } });
    if (item.playerId !== listing.sellerId || !item.locked) throw coded("Escrow violated.", "ESCROW");
    await tx.inventoryItem.update({ where: { id: item.id }, data: { playerId: player.id, locked: false, equipped: false } });
    await tx.gameEventLog.create({
      data: {
        playerId: player.id, actorType: "USER", eventType: "market.bought",
        payload: { listingId, itemId: item.itemId, priceGold: listing.priceGold } as Prisma.InputJsonValue,
      },
    });
    return { id: listing.id, itemId: item.itemId, priceGold: listing.priceGold };
  });
}
