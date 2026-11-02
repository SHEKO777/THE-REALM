import type { FastifyInstance } from "fastify";
import { isCsrfValid } from "../auth/csrf.js";
import { requireAuth } from "../auth/guard.js";
import { launchScout, listScouts } from "./service.js";

export async function registerScoutRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/scout", { preHandler: [requireAuth] }, async (req, reply) => {
    try {
      // Only the caller's own missions ever leave this endpoint.
      const data = await listScouts(req.user!.id);
      return reply.send({ success: true, data });
    } catch (e) {
      const code = (e as { code?: string }).code ?? "INTERNAL";
      const message = e instanceof Error ? e.message : "Request failed.";
      return reply.code(code === "NO_PLAYER" ? 404 : code === "NOT_AVAILABLE_IN_WORLD" ? 409 : 500).send({ success: false, error: { code, message } });
    }
  });

  app.post(
    "/api/scout",
    { preHandler: [requireAuth], config: { rateLimit: { max: 30, timeWindow: "10 minutes" } } },
    async (req, reply) => {
      if (!isCsrfValid(req)) {
        return reply.code(403).send({ success: false, error: { code: "CSRF_INVALID", message: "Invalid CSRF token." } });
      }
      const body = (req.body ?? {}) as { x?: unknown; y?: unknown };
      if (!Number.isInteger(body.x) || !Number.isInteger(body.y)) {
        return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Target coordinates required." } });
      }
      try {
        const data = await launchScout(req.user!.id, body.x as number, body.y as number);
        return reply.code(201).send({ success: true, data });
      } catch (e) {
        const code = (e as { code?: string }).code ?? "INTERNAL";
        const message = e instanceof Error ? e.message : "Request failed.";
        const status = code === "BAD_TARGET" || code === "NO_TERRITORY" ? 400 : code === "NO_PLAYER" ? 404 : code === "NOT_AVAILABLE_IN_WORLD" ? 409 : 500;
        return reply.code(status).send({ success: false, error: { code, message } });
      }
    },
  );
}
