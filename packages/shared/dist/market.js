import { z } from "zod";
export const CraftSchema = z.object({
    itemId: z.string().min(1).max(64),
});
export const EquipSchema = z.object({
    id: z.string().regex(/^[0-9a-f-]{36}$/i),
    /** Optional hero to wear the item (must belong to the caller). */
    heroId: z.string().regex(/^[0-9a-f-]{36}$/i).nullish(),
});
export const ListItemSchema = z.object({
    inventoryItemId: z.string().regex(/^[0-9a-f-]{36}$/i),
    priceGold: z.number().int().min(1).max(1_000_000),
});
const TradeSideSchema = z.object({
    items: z
        .array(z.object({ inventoryItemId: z.string().min(1), itemId: z.string().min(1) }))
        .max(10)
        .default([]),
    gold: z.number().int().min(0).max(1_000_000).default(0),
    resources: z.record(z.string(), z.number().int().min(0).max(1_000_000)).default({}),
});
export const ProposeTradeSchema = z.object({
    partner: z.string().trim().min(3).max(16),
    offer: TradeSideSchema,
    request: TradeSideSchema,
    /** Phase 24: the protected trade castle both caravans deliver to. Required. */
    castleId: z.string().regex(/^[0-9a-f-]{36}$/i),
});
export const MarketCodes = {
    NO_ITEM: "NO_ITEM",
    ITEM_LOCKED: "ITEM_LOCKED",
    SELF_TRADE: "SELF_TRADE",
    LISTING_GONE: "LISTING_GONE",
    TRADE_INVALID: "TRADE_INVALID",
    ESCROW: "ESCROW",
};
//# sourceMappingURL=market.js.map