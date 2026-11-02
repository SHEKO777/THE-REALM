import { RegionScoutLaunchSchema, RegionScoutMissionParamsSchema, RegionScoutRecallSchema, ViewportQuerySchema, } from "@the-realm/shared";
import { isCsrfValid } from "../auth/csrf.js";
import { requireAuth } from "../auth/guard.js";
import { getArmyPositions, getLandmarks, getMinimap, getRegionMap, getSpawns, getTiles, getWorldMeta, listTradeCastles, } from "./service.js";
import { cancelRegionScoutMission, getRegionScoutState, launchRegionScoutMission, recallRegionScout, } from "./scouts.js";
// Map Phase 13: grid-shaped reads refuse region worlds with a clear 409; a
// missing seed stays a 404 (NO_WORLD).
function mapError(e) {
    const code = e.code ?? "INTERNAL";
    const message = e instanceof Error ? e.message : "Request failed.";
    const status = code === "NO_WORLD" || code === "NO_PLAYER" || code === "NOT_FOUND"
        ? 404
        : code === "NOT_AVAILABLE_IN_WORLD" ||
            code === "NO_SCOUT_HQ" ||
            code === "SCOUT_BUSY" ||
            code === "NOT_FRONTIER" ||
            code === "ALREADY_DISCOVERED" ||
            code === "NO_SCOUT" ||
            code === "NO_ROUTE" ||
            code === "NO_PREVIOUS_REGION" ||
            code === "NO_PREVIOUS_ROUTE" ||
            code === "SCOUT_RETURN_LOCKED" ||
            code === "NOT_ACTIVE"
            ? 409
            : code === "OUT_OF_BOUNDS" || code === "VIEWPORT_TOO_LARGE" || code === "VALIDATION"
                ? 400
                : 500;
    return { status, code, message };
}
export async function registerWorldRoutes(app) {
    app.get("/api/world", { preHandler: [requireAuth] }, async (req, reply) => {
        try {
            const data = await getWorldMeta(req.user.id);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    app.get("/api/world/tiles", { preHandler: [requireAuth] }, async (req, reply) => {
        const parsed = ViewportQuerySchema.safeParse(req.query);
        if (!parsed.success) {
            return reply.code(400).send({
                success: false,
                error: { code: "VALIDATION", message: parsed.error.issues[0]?.message ?? "Invalid viewport." },
            });
        }
        try {
            const q = parsed.data;
            const data = await getTiles(req.user.id, q.minX, q.maxX, q.minY, q.maxY);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    app.get("/api/world/landmarks", { preHandler: [requireAuth] }, async (req, reply) => {
        try {
            const data = await getLandmarks(req.user.id);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    // Phase 23: the five protected trade castles. Permanent public locations —
    // every ruler may know and use them, so no scouting gate applies.
    app.get("/api/world/castles", { preHandler: [requireAuth] }, async (req, reply) => {
        try {
            const data = await listTradeCastles(req.user.id);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    app.get("/api/world/armies", { preHandler: [requireAuth] }, async (req, reply) => {
        try {
            const data = await getArmyPositions(req.user.id);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    app.get("/api/world/minimap", { preHandler: [requireAuth] }, async (req, reply) => {
        try {
            const data = await getMinimap(req.user.id);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    // -------------------------------------------------------------------------
    // Map Phase 13: region-world reads. Server truth for the blue outlines
    // (spawn geometry) and for owned region ids (regionmap).
    // -------------------------------------------------------------------------
    app.get("/api/world/spawns", { preHandler: [requireAuth] }, async (req, reply) => {
        try {
            const data = await getSpawns(req.user.id);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    app.get("/api/world/regionmap", { preHandler: [requireAuth] }, async (req, reply) => {
        try {
            const data = await getRegionMap(req.user.id);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    // -------------------------------------------------------------------------
    // Phase 25: private frontier scouting. GET returns only the caller's own
    // scout, mission and frontier; POST accepts only a target region id.
    // -------------------------------------------------------------------------
    app.get("/api/world/scout", { preHandler: [requireAuth] }, async (req, reply) => {
        try {
            const data = await getRegionScoutState(req.user.id);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    app.post("/api/world/scout/missions", { preHandler: [requireAuth], config: { rateLimit: { max: 30, timeWindow: "10 minutes" } } }, async (req, reply) => {
        if (!isCsrfValid(req)) {
            return reply.code(403).send({ success: false, error: { code: "CSRF_INVALID", message: "Invalid CSRF token." } });
        }
        const parsed = RegionScoutLaunchSchema.safeParse(req.body);
        if (!parsed.success) {
            return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid target region." } });
        }
        try {
            const data = await launchRegionScoutMission(req.user.id, parsed.data.targetRegionKey);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    // Phase 28 / recall fix: return a field scout to an explicit destination - its own
    // Scout HQ or the region it actually occupied before. CSRF-protected like
    // every mutation; the service re-reads HQ, scout and active missions. A
    // missing/invalid destination is VALIDATION, never an implicit HQ fallback.
    app.post("/api/world/scout/recall", { preHandler: [requireAuth], config: { rateLimit: { max: 60, timeWindow: "10 minutes" } } }, async (req, reply) => {
        if (!isCsrfValid(req)) {
            return reply.code(403).send({ success: false, error: { code: "CSRF_INVALID", message: "Invalid CSRF token." } });
        }
        const parsed = RegionScoutRecallSchema.safeParse(req.body);
        if (!parsed.success) {
            return reply.code(400).send({
                success: false,
                error: { code: "VALIDATION", message: "Choose a return destination (hq or previous)." },
            });
        }
        try {
            const data = await recallRegionScout(req.user.id, parsed.data.destination);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    app.post("/api/world/scout/missions/:missionId/cancel", { preHandler: [requireAuth], config: { rateLimit: { max: 60, timeWindow: "10 minutes" } } }, async (req, reply) => {
        if (!isCsrfValid(req)) {
            return reply.code(403).send({ success: false, error: { code: "CSRF_INVALID", message: "Invalid CSRF token." } });
        }
        const parsed = RegionScoutMissionParamsSchema.safeParse(req.params);
        if (!parsed.success) {
            return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid mission id." } });
        }
        const body = RegionScoutRecallSchema.safeParse(req.body);
        if (!body.success) {
            return reply.code(400).send({
                success: false,
                error: { code: "VALIDATION", message: "Choose a return destination (hq or previous)." },
            });
        }
        try {
            const data = await cancelRegionScoutMission(req.user.id, parsed.data.missionId, body.data.destination);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
}
//# sourceMappingURL=routes.js.map