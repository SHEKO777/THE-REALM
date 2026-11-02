import type { FastifyReply } from "fastify";
export declare const SESSION_COOKIE = "session";
export declare function sessionMaxAgeSeconds(): number;
export declare function setSessionCookie(reply: FastifyReply, rawToken: string): void;
export declare function clearSessionCookie(reply: FastifyReply): void;
export declare function sessionExpiryDate(): Date;
//# sourceMappingURL=session.d.ts.map