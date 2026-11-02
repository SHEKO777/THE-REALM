import { CreatePlayerSchema } from "@the-realm/shared";
import { isCsrfValid } from "../auth/csrf.js";
import { requireAuth } from "../auth/guard.js";
import { createPlayer, getMine, getPublic, listArchetypes, listNations } from "./service.js";
export async function registerPlayerRoutes(app) {
    // Phase D: nation catalogue (public — the creation screen needs it before a
    // session exists). The old path stays as an alias returning the same list.
    app.get("/api/nations", async (_req, reply) => {
        return reply.send({ success: true, data: listNations() });
    });
    app.get("/api/archetypes", async (_req, reply) => {
        return reply.send({ success: true, data: listArchetypes() });
    });
    app.post("/api/players", {
        preHandler: [requireAuth],
        config: { rateLimit: { max: 5, timeWindow: "10 minutes" } },
    }, async (req, reply) => {
        if (!isCsrfValid(req)) {
            return reply.code(403).send({
                success: false,
                error: { code: "CSRF_INVALID", message: "Invalid CSRF token." },
            });
        }
        const parsed = CreatePlayerSchema.safeParse(req.body);
        if (!parsed.success) {
            return reply.code(400).send({
                success: false,
                error: { code: "VALIDATION", message: parsed.error.issues[0]?.message ?? "Invalid input." },
            });
        }
        try {
            const data = await createPlayer(req.user.id, parsed.data.displayName, parsed.data.classId);
            return reply.code(201).send({ success: true, data });
        }
        catch (e) {
            const code = e.code ?? "INTERNAL";
            const message = e instanceof Error ? e.message : "Request failed.";
            const status = code === "PLAYER_EXISTS" || code === "NAME_TAKEN" || code === "SPAWNS_FULL"
                ? 409
                : code === "VALIDATION"
                    ? 400
                    : 500;
            return reply.code(status).send({ success: false, error: { code, message } });
        }
    });
    app.get("/api/players/me", { preHandler: [requireAuth] }, async (req, reply) => {
        try {
            const data = await getMine(req.user.id);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const code = e.code ?? "INTERNAL";
            const message = e instanceof Error ? e.message : "Request failed.";
            return reply.code(code === "NO_PLAYER" ? 404 : 500).send({ success: false, error: { code, message } });
        }
    });
    app.get("/api/players/:id", { preHandler: [requireAuth] }, async (req, reply) => {
        const { id } = req.params;
        if (!/^[0-9a-f-]{36}$/i.test(id)) {
            return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid id." } });
        }
        try {
            const data = await getPublic(id);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const code = e.code ?? "INTERNAL";
            const message = e instanceof Error ? e.message : "Request failed.";
            return reply.code(code === "NOT_FOUND" ? 404 : 500).send({ success: false, error: { code, message } });
        }
    });
}
//# sourceMappingURL=routes.js.map