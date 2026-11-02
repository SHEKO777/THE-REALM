import type { FastifyInstance } from "fastify";
import { isCsrfValid } from "../auth/csrf.js";
import { requireAuth } from "../auth/guard.js";
import { collectCraftingJob, listCraftingJobs, listRecipes, startCraftingJob } from "./service.js";

function mapError(e: unknown): { status: number; code: string; message: string } {
  const code = (e as { code?: string }).code ?? "INTERNAL";
  const message = e instanceof Error ? e.message : "Request failed.";
  const status =
    code === "NOT_FOUND" || code === "NO_PLAYER"
      ? 404
      : code === "ALREADY_COLLECTED" || code === "NOT_READY" || code === "RECIPE_LOCKED"
        ? 409
        : code === "INTERNAL"
          ? 500
          : 400;
  return { status, code, message };
}

export async function registerCraftingRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/craft/recipes", { preHandler: [requireAuth] }, async (req, reply) => {
    try {
      const data = await listRecipes(req.user!.id);
      return reply.send({ success: true, data });
    } catch (e) {
      const m = mapError(e);
      return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
    }
  });

  app.get("/api/craft/jobs", { preHandler: [requireAuth] }, async (req, reply) => {
    try {
      const data = await listCraftingJobs(req.user!.id);
      return reply.send({ success: true, data });
    } catch (e) {
      const m = mapError(e);
      return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
    }
  });

  app.post(
    "/api/craft/jobs",
    { preHandler: [requireAuth], config: { rateLimit: { max: 20, timeWindow: "10 minutes" } } },
    async (req, reply) => {
      if (!isCsrfValid(req)) {
        return reply.code(403).send({ success: false, error: { code: "CSRF_INVALID", message: "Invalid CSRF token." } });
      }
      const body = (req.body ?? {}) as { recipeId?: unknown; blacksmithId?: unknown };
      if (typeof body.recipeId !== "string" || typeof body.blacksmithId !== "string") {
        return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Recipe and smith required." } });
      }
      try {
        const data = await startCraftingJob(req.user!.id, body.recipeId, body.blacksmithId);
        return reply.code(201).send({ success: true, data });
      } catch (e) {
        const m = mapError(e);
        return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
      }
    },
  );

  app.post(
    "/api/craft/jobs/:id/collect",
    { preHandler: [requireAuth], config: { rateLimit: { max: 30, timeWindow: "10 minutes" } } },
    async (req, reply) => {
      if (!isCsrfValid(req)) {
        return reply.code(403).send({ success: false, error: { code: "CSRF_INVALID", message: "Invalid CSRF token." } });
      }
      const { id } = req.params as { id?: string };
      if (!id || !/^[0-9a-f-]{36}$/i.test(id)) {
        return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid id." } });
      }
      try {
        const data = await collectCraftingJob(req.user!.id, id);
        return reply.send({ success: true, data });
      } catch (e) {
        const m = mapError(e);
        return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
      }
    },
  );
}
