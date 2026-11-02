import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth/guard.js";
import { getRankings, type RankMetric } from "./service.js";

export async function registerRankingRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/rankings", { preHandler: [requireAuth] }, async (req, reply) => {
    const q = req.query as { by?: string; page?: string };
    const by = (q.by ?? "power") as RankMetric;
    const page = q.page === undefined ? 1 : Number(q.page);
    try {
      const data = await getRankings(by, page);
      return reply.send({ success: true, data });
    } catch (e) {
      const code = (e as { code?: string }).code ?? "INTERNAL";
      const message = e instanceof Error ? e.message : "Request failed.";
      return reply.code(code === "VALIDATION" ? 400 : 500).send({ success: false, error: { code, message } });
    }
  });
}
