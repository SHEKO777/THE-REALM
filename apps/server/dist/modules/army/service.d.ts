import { Prisma } from "@prisma/client";
import { type ArmyComposition } from "../../game/army/config.js";
export type UpkeepStatus = "OK" | "WARNING" | "STARVING";
export declare function powerMultFor(starvingSince: Date | null, now?: number): number;
export declare function upkeepStatusFor(starvingSince: Date | null, now?: number): UpkeepStatus;
export declare function capitalOf(tx: Prisma.TransactionClient, playerId: string): Promise<{
    x: number;
    y: number;
} | null>;
export declare function totalComposition(units: {
    type: string;
    count: number;
    isMercenary?: boolean;
}[]): ArmyComposition;
export declare function settleUpkeep(playerId: string, now?: number): Promise<{
    deserted: Record<string, number>;
    starvingSince: Date | null;
}>;
export declare function settleUpkeepInTx(tx: Prisma.TransactionClient, playerId: string, now?: number): Promise<{
    deserted: Record<string, number>;
    starvingSince: Date | null;
}>;
export declare function getArmy(userId: string, now?: number): Promise<{
    location: {
        x: number;
        y: number;
    } | null;
    commander: {
        heroId: string;
        name: string;
        level: number;
    } | null;
    units: {
        type: string;
        count: number;
    }[];
    mercenaryUnits: {
        type: string;
        count: number;
        expiresAt: string | null;
    }[];
    contracts: {
        id: string;
        unitType: string;
        count: number;
        hireCost: number;
        hiredAt: string;
        expiresAt: string;
    }[];
    capacity: number;
    used: number;
    attack: number;
    defense: number;
    upkeepFoodPerHour: number;
    upkeepGoldPerHour: number;
    marchSpeed: number;
    powerMult: number;
    status: UpkeepStatus;
    mercenaryPolicy: {
        contractHours: 24;
        hireFeeMultiplier: 2.5;
        capacityShare: 1;
    };
    archetype: {
        id: string;
        name: string;
        armyAttackMult: number;
        armyDefenseMult: number;
        armyCapacityBonus: number;
        upkeepMult: number;
        marchSpeedMult: number;
    };
    raised: ArmyComposition;
    roster: {
        type: "scout" | "knight" | "archer" | "militia" | "swordsman" | "spearman" | "crossbowman" | "siege";
        name: string;
        description: string;
        role: import("../../game/army/config.js").UnitRole;
        attack: number;
        defense: number;
        speed: number;
        cost: {
            gold: number;
            food: number;
            wood: number;
        };
        upkeepFoodPerHour: number;
        upkeepGoldPerHour: number;
        requirements: {
            itemId: string;
            per: number;
            neededForOne: number;
            owned: number;
            missing: number;
        }[];
        canRecruit: boolean;
    }[];
}>;
export type ArmyView = Awaited<ReturnType<typeof getArmy>>;
export declare function recruit(userId: string, type: string, count: number, now?: number): Promise<{
    type: string;
    count: number;
}>;
export declare function hireMercenaries(userId: string, type: string, count: number, now?: number): Promise<{
    contractId: string;
    type: string;
    count: number;
    hireCost: number;
    expiresAt: string;
}>;
export declare function disbandExpiredMercenaries(now?: number): Promise<{
    disbanded: number;
}>;
//# sourceMappingURL=service.d.ts.map