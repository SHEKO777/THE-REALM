import { Prisma } from "@prisma/client";
export declare const BOSS_HIT_COOLDOWN_MS = 60000;
export declare const BOSS_GOLD_POT = 2000;
export declare const BOSS_GEM_REWARD = 5;
export declare const LAIR_RESPAWN_MS: number;
export declare function getEvents(): Promise<{
    id: string;
    kind: string;
    name: string;
    startsAt: string;
    endsAt: string;
    bosses: {
        id: string;
        name: string;
        hp: number;
        maxHp: number;
        status: string;
    }[];
}[]>;
export declare function getBoss(bossId: string, userId: string): Promise<{
    id: string;
    name: string;
    hp: number;
    maxHp: number;
    status: string;
    kind: string;
    location: {
        x: number;
        y: number;
    } | null;
    powerMult: number;
    recipe: {
        id: string;
        unlocked: boolean | null;
    } | null;
    myDamage: number;
    top: {
        displayName: string;
        damage: number;
    }[];
}>;
/**
 * Lair markers for the map. Only lairs this ruler has actually scouted (or
 * holds the ground of) are listed — unexplored lairs do not leak through the
 * marker feed. The legacy global event boss has no location and stays public.
 */
export declare function listLairBosses(userId: string): Promise<{
    id: string;
    name: string;
    kind: string;
    x: number;
    y: number;
    hp: number;
    maxHp: number;
    status: string;
    recipeId: string | null;
}[]>;
export declare function hitBoss(userId: string, bossId: string, now?: number): Promise<{
    slain: true;
    rewards: {
        contributors: number;
    };
    recipeUnlocked: string | null;
    damage: number;
    hp: number;
} | {
    damage: number;
    hp: number;
    slain: false;
}>;
export declare function respawnSlainLairs(now?: number): Promise<{
    respawned: number;
}>;
export declare function ensureBoss(now?: number): Promise<{
    spawned: boolean;
}>;
export declare function spawnBossEvent(name: string, durationMs: number, now?: number): Promise<{
    event: {
        id: string;
        createdAt: Date;
        name: string;
        payload: Prisma.JsonValue;
        kind: string;
        startsAt: Date;
        endsAt: Date;
    };
    boss: {
        status: string;
        id: string;
        createdAt: Date;
        name: string;
        updatedAt: Date;
        worldId: string | null;
        x: number | null;
        y: number | null;
        kind: string;
        eventId: string;
        hp: number;
        maxHp: number;
        powerMult: number;
        recipeId: string | null;
    };
}>;
//# sourceMappingURL=service.d.ts.map