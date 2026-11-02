import { Prisma } from "@prisma/client";
export declare function getOverview(adminUserId: string): Promise<{
    users: number;
    players: number;
    tiles: number;
    owned: number;
    marching: number;
    listings: number;
    bosses: number;
}>;
export declare function searchPlayers(adminUserId: string, q: string, page: number): Promise<{
    total: number;
    page: number;
    pageSize: number;
    entries: {
        id: string;
        displayName: string;
        email: string;
        role: import("@prisma/client").$Enums.UserRole;
        classId: string;
        level: number;
        power: number;
        createdAt: string;
    }[];
}>;
export declare function grantResources(adminUserId: string, displayName: string, resource: string, amount: number): Promise<{
    granted: boolean;
}>;
export declare function setRole(adminUserId: string, displayName: string, role: string): Promise<{
    updated: boolean;
}>;
export declare function spawnEvent(adminUserId: string, name: string, durationHours: number): Promise<{
    eventId: string;
    bossId: string;
}>;
export declare function listAudit(adminUserId: string, page: number): Promise<{
    total: number;
    page: number;
    pageSize: number;
    entries: {
        id: string;
        admin: string;
        action: string;
        target: string | null;
        payload: Prisma.JsonValue;
        createdAt: string;
    }[];
}>;
//# sourceMappingURL=service.d.ts.map