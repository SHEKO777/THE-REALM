import { randomBytes, timingSafeEqual } from "node:crypto";
import { cookieSecure } from "../../config/env.js";
export const CSRF_COOKIE = "csrf_token";
export const CSRF_HEADER = "x-csrf-token";
export function newCsrfToken() {
    return randomBytes(32).toString("hex");
}
export function setCsrfCookie(reply, token) {
    reply.setCookie(CSRF_COOKIE, token, {
        httpOnly: false,
        sameSite: "lax",
        secure: cookieSecure,
        path: "/",
        maxAge: 60 * 60 * 24,
    });
}
function safeEqual(a, b) {
    const ab = Buffer.from(a, "utf8");
    const bb = Buffer.from(b, "utf8");
    if (ab.length !== bb.length)
        return false;
    return timingSafeEqual(ab, bb);
}
export function getCsrfPair(req) {
    const cookieToken = req.cookies?.[CSRF_COOKIE] ?? undefined;
    const rawHeader = req.headers[CSRF_HEADER];
    const headerToken = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
    return { cookieToken, headerToken };
}
export function isCsrfValid(req) {
    const { cookieToken, headerToken } = getCsrfPair(req);
    if (!cookieToken || !headerToken)
        return false;
    return safeEqual(cookieToken, headerToken);
}
export async function requireCsrf(req, reply) {
    if (isCsrfValid(req))
        return;
    await reply.code(403).send({
        success: false,
        error: { code: "CSRF_INVALID", message: "Invalid CSRF token." },
    });
}
//# sourceMappingURL=csrf.js.map