import { ClaimParamsSchema } from "@the-realm/shared";
import { isCsrfValid } from "../auth/csrf.js";
import { requireAuth } from "../auth/guard.js";
import { claimInfo, claimTile } from "./service.js";
function paramsOf(req) {
    return ClaimParamsSchema.safeParse(req.params);
}
export async function registerClaimRoutes(app) {
    app.post("/api/world/tiles/:x/:y/claim", {
        preHandler: [requireAuth],
        config: { rateLimit: { max: 30, timeWindow: "10 minutes" } },
    }, async (req, reply) => {
        if (!isCsrfValid(req)) {
            return reply.code(403).send({
                success: false,
                error: { code: "CSRF_INVALID", message: "Invalid CSRF token." },
            });
        }
        const parsed = paramsOf(req);
        if (!parsed.success) {
            return reply.code(400).send({
                success: false,
                error: { code: "VALIDATION", message: "Invalid coordinates." },
            });
        }
        try {
            const data = await claimTile(req.user.id, parsed.data.x, parsed.data.y);
            return reply.code(201).send({ success: true, data });
        }
        catch (e) {
            const code = e.code ?? "INTERNAL";
            const message = e instanceof Error ? e.message : "Request failed.";
            const status = code === "ALREADY_OWNED" || code === "ALREADY_CLAIMED"
                ? 409
                : code === "NO_PLAYER" || code === "NO_WORLD" || code === "NOT_FOUND"
                    ? 404
                    : code === "LEVEL_LOCKED"
                        ? 403
                        : code === "INTERNAL"
                            ? 500
                            : 400;
            return reply.code(status).send({ success: false, error: { code, message } });
        }
    });
    // UI guidance only: cached by the client, never authoritative.
    app.get("/api/world/tiles/:x/:y/claim-info", { preHandler: [requireAuth] }, async (req, reply) => {
        const parsed = paramsOf(req);
        if (!parsed.success) {
            return reply.code(400).send({
                success: false,
                error: { code: "VALIDATION", message: "Invalid coordinates." },
            });
        }
        try {
            const data = await claimInfo(req.user.id, parsed.data.x, parsed.data.y);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const code = e.code ?? "INTERNAL";
            const message = e instanceof Error ? e.message : "Request failed.";
            return reply.code(code === "NO_PLAYER" || code === "NO_WORLD" ? 404 : 500).send({ success: false, error: { code, message } });
        }
    });
}
//# sourceMappingURL=routes.js.map