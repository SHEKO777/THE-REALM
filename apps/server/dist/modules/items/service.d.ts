import { Prisma } from "@prisma/client";
import type { EquipmentRequirement } from "../../game/army/config.js";
export declare function equipmentBonuses(playerIds: string[]): Promise<Map<string, number>>;
export declare function getInventory(userId: string): Promise<{
    id: string;
    itemId: string;
    equipped: boolean;
    locked: boolean;
    equippedHeroId: string | null;
}[]>;
export declare function craft(userId: string, itemId: string): Promise<{
    id: string;
    itemId: string;
}>;
export declare function equip(userId: string, inventoryItemId: string, heroId?: string | null): Promise<{
    id: string;
    itemId: string;
    equipped: boolean;
    equippedHeroId: string | null;
}>;
export declare function unequip(userId: string, inventoryItemId: string): Promise<{
    id: string;
    equipped: boolean;
}>;
export type InventorySummary = {
    items: {
        id: string;
        itemId: string;
        equipped: boolean;
        locked: boolean;
        equippedHeroId: string | null;
    }[];
    counts: Record<string, number>;
};
export declare function getInventoryWithCounts(userId: string): Promise<InventorySummary>;
export declare function consumeRecruitmentMaterials(tx: Prisma.TransactionClient, playerId: string, requirements: EquipmentRequirement[], count: number, unitType: string): Promise<{
    consumed: Record<string, number>;
}>;
//# sourceMappingURL=service.d.ts.map