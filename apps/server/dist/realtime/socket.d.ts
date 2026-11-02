import type { FastifyInstance } from "fastify";
import { Server as SocketServer } from "socket.io";
export type RealtimePlayer = {
    userId: string;
    playerId: string;
    displayName: string;
};
export declare function getIO(): SocketServer | null;
export declare function emitTo(room: string, event: string, payload: unknown): void;
export declare function initRealtime(app: FastifyInstance): SocketServer;
//# sourceMappingURL=socket.d.ts.map