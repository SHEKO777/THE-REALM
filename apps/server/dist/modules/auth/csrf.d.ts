import type { FastifyReply, FastifyRequest } from "fastify";
export declare const CSRF_COOKIE = "csrf_token";
export declare const CSRF_HEADER = "x-csrf-token";
export declare function newCsrfToken(): string;
export declare function setCsrfCookie(reply: FastifyReply, token: string): void;
export declare function getCsrfPair(req: FastifyRequest): {
    cookieToken: string | undefined;
    headerToken: string | undefined;
};
export declare function isCsrfValid(req: FastifyRequest): boolean;
export declare function requireCsrf(req: FastifyRequest, reply: FastifyReply): Promise<void>;
//# sourceMappingURL=csrf.d.ts.map