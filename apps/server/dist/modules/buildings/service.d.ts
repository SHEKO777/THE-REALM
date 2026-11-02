import { Prisma } from "@prisma/client";
import { prisma } from "../../app.js";
import { type BuildingCost } from "../../game/buildings/config.js";
import { type ResourceId } from "../../game/economy/config.js";
export type BuildingModifiers = {
    /** Summed level of the producing building behind each resource (0 = no income). */
    productionLevels: Record<ResourceId, number>;
    /** Additive storage-cap fraction from warehouses. */
    caps: number;
    /** Flat army capacity from barracks. */
    capacity: number;
};
export declare function getBuildingModifiers(playerId: string, db?: Prisma.TransactionClient | typeof prisma): Promise<BuildingModifiers>;
export declare function buildSlotsFor(tile: {
    isCapital: boolean;
}, archetypeId: string): number;
export declare function applyBuildCost(cost: BuildingCost, archetypeId: string): BuildingCost;
export declare function listBuildings(userId: string, x: number, y: number): Promise<{
    isOwner: boolean;
    slotsUsed: number;
    slots: number;
    buildings: {
        type: string;
        level: number;
    }[];
    available: {
        type: "mine" | "sawmill" | "quarry" | "farm" | "gem_mine" | "warehouse" | "barracks" | "scout_hq";
        name: string;
        description: string;
        level: number;
        maxLevel: number;
        produces: "gold" | "wood" | "stone" | "food" | "gems" | null;
        basePerHourPerLevel: number;
        ratePerHour: number;
        nextRatePerHour: number;
        nextCost: BuildingCost | null;
    }[];
    tile: {
        x: number;
        y: number;
        isCapital: boolean;
        owner: {
            displayName: string;
        } | null;
    };
}>;
/** Map Phase 13: the same view keyed by the region world's public region id. */
export declare function listBuildingsRegion(userId: string, regionKey: string): Promise<{
    isOwner: boolean;
    slotsUsed: number;
    slots: number;
    buildings: {
        type: string;
        level: number;
    }[];
    available: {
        type: "mine" | "sawmill" | "quarry" | "farm" | "gem_mine" | "warehouse" | "barracks" | "scout_hq";
        name: string;
        description: string;
        level: number;
        maxLevel: number;
        produces: "gold" | "wood" | "stone" | "food" | "gems" | null;
        basePerHourPerLevel: number;
        ratePerHour: number;
        nextRatePerHour: number;
        nextCost: BuildingCost | null;
    }[];
    tile: {
        regionKey: string;
        isCapital: boolean;
        owner: {
            displayName: string;
        } | null;
    };
}>;
export declare function construct(userId: string, x: number, y: number, type: string): Promise<{
    type: string;
    level: number;
}>;
/** Map Phase 13: construct on a region the ruler owns. */
export declare function constructRegion(userId: string, regionKey: string, type: string): Promise<{
    type: string;
    level: number;
}>;
export declare function upgrade(userId: string, x: number, y: number, type: string): Promise<{
    type: string;
    level: number;
}>;
/** Map Phase 13: upgrade a building on a region the ruler owns. */
export declare function upgradeRegion(userId: string, regionKey: string, type: string): Promise<{
    type: string;
    level: number;
}>;
//# sourceMappingURL=service.d.ts.map