export declare function listMarket(status?: string): Promise<{
    id: string;
    itemId: string;
    priceGold: number;
    seller: string;
    status: string;
    createdAt: string;
}[]>;
export declare function createListing(userId: string, inventoryItemId: string, priceGold: number): Promise<{
    id: string;
    itemId: string;
    priceGold: number;
}>;
export declare function cancelListing(userId: string, listingId: string): Promise<{
    id: string;
    status: string;
}>;
export declare function buyListing(userId: string, listingId: string): Promise<{
    id: string;
    itemId: string;
    priceGold: number;
}>;
//# sourceMappingURL=service.d.ts.map