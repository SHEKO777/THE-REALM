import { Prisma } from "@prisma/client";
import { prisma } from "../../app.js";
import {
  GEM_LEVEL_REWARD,
  RESOURCE_IDS,
  STARTING_BALANCES,
  type ResourceId,
} from "../../game/economy/config.js";
import { accrue, capFor, productionRateFor } from "../../game/economy/production.js";
import { getBuildingModifiers } from "../buildings/service.js";
import { archetypeModifiers } from "../../game/rulers/archetypes.js";
import { recordProgress } from "../quests/service.js";
import { devResourcesEnabled } from "../../config/devResources.js";

function coded(message: string, code: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

const dec = (v: unknown): number => Number(v as number);

export type EconomyView = {
  balances: Record<ResourceId, number>;
  ratesPerHour: Record<ResourceId, number>;
  caps: Record<ResourceId, number>;
  lastCollectedAt: string;
  collectableNow: Record<ResourceId, number>;
  /** Building levels backing each rate (0 = the resource is not produced yet). */
  productionLevels: Record<ResourceId, number>;
  /** Development-only: affordability/deductions are bypassed server-side. */
  devInfiniteResources: boolean;
};

// Amendment 2: strictly read-only. Never creates rows.
export async function getEconomy(userId: string, now = Date.now()): Promise<EconomyView> {
  const player = await prisma.player.findUnique({
    where: { userId },
    include: { resources: true },
  });
  if (!player) throw coded("No character yet.", "NO_PLAYER");
  if (player.resources.length !== RESOURCE_IDS.length) {
    throw coded("Economy not initialized.", "NO_ECONOMY");
  }
  // P6/P16: building + archetype modifiers applied once here (single point).
  const mods = await getBuildingModifiers(player.id);
  const arch = archetypeModifiers(player.classId);
  const balances = {} as Record<ResourceId, number>;
  const ratesPerHour = {} as Record<ResourceId, number>;
  const caps = {} as Record<ResourceId, number>;
  const collectableNow = {} as Record<ResourceId, number>;
  const productionLevels = {} as Record<ResourceId, number>;
  let oldest = Number.MAX_SAFE_INTEGER;
  for (const row of player.resources) {
    const type = row.type as ResourceId;
    const stored = dec(row.amount);
    const rate = productionRateFor(type, mods.productionLevels[type] ?? 0, player.level, player.classId);
    const cap = capFor(player.level, type, { caps: mods.caps, storageMult: arch.storageCapMult });
    const elapsed = now - row.lastCollectedAt.getTime();
    const preview = accrue(stored, rate, elapsed, cap);
    balances[type] = stored;
    ratesPerHour[type] = rate;
    caps[type] = cap;
    collectableNow[type] = preview.credited;
    productionLevels[type] = mods.productionLevels[type] ?? 0;
    oldest = Math.min(oldest, row.lastCollectedAt.getTime());
  }
  return {
    balances,
    ratesPerHour,
    caps,
    lastCollectedAt: new Date(oldest).toISOString(),
    collectableNow,
    productionLevels,
    devInfiniteResources: devResourcesEnabled(),
  };
}

export async function collect(userId: string, now = Date.now()) {
  return prisma.$transaction(async (tx) => {
    const player = await tx.player.findUnique({
      where: { userId },
      include: { resources: true },
    });
    if (!player) throw coded("No character yet.", "NO_PLAYER");
    if (player.resources.length !== RESOURCE_IDS.length) {
      throw coded("Economy not initialized.", "NO_ECONOMY");
    }
    const txMods = await getBuildingModifiers(player.id, tx);
    const arch = archetypeModifiers(player.classId);
    const credited = {} as Record<ResourceId, number>;
    const lostToCap = {} as Record<ResourceId, number>;
    for (const row of player.resources) {
      const type = row.type as ResourceId;
      const stored = dec(row.amount);
      const rate = productionRateFor(type, txMods.productionLevels[type] ?? 0, player.level, player.classId);
      const cap = capFor(player.level, type, { caps: txMods.caps, storageMult: arch.storageCapMult });
      const result = accrue(stored, rate, now - row.lastCollectedAt.getTime(), cap);
      await tx.playerResource.update({
        where: { id: row.id },
        data: { amount: result.amount, lastCollectedAt: new Date(now) },
      });
      credited[type] = result.credited;
      lostToCap[type] = result.lostToCap;
    }
    await tx.gameEventLog.create({
      data: {
        playerId: player.id,
        actorType: "USER",
        eventType: "economy.collect",
        payload: { credited, lostToCap } as Prisma.InputJsonValue,
      },
    });
    return { credited, lostToCap, playerId: player.id };
  }).then(async (result) => {
    await recordProgress(result.playerId, "collect");
    return { credited: result.credited, lostToCap: result.lostToCap };
  });
}

// Future sinks (claim/build/train) use this. Unrouted in P3 (amendment 4).
// Accepts an optional tx client so multi-step operations (build + deduct)
// commit atomically in one transaction.
export async function spendResourcesAtomic(
  playerId: string,
  costs: Partial<Record<ResourceId, number>>,
  db: Prisma.TransactionClient = prisma,
) {
  const run = async (tx: Prisma.TransactionClient) => {
    const rows = await tx.playerResource.findMany({ where: { playerId } });
    if (rows.length !== RESOURCE_IDS.length) throw coded("Economy not initialized.", "NO_ECONOMY");
    const devInfinite = devResourcesEnabled();
    const byType = new Map(rows.map((r) => [r.type, r]));
    if (!devInfinite) {
      for (const [type, cost] of Object.entries(costs)) {
        const row = byType.get(type);
        if (!row || dec(row.amount) < (cost ?? 0) - 1e-9) {
          throw coded(`Insufficient ${type}.`, "INSUFFICIENT");
        }
      }
      for (const [type, cost] of Object.entries(costs)) {
        const row = byType.get(type)!;
        const next = Math.round((dec(row.amount) - (cost ?? 0)) * 1_000_000) / 1_000_000;
        await tx.playerResource.update({ where: { id: row.id }, data: { amount: next } });
      }
    }
    await tx.gameEventLog.create({
      data: {
        playerId,
        actorType: "USER",
        eventType: "economy.spend",
        payload: { costs, ...(devInfinite ? { devInfiniteResources: true } : {}) } as Prisma.InputJsonValue,
      },
    });
  };
  // Called with a tx client inside a larger transaction: run inline (the outer
  // tx owns atomicity). Called standalone: wrap in our own transaction.
  if (db === prisma) return prisma.$transaction(run);
  return run(db);
}

// Idempotent level-up gem rewards (reliability requirement).
// Reconciles ALL levels 2..current: only missing rows are inserted (unique
// guard), gems granted per actually-inserted row. Safe to retry after any
// partial failure; concurrent retries deduplicate via P2002.
export async function applyLevelUpRewards(
  playerId: string,
): Promise<{ grantedLevels: number[]; gemsGranted: number }> {
  return prisma.$transaction(async (tx) => {
    const player = await tx.player.findUnique({
      where: { id: playerId },
      include: { resources: true, levelRewards: true },
    });
    if (!player) throw coded("No character yet.", "NO_PLAYER");
    const done = new Set(player.levelRewards.map((r) => r.level));
    const missing: number[] = [];
    for (let l = 2; l <= player.level; l++) {
      if (!done.has(l)) missing.push(l);
    }
    if (missing.length === 0) return { grantedLevels: [], gemsGranted: 0 };
    const gemsRow = player.resources.find((r) => r.type === "gems");
    if (!gemsRow) throw coded("Economy not initialized.", "NO_ECONOMY");
    const grantedLevels: number[] = [];
    for (const level of missing) {
      try {
        await tx.levelUpReward.create({ data: { playerId, level } });
        grantedLevels.push(level);
      } catch (e) {
        // Lost a race with a concurrent retry: row now exists, skip it.
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") continue;
        throw e;
      }
    }
    const gemsGranted = grantedLevels.length * GEM_LEVEL_REWARD;
    if (gemsGranted > 0) {
      const next = Math.round((dec(gemsRow.amount) + gemsGranted) * 1_000_000) / 1_000_000;
      await tx.playerResource.update({ where: { id: gemsRow.id }, data: { amount: next } });
      await tx.gameEventLog.create({
        data: {
          playerId,
          actorType: "SYSTEM",
          eventType: "economy.grant",
          payload: { reason: "level-up", levels: grantedLevels, gems: gemsGranted } as Prisma.InputJsonValue,
        },
      });
    }
    return { grantedLevels, gemsGranted };
  });
}

export { STARTING_BALANCES };
