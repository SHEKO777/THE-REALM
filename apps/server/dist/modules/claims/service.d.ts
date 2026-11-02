export declare function claimTile(userId: string, x: number, y: number): Promise<{
    tile: {
        x: number;
        y: number;
        terrain: string;
        isCapital: boolean;
        owner: {
            displayName: string;
        };
    };
    cost: {
        resource: "gold";
        amount: number;
    };
    balances: {
        gold: number;
    };
    territoryCount: number;
}>;
export declare function claimInfo(userId: string, x: number, y: number): Promise<{
    claimable: boolean;
    cost: null;
    reasons: {
        code: string;
        message: string;
    }[];
} | {
    claimable: boolean;
    cost: {
        resource: "gold";
        amount: number;
    };
    reasons: {
        code: string;
        message: string;
    }[];
}>;
//# sourceMappingURL=service.d.ts.map