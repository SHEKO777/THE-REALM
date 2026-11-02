import { ProposeTradeSchema } from "@the-realm/shared";
import { isCsrfValid } from "../auth/csrf.js";
import { requireAuth } from "../auth/guard.js";
import { acceptTrade, cancelTrade, confirmTrade, dispatchTradeCaravan, listTrades, proposeTrade, settleTrades } from "./service.js";
function deny(reply) {
    return reply.code(403).send({ success: false, error: { code: "CSRF_INVALID", message: "Invalid CSRF token." } });
}
function validId(id) {
    return typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id);
}
function mapError(e) {
    const code = e.code ?? "INTERNAL";
    const message = e instanceof Error ? e.message : "Request failed.";
    const status = code === "ITEM_LOCKED" || code === "SELF_TRADE" || code === "TRADE_INVALID" || code === "ALREADY_DISPATCHED" || code === "NOT_AVAILABLE_IN_WORLD"
        ? 409
        : code === "NO_PLAYER" || code === "NOT_FOUND"
            ? 404
            : code === "INTERNAL"
                ? 500
                : 400;
    return { status, code, message };
}
export async function registerTradeRoutes(app) {
    app.get("/api/trades", { preHandler: [requireAuth] }, async (req, reply) => {
        try {
            const data = await listTrades(req.user.id);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    app.post("/api/trades", { preHandler: [requireAuth], config: { rateLimit: { max: 20, timeWindow: "10 minutes" } } }, async (req, reply) => {
        if (!isCsrfValid(req))
            return deny(reply);
        const parsed = ProposeTradeSchema.safeParse(req.body);
        if (!parsed.success) {
            return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid input." } });
        }
        try {
            const data = await proposeTrade(req.user.id, parsed.data.partner, parsed.data.offer, parsed.data.request, parsed.data.castleId);
            return reply.code(201).send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    app.post("/api/trades/:id/accept", { preHandler: [requireAuth], config: { rateLimit: { max: 20, timeWindow: "10 minutes" } } }, async (req, reply) => {
        if (!isCsrfValid(req))
            return deny(reply);
        const { id } = req.params;
        if (!validId(id)) {
            return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid id." } });
        }
        try {
            const data = await acceptTrade(req.user.id, id);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    app.post("/api/trades/:id/cancel", { preHandler: [requireAuth], config: { rateLimit: { max: 20, timeWindow: "10 minutes" } } }, async (req, reply) => {
        if (!isCsrfValid(req))
            return deny(reply);
        const { id } = req.params;
        if (!validId(id)) {
            return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid id." } });
        }
        try {
            const data = await cancelTrade(req.user.id, id);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    app.post("/api/trades/:id/dispatch", { preHandler: [requireAuth], config: { rateLimit: { max: 20, timeWindow: "10 minutes" } } }, async (req, reply) => {
        if (!isCsrfValid(req))
            return deny(reply);
        const { id } = req.params;
        if (!validId(id)) {
            return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid id." } });
        }
        try {
            const data = await dispatchTradeCaravan(req.user.id, id);
            return reply.code(201).send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    app.post("/api/trades/:id/confirm", { preHandler: [requireAuth], config: { rateLimit: { max: 20, timeWindow: "10 minutes" } } }, async (req, reply) => {
        if (!isCsrfValid(req))
            return deny(reply);
        const { id } = req.params;
        if (!validId(id)) {
            return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid id." } });
        }
        try {
            const data = await confirmTrade(req.user.id, id);
            // Settle immediately when both sides have confirmed (sweep backstops).
            await settleTrades();
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
}
//# sourceMappingURL=routes.js.map