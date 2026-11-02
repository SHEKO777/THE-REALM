import { requireAuth } from "../auth/guard.js";
import { getRankings } from "./service.js";
export async function registerRankingRoutes(app) {
    app.get("/api/rankings", { preHandler: [requireAuth] }, async (req, reply) => {
        const q = req.query;
        const by = (q.by ?? "power");
        const page = q.page === undefined ? 1 : Number(q.page);
        try {
            const data = await getRankings(by, page);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const code = e.code ?? "INTERNAL";
            const message = e instanceof Error ? e.message : "Request failed.";
            return reply.code(code === "VALIDATION" ? 400 : 500).send({ success: false, error: { code, message } });
        }
    });
}
//# sourceMappingURL=routes.js.map