import { Prisma } from "@prisma/client";
export declare const TRADE_EXPIRY_MS: number;
export type TradeItemRef = {
    inventoryItemId: string;
    itemId: string;
};
export type TradeOffer = {
    items: TradeItemRef[];
    gold: number;
    resources: Record<string, number>;
};
type Side = "proposer" | "partner";
export declare function proposeTrade(userId: string, partnerDisplayName: string, offerInput: unknown, requestInput: unknown, castleId: string): Promise<{
    id: string;
    status: string;
}>;
export declare function acceptTrade(userId: string, tradeId: string, now?: number): Promise<{
    id: string;
    status: string;
}>;
/**
 * Dispatch this ruler's side: creates their caravan already laden with the
 * escrowed contribution, bound for the trade castle. Gold, resources and item
 * locks were taken at propose/accept time, so dispatch only moves the
 * accounting reference onto the wagons — never deducts twice.
 */
export declare function dispatchTradeCaravan(userId: string, tradeId: string, now?: number): Promise<{
    id: string;
    caravanId: string;
    arrivesAt: Date;
}>;
export declare function confirmTrade(userId: string, tradeId: string, now?: number): Promise<{
    id: string;
    confirmed: Side;
}>;
/**
 * Promote fully-delivered trades and settle doubly-confirmed ones. Every step
 * is conditional, so the sweep, a confirmer's inline attempt, and retries all
 * converge on exactly one settlement.
 */
export declare function settleTrades(now?: number): Promise<{
    delivered: number;
    settled: number;
    expired: number;
    failed: number;
}>;
export declare function cancelTrade(userId: string, tradeId: string): Promise<{
    id: string;
    status: string;
}>;
export declare function listTrades(userId: string): Promise<{
    id: string;
    proposer: string;
    partner: string;
    outgoing: boolean;
    offerItems: Prisma.JsonValue;
    offerGold: number;
    offerResources: Prisma.JsonValue;
    requestItems: Prisma.JsonValue;
    requestGold: number;
    requestResources: Prisma.JsonValue;
    status: string;
    castle: {
        id: string;
        name: string;
        x: number;
        y: number;
    } | null;
    proposerConfirm: boolean;
    partnerConfirm: boolean;
    proposerCaravanId: string | null;
    partnerCaravanId: string | null;
    expiresAt: Date | null;
    settledAt: Date | null;
}[]>;
export {};
//# sourceMappingURL=service.d.ts.map