export declare function getAlliance(userId: string): Promise<{
    alliance: null;
    invites: {
        id: string;
        name: string;
        tag: string;
    }[];
} | {
    alliance: {
        id: string;
        name: string;
        tag: string;
        role: string;
        members: {
            displayName: string;
            role: string;
        }[];
    };
    invites: {
        id: string;
        name: string;
        tag: string;
    }[];
}>;
export declare function createAlliance(userId: string, name: string, tag: string): Promise<{
    id: string;
    name: string;
    tag: string;
}>;
export declare function invitePlayer(userId: string, displayName: string): Promise<{
    id: string;
}>;
export declare function acceptInvite(userId: string, inviteId: string): Promise<{
    allianceId: string;
}>;
export declare function declineInvite(userId: string, inviteId: string): Promise<{
    id: string;
    status: string;
}>;
export declare function leaveAlliance(userId: string): Promise<{
    left: boolean;
}>;
export declare function kickMember(userId: string, displayName: string): Promise<{
    kicked: boolean;
}>;
export declare function setRole(userId: string, displayName: string, role: string): Promise<{
    updated: boolean;
}>;
export declare function transferLeadership(userId: string, displayName: string): Promise<{
    transferred: boolean;
}>;
export declare function disbandAlliance(userId: string, confirm: boolean): Promise<{
    disbanded: boolean;
}>;
//# sourceMappingURL=service.d.ts.map