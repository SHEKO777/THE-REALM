import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
export type AuthUser = {
    id: string;
    email: string;
    role: "USER" | "ADMIN";
};
declare module "fastify" {
    interface FastifyRequest {
        user?: AuthUser;
    }
}
export declare function requireAuth(req: FastifyRequest, reply: FastifyReply): Promise<void>;
export declare function requireRole(role: "ADMIN"): (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
export declare function registerAuthDecorators(app: FastifyInstance): Promise<void>;
//# sourceMappingURL=guard.d.ts.map