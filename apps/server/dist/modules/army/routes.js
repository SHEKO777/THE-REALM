import { HireMercenariesSchema, RecruitSchema } from "@the-realm/shared";
import { isCsrfValid } from "../auth/csrf.js";
import { requireAuth } from "../auth/guard.js";
import { getArmy, hireMercenaries, recruit } from "./service.js";
export async function registerArmyRoutes(app) {
    app.get("/api/army", { preHandler: [requireAuth] }, async (req, reply) => {
        try {
            const data = await getArmy(req.user.id);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const code = e.code ?? "INTERNAL";
            const message = e instanceof Error ? e.message : "Request failed.";
            return reply.code(code === "NO_PLAYER" ? 404 : 500).send({ success: false, error: { code, message } });
        }
    });
    app.post("/api/army/recruit", { preHandler: [requireAuth], config: { rateLimit: { max: 30, timeWindow: "10 minutes" } } }, async (req, reply) => {
        if (!isCsrfValid(req)) {
            return reply.code(403).send({ success: false, error: { code: "CSRF_INVALID", message: "Invalid CSRF token." } });
        }
        const parsed = RecruitSchema.safeParse(req.body);
        if (!parsed.success) {
            return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid input." } });
        }
        try {
            const data = await recruit(req.user.id, parsed.data.type, parsed.data.count);
            return reply.code(201).send({ success: true, data });
        }
        catch (e) {
            const code = e.code ?? "INTERNAL";
            const message = e instanceof Error ? e.message : "Request failed.";
            const status = code === "CAPACITY" || code === "INSUFFICIENT_EQUIPMENT"
                ? 409
                : code === "VALIDATION" || code === "INSUFFICIENT"
                    ? 400
                    : code === "NO_PLAYER"
                        ? 404
                        : 500;
            return reply.code(status).send({ success: false, error: { code, message } });
        }
    });
    // Phase 16: gold-hired mercenaries on a fixed contract. No equipment needed;
    // the contract expires and the worker sweeps the units.
    app.post("/api/army/mercenaries", { preHandler: [requireAuth], config: { rateLimit: { max: 20, timeWindow: "10 minutes" } } }, async (req, reply) => {
        if (!isCsrfValid(req)) {
            return reply.code(403).send({ success: false, error: { code: "CSRF_INVALID", message: "Invalid CSRF token." } });
        }
        const parsed = HireMercenariesSchema.safeParse(req.body);
        if (!parsed.success) {
            return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid input." } });
        }
        try {
            const data = await hireMercenaries(req.user.id, parsed.data.type, parsed.data.count);
            return reply.code(201).send({ success: true, data });
        }
        catch (e) {
            const code = e.code ?? "INTERNAL";
            const message = e instanceof Error ? e.message : "Request failed.";
            const status = code === "CAPACITY" ? 409 : code === "INSUFFICIENT" ? 400 : code === "VALIDATION" ? 400 : code === "NO_PLAYER" ? 404 : 500;
            return reply.code(status).send({ success: false, error: { code, message } });
        }
    });
}
//# sourceMappingURL=routes.js.map