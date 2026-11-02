import { isCsrfValid } from "../auth/csrf.js";
import { requireAuth } from "../auth/guard.js";
import { dispatchCaravan, getCaravan, interceptCaravan, listCaravanMarkers, listCaravans } from "./service.js";
function mapError(e) {
    const code = e.code ?? "INTERNAL";
    const message = e instanceof Error ? e.message : "Request failed.";
    const status = code === "NOT_FOUND" || code === "NO_PLAYER"
        ? 404
        : code === "OWN_CARAVAN" || code === "CARAVAN_GONE"
            ? 410
            : code === "NOT_AVAILABLE_IN_WORLD"
                ? 409
                : code === "INTERNAL"
                    ? 500
                    : 400;
    return { status, code, message };
}
export async function registerCaravanRoutes(app) {
    app.get("/api/caravans", { preHandler: [requireAuth] }, async (req, reply) => {
        try {
            const data = await listCaravans(req.user.id);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    // Public marker feed for the map: positions and status, never cargo.
    app.get("/api/world/caravans", { preHandler: [requireAuth] }, async (req, reply) => {
        try {
            const data = await listCaravanMarkers(Date.now(), req.user.id);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    app.get("/api/caravans/:id", { preHandler: [requireAuth] }, async (req, reply) => {
        const { id } = req.params;
        if (!id || !/^[0-9a-f-]{36}$/i.test(id)) {
            return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid id." } });
        }
        try {
            const data = await getCaravan(req.user.id, id);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    app.post("/api/caravans", { preHandler: [requireAuth], config: { rateLimit: { max: 20, timeWindow: "10 minutes" } } }, async (req, reply) => {
        if (!isCsrfValid(req)) {
            return reply.code(403).send({ success: false, error: { code: "CSRF_INVALID", message: "Invalid CSRF token." } });
        }
        const body = (req.body ?? {});
        if (!Number.isInteger(body.toX) || !Number.isInteger(body.toY)) {
            return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Destination required." } });
        }
        const cargo = (body.cargo ?? {});
        try {
            const data = await dispatchCaravan(req.user.id, {
                toX: body.toX,
                toY: body.toY,
                cargo: {
                    gold: Number(cargo.gold ?? 0),
                    resources: (cargo.resources ?? {}),
                    items: (cargo.items ?? []),
                },
                escort: body.escort === true,
                kind: typeof body.kind === "string" ? body.kind : "TRADE",
            });
            return reply.code(201).send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    app.post("/api/caravans/:id/intercept", { preHandler: [requireAuth], config: { rateLimit: { max: 20, timeWindow: "10 minutes" } } }, async (req, reply) => {
        if (!isCsrfValid(req)) {
            return reply.code(403).send({ success: false, error: { code: "CSRF_INVALID", message: "Invalid CSRF token." } });
        }
        const { id } = req.params;
        if (!id || !/^[0-9a-f-]{36}$/i.test(id)) {
            return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid id." } });
        }
        try {
            const data = await interceptCaravan(req.user.id, id);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
}
//# sourceMappingURL=routes.js.map