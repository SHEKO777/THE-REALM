import { cookieSecure, env } from "../../config/env.js";
export const SESSION_COOKIE = "session";
export function sessionMaxAgeSeconds() {
    return env.SESSION_TTL_DAYS * 24 * 60 * 60;
}
export function setSessionCookie(reply, rawToken) {
    reply.setCookie(SESSION_COOKIE, rawToken, {
        httpOnly: true,
        sameSite: "lax",
        secure: cookieSecure,
        path: "/",
        maxAge: sessionMaxAgeSeconds(),
    });
}
export function clearSessionCookie(reply) {
    reply.clearCookie(SESSION_COOKIE, {
        httpOnly: true,
        sameSite: "lax",
        secure: cookieSecure,
        path: "/",
    });
}
export function sessionExpiryDate() {
    return new Date(Date.now() + sessionMaxAgeSeconds() * 1000);
}
//# sourceMappingURL=session.js.map