import { PrismaClient } from "@prisma/client";
export declare const REGION_WORLD_NAME = "main-b";
export declare const REGION_WORLD_SEED = "region-world-b-v1";
export declare const REGION_LEDGER = "phase13-region-world";
export type SeedSummary = {
    skipped: boolean;
    worldId: string;
    regions: number;
    edges: number;
    spawns: number;
    spawnTiles: number;
    hash: string;
};
export declare function seedRegionWorld(db: PrismaClient, opts?: {
    verbose?: boolean;
}): Promise<SeedSummary>;
//# sourceMappingURL=seed-region-world.d.ts.map