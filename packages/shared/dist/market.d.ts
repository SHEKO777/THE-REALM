import { z } from "zod";
export declare const CraftSchema: z.ZodObject<{
    itemId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    itemId: string;
}, {
    itemId: string;
}>;
export declare const EquipSchema: z.ZodObject<{
    id: z.ZodString;
    /** Optional hero to wear the item (must belong to the caller). */
    heroId: z.ZodOptional<z.ZodNullable<z.ZodString>>;
}, "strip", z.ZodTypeAny, {
    id: string;
    heroId?: string | null | undefined;
}, {
    id: string;
    heroId?: string | null | undefined;
}>;
export declare const ListItemSchema: z.ZodObject<{
    inventoryItemId: z.ZodString;
    priceGold: z.ZodNumber;
}, "strip", z.ZodTypeAny, {
    inventoryItemId: string;
    priceGold: number;
}, {
    inventoryItemId: string;
    priceGold: number;
}>;
export declare const ProposeTradeSchema: z.ZodObject<{
    partner: z.ZodString;
    offer: z.ZodObject<{
        items: z.ZodDefault<z.ZodArray<z.ZodObject<{
            inventoryItemId: z.ZodString;
            itemId: z.ZodString;
        }, "strip", z.ZodTypeAny, {
            itemId: string;
            inventoryItemId: string;
        }, {
            itemId: string;
            inventoryItemId: string;
        }>, "many">>;
        gold: z.ZodDefault<z.ZodNumber>;
        resources: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodNumber>>;
    }, "strip", z.ZodTypeAny, {
        gold: number;
        items: {
            itemId: string;
            inventoryItemId: string;
        }[];
        resources: Record<string, number>;
    }, {
        gold?: number | undefined;
        items?: {
            itemId: string;
            inventoryItemId: string;
        }[] | undefined;
        resources?: Record<string, number> | undefined;
    }>;
    request: z.ZodObject<{
        items: z.ZodDefault<z.ZodArray<z.ZodObject<{
            inventoryItemId: z.ZodString;
            itemId: z.ZodString;
        }, "strip", z.ZodTypeAny, {
            itemId: string;
            inventoryItemId: string;
        }, {
            itemId: string;
            inventoryItemId: string;
        }>, "many">>;
        gold: z.ZodDefault<z.ZodNumber>;
        resources: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodNumber>>;
    }, "strip", z.ZodTypeAny, {
        gold: number;
        items: {
            itemId: string;
            inventoryItemId: string;
        }[];
        resources: Record<string, number>;
    }, {
        gold?: number | undefined;
        items?: {
            itemId: string;
            inventoryItemId: string;
        }[] | undefined;
        resources?: Record<string, number> | undefined;
    }>;
    /** Phase 24: the protected trade castle both caravans deliver to. Required. */
    castleId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    partner: string;
    offer: {
        gold: number;
        items: {
            itemId: string;
            inventoryItemId: string;
        }[];
        resources: Record<string, number>;
    };
    request: {
        gold: number;
        items: {
            itemId: string;
            inventoryItemId: string;
        }[];
        resources: Record<string, number>;
    };
    castleId: string;
}, {
    partner: string;
    offer: {
        gold?: number | undefined;
        items?: {
            itemId: string;
            inventoryItemId: string;
        }[] | undefined;
        resources?: Record<string, number> | undefined;
    };
    request: {
        gold?: number | undefined;
        items?: {
            itemId: string;
            inventoryItemId: string;
        }[] | undefined;
        resources?: Record<string, number> | undefined;
    };
    castleId: string;
}>;
export declare const MarketCodes: {
    readonly NO_ITEM: "NO_ITEM";
    readonly ITEM_LOCKED: "ITEM_LOCKED";
    readonly SELF_TRADE: "SELF_TRADE";
    readonly LISTING_GONE: "LISTING_GONE";
    readonly TRADE_INVALID: "TRADE_INVALID";
    readonly ESCROW: "ESCROW";
};
//# sourceMappingURL=market.d.ts.map