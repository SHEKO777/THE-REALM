import { Prisma } from "@prisma/client";
import { STARTING_BALANCES, type ResourceId } from "../../game/economy/config.js";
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
export declare function getEconomy(userId: string, now?: number): Promise<EconomyView>;
export declare function collect(userId: string, now?: number): Promise<{
    credited: Record<"gold" | "wood" | "stone" | "food" | "gems", number>;
    lostToCap: Record<"gold" | "wood" | "stone" | "food" | "gems", number>;
}>;
export declare function spendResourcesAtomic(playerId: string, costs: Partial<Record<ResourceId, number>>, db?: Prisma.TransactionClient): Promise<void>;
export declare function applyLevelUpRewards(playerId: string): Promise<{
    grantedLevels: number[];
    gemsGranted: number;
}>;
export { STARTING_BALANCES };
//# sourceMappingURL=service.d.ts.map