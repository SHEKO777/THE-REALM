import type { FastifyInstance } from "fastify";
import { isCsrfValid } from "../auth/csrf.js";
import { requireAuth } from "../auth/guard.js";
import { assignCommander, listHeroes } from "./service.js";

export async function registerHeroRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/heroes", { preHandler: [requireAuth] }, async (req, reply) => {
    try {
      const data = await listHeroes(req.user!.id);
      return reply.send({ success: true, data });
    } catch (e) {
      const code = (e as { code?: string }).code ?? "INTERNAL";
      const message = e instanceof Error ? e.message : "Request failed.";
      return reply.code(code === "NO_PLAYER" ? 404 : 500).send({ success: false, error: { code, message } });
    }
  });

  app.post(
    "/api/heroes/:id/command",
    { preHandler: [requireAuth] },
    async (req, reply) => {
      if (!isCsrfValid(req)) {
        return reply.code(403).send({ success: false, error: { code: "CSRF_INVALID", message: "Invalid CSRF token." } });
      }
      const { id } = req.params as { id?: string };
      if (!id || !/^[0-9a-f-]{36}$/i.test(id)) {
        return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid id." } });
      }
      try {
        const data = await assignCommander(req.user!.id, id);
        return reply.send({ success: true, data });
      } catch (e) {
        const code = (e as { code?: string }).code ?? "INTERNAL";
        const message = e instanceof Error ? e.message : "Request failed.";
        const status = code === "NO_HERO" || code === "NO_PLAYER" ? 404 : code === "HERO_UNAVAILABLE" || code === "NO_ARMY" ? 409 : 400;
        return reply.code(status).send({ success: false, error: { code, message } });
      }
    },
  );
}
