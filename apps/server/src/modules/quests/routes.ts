import type { FastifyInstance } from "fastify";
import { isCsrfValid } from "../auth/csrf.js";
import { requireAuth } from "../auth/guard.js";
import { claimQuestReward, listQuests } from "./service.js";

export async function registerQuestRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/quests", { preHandler: [requireAuth] }, async (req, reply) => {
    try {
      const data = await listQuests(req.user!.id);
      return reply.send({ success: true, data });
    } catch (e) {
      const code = (e as { code?: string }).code ?? "INTERNAL";
      const message = e instanceof Error ? e.message : "Request failed.";
      return reply.code(code === "NO_PLAYER" ? 404 : 500).send({ success: false, error: { code, message } });
    }
  });

  app.post(
    "/api/quest-progress/:id/claim",
    { preHandler: [requireAuth], config: { rateLimit: { max: 30, timeWindow: "10 minutes" } } },
    async (req, reply) => {
      if (!isCsrfValid(req)) {
        return reply.code(403).send({ success: false, error: { code: "CSRF_INVALID", message: "Invalid CSRF token." } });
      }
      const { id } = req.params as { id: string };
      if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) {
        return reply.code(404).send({ success: false, error: { code: "NOT_FOUND", message: "Quest not found." } });
      }
      try {
        const data = await claimQuestReward(req.user!.id, id);
        return reply.send({ success: true, data });
      } catch (e) {
        const code = (e as { code?: string }).code ?? "INTERNAL";
        const message = e instanceof Error ? e.message : "Request failed.";
        const status = code === "NOT_COMPLETE" || code === "ALREADY_CLAIMED_REWARD" ? 409 : code === "NOT_FOUND" || code === "NO_PLAYER" ? 404 : 500;
        return reply.code(status).send({ success: false, error: { code, message } });
      }
    },
  );
}
