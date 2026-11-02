import { isCsrfValid } from "../auth/csrf.js";
import { requireAuth } from "../auth/guard.js";
import { collect, getEconomy } from "./service.js";
export async function registerEconomyRoutes(app) {
    app.get("/api/economy", { preHandler: [requireAuth] }, async (req, reply) => {
        try {
            const data = await getEconomy(req.user.id);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const code = e.code ?? "INTERNAL";
            const message = e instanceof Error ? e.message : "Request failed.";
            const status = code === "NO_PLAYER" || code === "NO_ECONOMY" ? 404 : 500;
            return reply.code(status).send({ success: false, error: { code, message } });
        }
    });
    app.post("/api/economy/collect", { preHandler: [requireAuth], config: { rateLimit: { max: 60, timeWindow: "10 minutes" } } }, async (req, reply) => {
        if (!isCsrfValid(req)) {
            return reply.code(403).send({
                success: false,
                error: { code: "CSRF_INVALID", message: "Invalid CSRF token." },
            });
        }
        try {
            const data = await collect(req.user.id);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const code = e.code ?? "INTERNAL";
            const message = e instanceof Error ? e.message : "Request failed.";
            const status = code === "NO_PLAYER" || code === "NO_ECONOMY" ? 404 : 500;
            return reply.code(status).send({ success: false, error: { code, message } });
        }
    });
}
//# sourceMappingURL=routes.js.map