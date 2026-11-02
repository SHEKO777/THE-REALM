import { Prisma } from "@prisma/client";
import { prisma } from "../../app.js";
import { getNation, normalizeNation } from "../../game/nations/config.js";
import { commandBonus, heroLevelGrowth, heroXpNext, type CommandBonus } from "../../game/heroes/command.js";
import { getItemDef } from "../../game/items/config.js";

function coded(message: string, code: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

export type HeroView = {
  id: string;
  heroKey: string;
  name: string;
  title: string | null;
  nationId: string;
  rarity: string;
  level: number;
  xp: number;
  attack: number;
  defense: number;
  vitality: number;
  abilities: { id: string; name: string; description: string }[];
  isStarter: boolean;
  status: string;
  createdAt: Date;
  /** True when this hero currently commands the ruler's army. */
  commanding?: boolean;
};

function toView(row: {
  id: string;
  heroKey: string;
  name: string;
  title: string | null;
  nationId: string;
  rarity: string;
  level: number;
  xp: number;
  attack: number;
  defense: number;
  vitality: number;
  abilities: unknown;
  isStarter: boolean;
  status: string;
  createdAt: Date;
}): HeroView {
  const abilities = Array.isArray(row.abilities)
    ? (row.abilities as { id: string; name: string; description: string }[])
    : [];
  return { ...row, abilities };
}

async function playerIdOf(tx: Prisma.TransactionClient, userId: string): Promise<string> {
  const player = await tx.player.findUnique({ where: { userId }, select: { id: true } });
  if (!player) throw coded("No character yet.", "NO_PLAYER");
  return player.id;
}

/**
 * Create the permanent starting hero for a player from their nation's
 * template. Idempotent: the @@unique([playerId, heroKey]) constraint is the
 * backstop, so a retried signup or a repeated backfill returns the existing
 * row instead of duplicating it. Must run inside the caller's transaction.
 */
export async function ensureStarterHero(
  tx: Prisma.TransactionClient,
  playerId: string,
  classId: string,
): Promise<HeroView> {
  const nation = getNation(normalizeNation(classId));
  const tpl = nation.startingHero;
  // Fast path for retried signups and repeated backfills.
  const existing = await tx.hero.findFirst({ where: { playerId, isStarter: true } });
  if (existing) return toView(existing);
  try {
    const created = await tx.hero.create({
      data: {
        playerId,
        heroKey: tpl.key,
        name: tpl.name,
        title: tpl.title,
        nationId: nation.id,
        rarity: tpl.rarity,
        level: 1,
        xp: 0,
        attack: tpl.attack,
        defense: tpl.defense,
        vitality: tpl.vitality,
        abilities: tpl.abilities as unknown as Prisma.InputJsonValue,
        isStarter: true,
        status: "ACTIVE",
      },
    });
    return toView(created);
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      // Lost a race with a concurrent backfill: the creating transaction is
      // aborted, so the winner's row must be read OUTSIDE of it.
      const winner = await prisma.hero.findFirstOrThrow({ where: { playerId, isStarter: true } });
      return toView(winner);
    }
    throw e;
  }
}

export async function listHeroes(userId: string): Promise<HeroView[]> {
  const playerId = await playerIdOf(prisma, userId);
  const rows = await prisma.hero.findMany({
    where: { playerId },
    orderBy: [{ isStarter: "desc" }, { createdAt: "asc" }],
  });
  const army = await prisma.army.findUnique({ where: { playerId }, select: { commanderHeroId: true } });
  return rows.map((r) => ({ ...toView(r), commanding: army?.commanderHeroId === r.id }));
}

export async function countHeroes(userId: string): Promise<number> {
  const playerId = await playerIdOf(prisma, userId);
  return prisma.hero.count({ where: { playerId } });
}

export const HERO_MAX_LEVEL = 30;
export const HERO_XP_WIN = 12;
export const HERO_XP_LOSS = 6;

type HeroRow = {
  id: string;
  playerId: string;
  attack: number;
  defense: number;
  vitality: number;
  level: number;
  xp: number;
  status: string;
};

/**
 * Battle experience for a commanding hero. Level-ups add +1 attack, defense
 * and vitality each (see heroLevelGrowth). Runs inside the caller's battle
 * transaction so XP can never be granted without the battle resolving.
 */
export async function grantHeroXp(
  tx: Prisma.TransactionClient,
  heroId: string,
  gain: number,
): Promise<HeroRow | null> {
  const hero = await tx.hero.findUnique({ where: { id: heroId } });
  if (!hero || hero.status !== "ACTIVE") return null;
  let { level, xp, attack, defense, vitality } = hero;
  xp += Math.max(0, gain);
  const growth = heroLevelGrowth();
  while (level < HERO_MAX_LEVEL && xp >= heroXpNext(level)) {
    xp -= heroXpNext(level);
    level += 1;
    attack += growth.attack;
    defense += growth.defense;
    vitality += growth.vitality;
  }
  const updated = await tx.hero.update({
    where: { id: heroId },
    data: { level, xp, attack, defense, vitality },
  });
  return updated;
}

/**
 * The commanding hero of a player's army plus their computed battle bonus, or
 * null when the army marches without a commander. Gear power comes from items
 * actually equipped on that hero — never from the ruler's own kit.
 */
export async function commandBonusFor(
  tx: Prisma.TransactionClient,
  playerId: string,
): Promise<{ heroId: string; bonus: CommandBonus } | null> {
  const army = await tx.army.findUnique({
    where: { playerId },
    select: { commanderHeroId: true },
  });
  if (!army?.commanderHeroId) return null;
  const hero = await tx.hero.findUnique({ where: { id: army.commanderHeroId } });
  if (!hero || hero.playerId !== playerId || hero.status !== "ACTIVE") return null;
  const gear = await tx.inventoryItem.findMany({
    where: { playerId, equipped: true, equippedHeroId: hero.id, locked: false },
  });
  let gearPower = 0;
  for (const g of gear) {
    try {
      gearPower += getItemDef(g.itemId).power;
    } catch {
      continue;
    }
  }
  return {
    heroId: hero.id,
    bonus: commandBonus({ attack: hero.attack, defense: hero.defense, abilities: hero.abilities, gearPower }),
  };
}

/**
 * Name a hero as the army's commander. Validates ownership and ACTIVE status;
 * one army has one commander, and heroes belong to exactly one ruler, so no
 * hero can ever command two masters.
 */
export async function assignCommander(userId: string, heroId: string): Promise<{ heroId: string }> {
  const player = await prisma.player.findUnique({ where: { userId } });
  if (!player) throw coded("No character yet.", "NO_PLAYER");
  return prisma.$transaction(async (tx) => {
    const hero = await tx.hero.findUnique({ where: { id: heroId } });
    if (!hero || hero.playerId !== player.id) throw coded("Hero not found.", "NO_HERO");
    if (hero.status !== "ACTIVE") throw coded("That hero cannot take command.", "HERO_UNAVAILABLE");
    const army = await tx.army.findUnique({ where: { playerId: player.id } });
    if (!army) throw coded("No army to command yet.", "NO_ARMY");
    await tx.army.update({ where: { id: army.id }, data: { commanderHeroId: hero.id } });
    return { heroId: hero.id };
  });
}