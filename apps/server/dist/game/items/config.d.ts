export declare const ITEM_IDS: readonly ["iron_sword", "steel_blade", "oak_bow", "iron_shield", "plate_armor", "lucky_amulet", "iron_spear", "crossbow", "warhorse", "siege_kit", "runeblade", "dragonscale_armor", "wyrmeye_amulet"];
export type ItemId = (typeof ITEM_IDS)[number];
export type EquipSlot = "weapon" | "armor" | "accessory";
export type ItemCost = {
    gold: number;
    wood: number;
    stone: number;
};
export type ItemDef = {
    id: ItemId;
    name: string;
    description: string;
    slot: EquipSlot;
    power: number;
    cost: ItemCost;
    /** True when the item is consumed to recruit units (as well as wearable). */
    material: boolean;
};
export declare const ITEM_DEFS: Record<ItemId, ItemDef>;
export declare function getItemDef(id: string): ItemDef;
export declare function isItemId(id: string): id is ItemId;
//# sourceMappingURL=config.d.ts.map