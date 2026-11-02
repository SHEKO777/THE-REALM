import { isConquerableTerrain } from "../../game/territory/conquest.js";
import type { RegionConquestInfoView, RegionStrongholdView } from "@the-realm/shared";
export type ConquestInfo = {
    conquerable: boolean;
    /** True when the tile can be held but is not next to your land yet. */
    adjacent: boolean;
    reasons: {
        code: string;
        message: string;
    }[];
    /** Staging tile + route estimate, when the tile is reachable right now. */
    march: {
        fromX: number;
        fromY: number;
        steps: number;
        cost: number;
        estimatedMs: number;
    } | null;
    heldBy: {
        displayName: string;
    } | null;
    isCapital: boolean;
    terrain: string;
};
export declare function conquestInfo(userId: string, x: number, y: number): Promise<ConquestInfo>;
export declare function conquestInfoRegion(userId: string, regionKey: string): Promise<RegionConquestInfoView>;
export type StrongholdIntelBand = "EMPTY" | "LIGHT" | "AVERAGE" | "STRONG" | "OVERWHELMING";
export type StrongholdInfo = {
    x: number;
    y: number;
    terrain: string;
    isCapital: boolean;
    landmark: {
        kind: string;
        name: string;
        radius: number;
        /** Walls the site itself provides, on top of any local buildings. */
        fortification: number;
        /** Tiles a conquest transfers with the site. Empty when held by you. */
        footprint: {
            x: number;
            y: number;
        }[];
    } | null;
    heldBy: {
        id: string;
        displayName: string;
        archetype: string;
        level: number;
    } | null;
    /** Building levels + landmark walls: the penalty the defender fights behind. */
    fortification: number;
    buildings: {
        type: string;
        name: string;
        level: number;
    }[];
    /** Extra production per hour taking this site would add to YOUR realm. */
    strategicValue: {
        resource: string;
        perHour: number;
    }[];
    intel: {
        band: StrongholdIntelBand;
        youStronger: boolean;
    };
    /** Where your own garrison stands, so the UI can offer a real march. */
    yourGarrison: {
        x: number;
        y: number;
        units: {
            type: string;
            count: number;
        }[];
    } | null;
    garrisonMarch: {
        fromX: number;
        fromY: number;
        steps: number;
        cost: number;
        estimatedMs: number;
    } | null;
    conquest: ConquestInfo;
};
export declare function strongholdInfo(userId: string, x: number, y: number): Promise<StrongholdInfo>;
export declare function strongholdInfoRegion(userId: string, regionKey: string): Promise<RegionStrongholdView>;
export declare function listRegions(userId: string): Promise<{
    world: {
        size: number;
        seed: string;
    };
    myRegionIndex: number | null;
    regions: {
        index: number;
        name: string;
        center: import("../../game/world/coords.js").Coord;
        radius: number;
        heldTiles: number;
    }[];
}>;
export { isConquerableTerrain };
//# sourceMappingURL=service.d.ts.map