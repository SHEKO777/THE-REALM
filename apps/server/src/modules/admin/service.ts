import { Prisma } from "@prisma/client";
import { prisma } from "../../app.js";
import { RESOURCE_IDS } from "../../game/economy/config.js";
import { spawnBossEvent } from "../events/service.js";

function coded(message: string, code: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

async function audit(adminUserId: string, action: string, target: string | null, payload: unknown) {
  await prisma.adminAuditLog.create({
    data: { adminUserId, action, target, payload: (payload ?? {}) as Prisma.InputJsonValue },
  });
}

export async function getOverview(adminUserId: string) {
  const [users, players, tiles, owned, marching, listings, bosses] = await Promise.all([
    prisma.user.count(),
    prisma.player.count(),
    prisma.tile.count(),
    prisma.tile.count({ where: { ownerPlayerId: { not: null } } }),
    prisma.attack.count({ where: { status: "MARCHING" } }),
    prisma.marketListing.count({ where: { status: "ACTIVE" } }),
    prisma.worldBoss.count({ where: { status: "ACTIVE" } }),
  ]);
  await audit(adminUserId, "overview.viewed", null, {});
  return { users, players, tiles, owned, marching, listings, bosses };
}

export async function searchPlayers(adminUserId: string, q: string, page: number) {
  if (!Number.isInteger(page) || page < 1 || page > 100) throw coded("Invalid page.", "VALIDATION");
  const query = q.trim().slice(0, 64);
  const where = query.length === 0
    ? {}
    : { OR: [{ displayName: { contains: query, mode: "insensitive" as const } }, { user: { email: { contains: query, mode: "insensitive" as const } } }] };
  const [total, rows] = await Promise.all([
    prisma.player.count({ where }),
    prisma.player.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * 20,
      take: 20,
      include: { user: { select: { email: true, role: true, createdAt: true } }, stats: true },
    }),
  ]);
  return {
    total, page, pageSize: 20,
    entries: rows.map((p) => ({
      id: p.id,
      displayName: p.displayName,
      email: p.user.email,
      role: p.user.role,
      classId: p.classId,
      level: p.level,
      power: p.stats?.power ?? 0,
      createdAt: p.createdAt.toISOString(),
    })),
  };
}

export async function grantResources(adminUserId: string, displayName: string, resource: string, amount: number) {
  if (!(RESOURCE_IDS as readonly string[]).includes(resource)) throw coded("Unknown resource.", "VALIDATION");
  if (!Number.isInteger(amount) || amount < 1 || amount > 100_000) throw coded("Amount must be 1-100000.", "VALIDATION");
  const player = await prisma.player.findUnique({ where: { displayNameLower: displayName.toLowerCase().trim() } });
  if (!player) throw coded("Player not found.", "NOT_FOUND");
  await prisma.$transaction(async (tx) => {
    const row = await tx.playerResource.findUnique({ where: { playerId_type: { playerId: player.id, type: resource } } });
    if (!row) throw coded("Economy not initialized.", "NO_ECONOMY");
    await tx.playerResource.update({
      where: { id: row.id },
      data: { amount: Math.round((Number(row.amount) + amount) * 1_000_000) / 1_000_000 },
    });
    await tx.gameEventLog.create({
      data: { playerId: player.id, actorType: "ADMIN", eventType: "economy.grant", payload: { reason: "admin", resource, amount } as Prisma.InputJsonValue },
    });
    await tx.adminAuditLog.create({
      data: { adminUserId, action: "resources.granted", target: player.id, payload: { resource, amount } as Prisma.InputJsonValue },
    });
  });
  return { granted: true };
}

export async function setRole(adminUserId: string, displayName: string, role: string) {
  if (role !== "USER" && role !== "ADMIN") throw coded("Invalid role.", "VALIDATION");
  const byName = await prisma.player.findUnique({ where: { displayNameLower: displayName.toLowerCase().trim() }, include: { user: true } });
  if (!byName) throw coded("Player not found.", "NOT_FOUND");
  if (byName.user.id === adminUserId) throw coded("Cannot change your own role.", "SELF_ROLE");
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: byName.user.id }, data: { role: role as "USER" | "ADMIN" } });
    await tx.adminAuditLog.create({
      data: { adminUserId, action: "role.changed", target: byName.user.id, payload: { role } as Prisma.InputJsonValue },
    });
  });
  return { updated: true };
}

export async function spawnEvent(adminUserId: string, name: string, durationHours: number) {
  const clean = name.trim().slice(0, 80);
  if (clean.length < 3) throw coded("Event name too short.", "VALIDATION");
  if (!Number.isInteger(durationHours) || durationHours < 1 || durationHours > 24 * 30) {
    throw coded("Duration must be 1-720 hours.", "VALIDATION");
  }
  const { event, boss } = await spawnBossEvent(clean, durationHours * 3_600_000);
  await prisma.adminAuditLog.create({
    data: { adminUserId, action: "event.spawned", target: event.id, payload: { name: clean, bossId: boss.id } as Prisma.InputJsonValue },
  });
  return { eventId: event.id, bossId: boss.id };
}

export async function listAudit(adminUserId: string, page: number) {
  if (!Number.isInteger(page) || page < 1 || page > 100) throw coded("Invalid page.", "VALIDATION");
  void adminUserId;
  const [total, rows] = await Promise.all([
    prisma.adminAuditLog.count(),
    prisma.adminAuditLog.findMany({
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * 20,
      take: 20,
      include: { admin: { select: { email: true } } },
    }),
  ]);
  return {
    total, page, pageSize: 20,
    entries: rows.map((r) => ({
      id: r.id,
      admin: r.admin.email,
      action: r.action,
      target: r.target,
      payload: r.payload,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}
