import { LaunchAttackSchema, RegionArmyReturnSchema } from "@the-realm/shared";
import { isCsrfValid } from "../auth/csrf.js";
import { requireAuth } from "../auth/guard.js";
import { cancelAttack, launchAttack, listAttacks, returnArmyToCapital } from "./service.js";
function mapError(e) {
    const code = e.code ?? "INTERNAL";
    const message = e instanceof Error ? e.message : "Request failed.";
    const status = code === "NOT_OWNER" || code === "OWN_TARGET" || code === "CAPITAL_IMMUNE" || code === "CASTLE_PROTECTED" || code === "PROTECTED" || code === "INSUFFICIENT_UNITS" || code === "NOT_MARCHING" || code === "NOT_AVAILABLE_IN_WORLD" || code === "NO_REGION_WORLD" || code === "NO_CAPITAL" || code === "NO_ARMY" || code === "STALE_ARMY" || code === "MARCH_BUSY" || code === "ARMY_MOVED"
        ? 409
        : code === "NO_PLAYER" || code === "NO_WORLD" || code === "NOT_FOUND"
            ? 404
            : code === "INTERNAL"
                ? 500
                : 400;
    return { status, code, message };
}
export async function registerCombatRoutes(app) {
    app.get("/api/attacks", { preHandler: [requireAuth] }, async (req, reply) => {
        try {
            const data = await listAttacks(req.user.id);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    app.post("/api/attacks", { preHandler: [requireAuth], config: { rateLimit: { max: 20, timeWindow: "10 minutes" } } }, async (req, reply) => {
        if (!isCsrfValid(req)) {
            return reply.code(403).send({ success: false, error: { code: "CSRF_INVALID", message: "Invalid CSRF token." } });
        }
        const parsed = LaunchAttackSchema.safeParse(req.body);
        if (!parsed.success) {
            return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid input." } });
        }
        try {
            // Map Phase 13B: one validated body for both worlds (coordinates or
            // region ids); the service resolves it in the ruler's own world.
            const data = await launchAttack(req.user.id, parsed.data);
            return reply.code(201).send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    // Phase 28.1: "Return to Kingdom". The body may name the standing army id
    // for a stale-click check; the destination capital, route and timing are
    // derived server-side from the real game model.
    app.post("/api/attacks/return", { preHandler: [requireAuth], config: { rateLimit: { max: 20, timeWindow: "10 minutes" } } }, async (req, reply) => {
        if (!isCsrfValid(req)) {
            return reply.code(403).send({ success: false, error: { code: "CSRF_INVALID", message: "Invalid CSRF token." } });
        }
        const parsed = RegionArmyReturnSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
            return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid army id." } });
        }
        try {
            const data = await returnArmyToCapital(req.user.id, parsed.data);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            // The return command reports an unreachable capital as a conflict of
            // the current world state; normal march launches keep their Phase 13
            // 400 NO_ROUTE contract.
            const status = m.code === "NO_ROUTE" ? 409 : m.status;
            return reply.code(status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    app.post("/api/attacks/:id/cancel", { preHandler: [requireAuth], config: { rateLimit: { max: 20, timeWindow: "10 minutes" } } }, async (req, reply) => {
        if (!isCsrfValid(req)) {
            return reply.code(403).send({ success: false, error: { code: "CSRF_INVALID", message: "Invalid CSRF token." } });
        }
        const { id } = req.params;
        if (typeof id !== "string" || id.length === 0) {
            return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid id." } });
        }
        try {
            const data = await cancelAttack(req.user.id, id);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
}
//# sourceMappingURL=routes.js.map