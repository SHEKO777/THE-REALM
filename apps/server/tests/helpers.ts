import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { prisma } from "../src/app.js";
import { resetLoginThrottleForTests } from "../src/modules/auth/routes.js";
import { clearRegionGraphCache } from "../src/modules/world/regiongraph.js";

import { assertTestDb } from "./dbGuard.js";

export async function cleanDb(): Promise<void> {
  // Phase 3.1 safety: never wipe unless pointed at the test database.
  assertTestDb();
  resetLoginThrottleForTests();
  // Map Phase 13B: the region-graph cache is keyed by world id; wiping the DB
  // deletes those worlds, so stale graph objects must go with them.
  clearRegionGraphCache();
  await prisma.adminAuditLog.deleteMany();
  await prisma.chatMessage.deleteMany();
  await prisma.bossContribution.deleteMany();
  await prisma.worldBoss.deleteMany();
  await prisma.worldEvent.deleteMany();
  await prisma.allianceInvite.deleteMany();
  await prisma.allianceMember.deleteMany();
  await prisma.alliance.deleteMany();
  await prisma.trade.deleteMany();
  await prisma.marketListing.deleteMany();
  await prisma.inventoryItem.deleteMany();
  await prisma.attack.deleteMany();
  await prisma.questProgress.deleteMany();
  await prisma.playerAchievement.deleteMany();
  await prisma.mercenaryContract.deleteMany();
  await prisma.armyUnit.deleteMany();
  await prisma.army.deleteMany();
  await prisma.territoryBuilding.deleteMany();
  // Phase 25: region fog/scout rows reference players and worlds.
  await prisma.regionScoutMission.deleteMany();
  await prisma.regionScout.deleteMany();
  await prisma.regionDiscovery.deleteMany();
  // Map Phase 13: region-world child tables go before the tiles they point at.
  await prisma.kingdomSpawnTile.deleteMany();
  await prisma.kingdomSpawn.deleteMany();
  await prisma.tileEdge.deleteMany();
  await prisma.tile.deleteMany();
  await prisma.world.deleteMany();
  await prisma.gameEventLog.deleteMany();
  await prisma.levelUpReward.deleteMany();
  await prisma.playerResource.deleteMany();
  await prisma.passwordResetToken.deleteMany();
  await prisma.session.deleteMany();
  await prisma.player.deleteMany();
  await prisma.user.deleteMany();
  // Phase 16: data-migration markers are bookkeeping only; they never affect
  // gameplay, but they accumulate across suites so clear them here too.
  await prisma.dataMigration.deleteMany();
}

export type CookieJar = Record<string, string>;

export function parseSetCookies(res: LightMyRequestResponse): CookieJar {
  const raw = res.headers["set-cookie"];
  const arr = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const jar: CookieJar = {};
  for (const line of arr as unknown as string[]) {
    const [pair] = String(line).split(";");
    const idx = pair.indexOf("=");
    if (idx > 0) jar[pair.slice(0, idx).trim()] = pair.slice(idx + 1).trim();
  }
  return jar;
}

export function cookieHeader(jar: CookieJar): string {
  return Object.entries(jar)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

// GET /api/auth/csrf and return usable pair: cookie header + x-csrf-token value.
export async function getCsrf(app: FastifyInstance): Promise<{ headers: Record<string, string>; token: string; jar: CookieJar }> {
  const res = await app.inject({ method: "GET", url: "/api/auth/csrf" });
  const jar = parseSetCookies(res);
  const body = res.json() as { success: boolean; data: { csrfToken: string } };
  const headers: Record<string, string> = {
    cookie: cookieHeader(jar),
    "x-csrf-token": body.data.csrfToken,
  };
  return { headers, token: body.data.csrfToken, jar };
}

export function withCookies(
  jar: CookieJar,
  extra: Record<string, string> = {},
): Record<string, string> {
  return { cookie: cookieHeader(jar), ...extra };
}

// Merge two jars (e.g. CSRF cookies + session cookies) into one Cookie header
// without dropping either. Spreading header objects overwrites `cookie`,
// which is what broke logout/reset (403 CSRF_INVALID).
export function mergeCookieHeaders(...jars: CookieJar[]): Record<string, string> {
  const merged: CookieJar = {};
  for (const jar of jars) Object.assign(merged, jar);
  return { cookie: cookieHeader(merged) };
}
