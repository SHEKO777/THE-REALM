import { Prisma } from "@prisma/client";
import { type CommandBonus } from "../../game/heroes/command.js";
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
    abilities: {
        id: string;
        name: string;
        description: string;
    }[];
    isStarter: boolean;
    status: string;
    createdAt: Date;
    /** True when this hero currently commands the ruler's army. */
    commanding?: boolean;
};
/**
 * Create the permanent starting hero for a player from their nation's
 * template. Idempotent: the @@unique([playerId, heroKey]) constraint is the
 * backstop, so a retried signup or a repeated backfill returns the existing
 * row instead of duplicating it. Must run inside the caller's transaction.
 */
export declare function ensureStarterHero(tx: Prisma.TransactionClient, playerId: string, classId: string): Promise<HeroView>;
export declare function listHeroes(userId: string): Promise<HeroView[]>;
export declare function countHeroes(userId: string): Promise<number>;
export declare const HERO_MAX_LEVEL = 30;
export declare const HERO_XP_WIN = 12;
export declare const HERO_XP_LOSS = 6;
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
export declare function grantHeroXp(tx: Prisma.TransactionClient, heroId: string, gain: number): Promise<HeroRow | null>;
/**
 * The commanding hero of a player's army plus their computed battle bonus, or
 * null when the army marches without a commander. Gear power comes from items
 * actually equipped on that hero — never from the ruler's own kit.
 */
export declare function commandBonusFor(tx: Prisma.TransactionClient, playerId: string): Promise<{
    heroId: string;
    bonus: CommandBonus;
} | null>;
/**
 * Name a hero as the army's commander. Validates ownership and ACTIVE status;
 * one army has one commander, and heroes belong to exactly one ruler, so no
 * hero can ever command two masters.
 */
export declare function assignCommander(userId: string, heroId: string): Promise<{
    heroId: string;
}>;
export {};
//# sourceMappingURL=service.d.ts.map