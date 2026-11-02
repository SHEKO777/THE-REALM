export declare const gameConfig: {
    readonly adjacency: "8-direction" | "4-direction";
    readonly conquest: {
        readonly requireAdjacency: true;
        readonly capitalImmune: true;
        readonly maxOwnTileSearch: 64;
        readonly cooldownMs: 60000;
        readonly requiresLevel: 1;
    };
    readonly travel: {
        readonly msPerTerrainCost: 20000;
        readonly minimumMs: 30000;
        readonly maxMarchMs: number;
    };
    readonly combat: {
        readonly protectionHours: 48;
        readonly capitalImmune: true;
        readonly resolveSweepMs: 10000;
        readonly staleClaimMs: number;
        readonly counterBonus: 0.6;
    };
    readonly world: {
        readonly defaultSize: 50;
        readonly seed: "the-realm-test-world-v1";
        readonly maxViewportTiles: 4096;
        readonly chunkSize: 16;
        readonly capitalMinDistance: 9;
        readonly startingRegionCount: 5;
        readonly startingRegionRing: 0.34;
        readonly startingRegionRadius: 5;
        readonly terrain: {
            readonly waterBelow: 0.24;
            readonly hillAbove: 0.68;
            readonly mountainAbove: 0.84;
            readonly forestMoistureAbove: 0.55;
            readonly desertBelow: 0.34;
            readonly desertWarmth: 0.65;
        };
    };
    readonly mercenaries: {
        readonly contractHours: 24;
        readonly hireFeeMultiplier: 2.5;
        readonly capacityShare: 1;
    };
    readonly scouting: {
        readonly baseMs: 30000;
        readonly perTileMs: 20000;
        readonly maxMs: number;
        readonly exploreRadius: 3;
        readonly homeRadius: 4;
    };
    readonly regionScouting: {
        readonly msPerEdge: 10000;
        readonly discoveryMs: 5000;
        readonly sweepMs: 1000;
    };
    readonly regionMarches: {
        readonly msPerEdge: 30000;
    };
};
export type GameConfig = typeof gameConfig;
//# sourceMappingURL=config.d.ts.map