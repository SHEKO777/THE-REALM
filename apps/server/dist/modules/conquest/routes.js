import { ConquestInfoSchema, RegionParamsSchema } from "@the-realm/shared";
import { requireAuth } from "../auth/guard.js";
import { conquestInfo, conquestInfoRegion, listRegions, strongholdInfo, strongholdInfoRegion } from "./service.js";
// Map Phase 13B: region-keyed guidance errors. Grid rulers are refused with
// NO_REGION_WORLD; a missing region is NOT_FOUND; everything else mirrors the
// coordinate routes.
function regionMapError(e) {
    const code = e.code ?? "INTERNAL";
    const message = e instanceof Error ? e.message : "Request failed.";
    const status = code === "NOT_AVAILABLE_IN_WORLD" || code === "NO_REGION_WORLD"
        ? 409
        : code === "NO_PLAYER" || code === "NO_WORLD" || code === "NOT_FOUND"
            ? 404
            : code === "INTERNAL"
                ? 500
                : 400;
    return { status, code, message };
}
// Phase 16: the gold-claim endpoint is GONE. Territory changes hands only via
// military marches (POST /api/attacks). These routes are read-only guidance.
export async function registerConquestRoutes(app) {
    app.get("/api/world/tiles/:x/:y/conquest-info", { preHandler: [requireAuth] }, async (req, reply) => {
        const parsed = ConquestInfoSchema.safeParse(req.params);
        if (!parsed.success) {
            return reply.code(400).send({
                success: false,
                error: { code: "VALIDATION", message: "Invalid coordinates." },
            });
        }
        try {
            const data = await conquestInfo(req.user.id, parsed.data.x, parsed.data.y);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const code = e.code ?? "INTERNAL";
            const message = e instanceof Error ? e.message : "Request failed.";
            const status = code === "NOT_AVAILABLE_IN_WORLD" ? 409 : code === "NO_PLAYER" || code === "NO_WORLD" ? 404 : code === "INTERNAL" ? 500 : 400;
            return reply.code(status).send({ success: false, error: { code, message } });
        }
    });
    // Phase 17: the selection panel for a strategic location. Read-only.
    app.get("/api/world/tiles/:x/:y/stronghold", { preHandler: [requireAuth] }, async (req, reply) => {
        const parsed = ConquestInfoSchema.safeParse(req.params);
        if (!parsed.success) {
            return reply.code(400).send({
                success: false,
                error: { code: "VALIDATION", message: "Invalid coordinates." },
            });
        }
        try {
            const data = await strongholdInfo(req.user.id, parsed.data.x, parsed.data.y);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const code = e.code ?? "INTERNAL";
            const message = e instanceof Error ? e.message : "Request failed.";
            const status = code === "NOT_AVAILABLE_IN_WORLD" ? 409 : code === "NO_PLAYER" || code === "NO_WORLD" ? 404 : code === "INTERNAL" ? 500 : 400;
            return reply.code(status).send({ success: false, error: { code, message } });
        }
    });
    // -------------------------------------------------------------------------
    // Map Phase 13B: region-keyed equivalents of the guidance above, computed
    // on the region graph (edge-adjacency, TileEdge routing). Read-only.
    // -------------------------------------------------------------------------
    app.get("/api/world/regions/:regionKey/conquest-info", { preHandler: [requireAuth] }, async (req, reply) => {
        const parsed = RegionParamsSchema.safeParse(req.params);
        if (!parsed.success) {
            return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid region id." } });
        }
        try {
            const data = await conquestInfoRegion(req.user.id, parsed.data.regionKey);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = regionMapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    app.get("/api/world/regions/:regionKey/stronghold", { preHandler: [requireAuth] }, async (req, reply) => {
        const parsed = RegionParamsSchema.safeParse(req.params);
        if (!parsed.success) {
            return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid region id." } });
        }
        try {
            const data = await strongholdInfoRegion(req.user.id, parsed.data.regionKey);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = regionMapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    app.get("/api/world/regions", { preHandler: [requireAuth] }, async (req, reply) => {
        try {
            const data = await listRegions(req.user.id);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const code = e.code ?? "INTERNAL";
            const message = e instanceof Error ? e.message : "Request failed.";
            return reply.code(code === "NOT_AVAILABLE_IN_WORLD" ? 409 : code === "NO_PLAYER" || code === "NO_WORLD" ? 404 : 500).send({ success: false, error: { code, message } });
        }
    });
}
//# sourceMappingURL=routes.js.map