import { Prisma } from "@prisma/client";
/**
 * Commission boss-tier gear: validate the unlock and the purse, deduct the
 * materials, create the job, and dispatch the laden caravan to the smith —
 * all atomically. The job starts only when the caravan lands (its own sweep);
 * if the wagons never arrive, the job fails instead of conjuring the item.
 */
export declare function startCraftingJob(userId: string, recipeId: string, blacksmithId: string, now?: number): Promise<{
    jobId: string;
    caravanId: string;
    arrivesAt: Date;
}>;
export declare function listRecipes(userId: string): Promise<{
    id: "runeblade" | "dragonscale_armor" | "wyrmeye_amulet";
    name: string;
    description: string;
    smithName: string;
    craftMs: number;
    cost: import("../../game/items/config.js").ItemCost;
    power: number;
    slot: import("../../game/items/config.js").EquipSlot;
    unlocked: boolean;
}[]>;
export declare function listCraftingJobs(userId: string): Promise<{
    id: string;
    recipeId: string;
    blacksmithId: string | null;
    status: string;
    materials: Prisma.JsonValue;
    caravanId: string | null;
    completesAt: Date | null;
    collectedAt: Date | null;
    createdAt: Date;
}[]>;
/**
 * Start jobs whose delivery wagons have landed. Conditional claim per job, so
 * sweeps never start the same job twice. Material rows ride locked in cargo
 * and are consumed here, at the anvil, not at dispatch.
 */
export declare function resolveDueCrafting(now?: number): Promise<{
    started: number;
    failed: number;
}>;
/**
 * Collect a finished piece. Conditional COLLECTED write: retried collections
 * pay out exactly once, come what may.
 */
export declare function collectCraftingJob(userId: string, jobId: string, now?: number): Promise<{
    id: string;
    itemId: string;
}>;
//# sourceMappingURL=service.d.ts.map