import { type ResourceId } from "./config.js";
export type CapModifiers = {
    caps?: number;
    storageMult?: number;
};
export declare function productionRateFor(type: ResourceId, buildingLevels: number, rulerLevel: number, archetypeId: string): number;
export declare function capFor(rulerLevel: number, type: ResourceId, mods?: CapModifiers): number;
export declare function accrue(stored: number, ratePerHour: number, elapsedMs: number, cap: number): {
    amount: number;
    credited: number;
    lostToCap: number;
};
//# sourceMappingURL=production.d.ts.map