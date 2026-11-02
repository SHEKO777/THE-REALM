export declare function postMessage(userId: string, channel: string, body: string): Promise<{
    id: string;
    channel: string;
    body: string;
    displayName: string;
    createdAt: string;
}>;
export declare function listMessages(userId: string, channel: string, limit?: number, before?: string): Promise<{
    id: string;
    channel: string;
    body: string;
    displayName: string;
    createdAt: string;
}[]>;
//# sourceMappingURL=service.d.ts.map