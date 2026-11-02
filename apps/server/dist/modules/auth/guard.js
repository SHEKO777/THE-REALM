import { prisma } from "../../app.js";
import { sha256Hex } from "./tokens.js";
import { SESSION_COOKIE } from "./session.js";
export async function requireAuth(req, reply) {
    const raw = req.cookies?.[SESSION_COOKIE];
    if (!raw) {
        await reply
            .code(401)
            .send({ success: false, error: { code: "UNAUTHORIZED", message: "Not authenticated." } });
        return;
    }
    const session = await prisma.session.findUnique({
        where: { tokenHash: sha256Hex(raw) },
        include: { user: true },
    });
    if (!session || session.expiresAt.getTime() < Date.now()) {
        if (session)
            await prisma.session.delete({ where: { id: session.id } });
        await reply
            .code(401)
            .send({ success: false, error: { code: "UNAUTHORIZED", message: "Session expired." } });
        return;
    }
    req.user = { id: session.user.id, email: session.user.email, role: session.user.role };
}
export function requireRole(role) {
    return async function (req, reply) {
        if (!req.user) {
            await reply
                .code(401)
                .send({ success: false, error: { code: "UNAUTHORIZED", message: "Not authenticated." } });
            return;
        }
        if (req.user.role !== role) {
            await reply
                .code(403)
                .send({ success: false, error: { code: "FORBIDDEN", message: "Admin access required." } });
        }
    };
}
export async function registerAuthDecorators(app) {
    app.decorateRequest("user", undefined);
    void app;
}
//# sourceMappingURL=guard.js.map