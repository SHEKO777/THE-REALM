import { BuildSchema, RegionBuildingParamsSchema, RegionParamsSchema, TileParamsSchema } from "@the-realm/shared";
import { isCsrfValid } from "../auth/csrf.js";
import { requireAuth } from "../auth/guard.js";
import { construct, constructRegion, listBuildings, listBuildingsRegion, upgrade, upgradeRegion } from "./service.js";
function tileParamsOf(req) {
    return TileParamsSchema.safeParse(req.params);
}
function mapError(e) {
    const code = e.code ?? "INTERNAL";
    const message = e instanceof Error ? e.message : "Request failed.";
    const status = code === "NOT_OWNER" || code === "DUPLICATE_BUILDING" || code === "NO_SLOT" || code === "MAX_LEVEL" || code === "NOT_AVAILABLE_IN_WORLD" || code === "NO_REGION_WORLD"
        ? 409
        : code === "NO_PLAYER" || code === "NO_WORLD" || code === "NOT_FOUND" || code === "NO_BUILDING"
            ? 404
            : code === "INTERNAL"
                ? 500
                : 400;
    return { status, code, message };
}
export async function registerBuildingRoutes(app) {
    app.get("/api/world/tiles/:x/:y/buildings", { preHandler: [requireAuth] }, async (req, reply) => {
        const parsed = tileParamsOf(req);
        if (!parsed.success) {
            return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid coordinates." } });
        }
        try {
            const data = await listBuildings(req.user.id, parsed.data.x, parsed.data.y);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    app.post("/api/world/tiles/:x/:y/buildings", { preHandler: [requireAuth], config: { rateLimit: { max: 30, timeWindow: "10 minutes" } } }, async (req, reply) => {
        if (!isCsrfValid(req)) {
            return reply.code(403).send({ success: false, error: { code: "CSRF_INVALID", message: "Invalid CSRF token." } });
        }
        const coords = tileParamsOf(req);
        const body = BuildSchema.safeParse(req.body);
        if (!coords.success || !body.success) {
            return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid input." } });
        }
        try {
            const data = await construct(req.user.id, coords.data.x, coords.data.y, body.data.type);
            return reply.code(201).send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    app.post("/api/world/tiles/:x/:y/buildings/:type/upgrade", { preHandler: [requireAuth], config: { rateLimit: { max: 30, timeWindow: "10 minutes" } } }, async (req, reply) => {
        if (!isCsrfValid(req)) {
            return reply.code(403).send({ success: false, error: { code: "CSRF_INVALID", message: "Invalid CSRF token." } });
        }
        const coords = tileParamsOf(req);
        const type = req.params.type;
        if (!coords.success || typeof type !== "string") {
            return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid input." } });
        }
        try {
            const data = await upgrade(req.user.id, coords.data.x, coords.data.y, type);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            if (m.code === "VALIDATION")
                m.status = 400;
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    // -------------------------------------------------------------------------
    // Map Phase 13: region-keyed building routes. Same construction rules and
    // costs as the legacy world — only the addressing changes (region id, not
    // coordinates). Ownership is always re-read from the tile row itself.
    // -------------------------------------------------------------------------
    app.get("/api/world/regions/:regionKey/buildings", { preHandler: [requireAuth] }, async (req, reply) => {
        const parsed = RegionParamsSchema.safeParse(req.params);
        if (!parsed.success) {
            return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid region id." } });
        }
        try {
            const data = await listBuildingsRegion(req.user.id, parsed.data.regionKey);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    app.post("/api/world/regions/:regionKey/buildings", { preHandler: [requireAuth], config: { rateLimit: { max: 30, timeWindow: "10 minutes" } } }, async (req, reply) => {
        if (!isCsrfValid(req)) {
            return reply.code(403).send({ success: false, error: { code: "CSRF_INVALID", message: "Invalid CSRF token." } });
        }
        const params = RegionParamsSchema.safeParse(req.params);
        const body = BuildSchema.safeParse(req.body);
        if (!params.success || !body.success) {
            return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid input." } });
        }
        try {
            const data = await constructRegion(req.user.id, params.data.regionKey, body.data.type);
            return reply.code(201).send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    app.post("/api/world/regions/:regionKey/buildings/:type/upgrade", { preHandler: [requireAuth], config: { rateLimit: { max: 30, timeWindow: "10 minutes" } } }, async (req, reply) => {
        if (!isCsrfValid(req)) {
            return reply.code(403).send({ success: false, error: { code: "CSRF_INVALID", message: "Invalid CSRF token." } });
        }
        const params = RegionBuildingParamsSchema.safeParse(req.params);
        if (!params.success) {
            return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid region id." } });
        }
        try {
            const data = await upgradeRegion(req.user.id, params.data.regionKey, params.data.type);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            if (m.code === "VALIDATION")
                m.status = 400;
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
}
//# sourceMappingURL=routes.js.map