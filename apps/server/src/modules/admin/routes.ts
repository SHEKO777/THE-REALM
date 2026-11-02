import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { AdminEventSchema, AdminGrantSchema, AdminRoleSchema } from "@the-realm/shared";
import { isCsrfValid } from "../auth/csrf.js";
import { requireAuth, requireRole } from "../auth/guard.js";
import { getOverview, grantResources, listAudit, searchPlayers, setRole, spawnEvent } from "./service.js";

const guard = [requireAuth, requireRole("ADMIN")] as const;

function deny(reply: FastifyReply) {
  return reply.code(403).send({ success: false, error: { code: "CSRF_INVALID", message: "Invalid CSRF token." } });
}

function mapError(e: unknown): { status: number; code: string; message: string } {
  const code = (e as { code?: string }).code ?? "INTERNAL";
  const message = e instanceof Error ? e.message : "Request failed.";
  const status =
    code === "SELF_ROLE"
      ? 409
      : code === "NOT_FOUND" || code === "NO_PLAYER"
        ? 404
        : code === "FORBIDDEN"
          ? 403
          : code === "UNAUTHORIZED"
            ? 401
            : code === "INTERNAL"
              ? 500
              : 400;
  return { status, code, message };
}

function authed(req: FastifyRequest, reply: FastifyReply): string | null {
  if (!isCsrfValid(req)) {
    void deny(reply);
    return null;
  }
  return req.user!.id;
}

export async function registerAdminRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/admin/overview", { preHandler: [...guard] }, async (req, reply) => {
    try {
      const data = await getOverview(req.user!.id);
      return reply.send({ success: true, data });
    } catch (e) {
      const m = mapError(e);
      return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
    }
  });

  app.get("/api/admin/players", { preHandler: [...guard] }, async (req, reply) => {
    const q = req.query as { q?: string; page?: string };
    try {
      const data = await searchPlayers(req.user!.id, q.q ?? "", q.page === undefined ? 1 : Number(q.page));
      return reply.send({ success: true, data });
    } catch (e) {
      const m = mapError(e);
      return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
    }
  });

  app.get("/api/admin/audit", { preHandler: [...guard] }, async (req, reply) => {
    const q = req.query as { page?: string };
    try {
      const data = await listAudit(req.user!.id, q.page === undefined ? 1 : Number(q.page));
      return reply.send({ success: true, data });
    } catch (e) {
      const m = mapError(e);
      return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
    }
  });

  app.post("/api/admin/grant", { preHandler: [...guard], config: { rateLimit: { max: 30, timeWindow: "10 minutes" } } }, async (req, reply) => {
    const uid = authed(req, reply);
    if (!uid) return;
    const parsed = AdminGrantSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid input." } });
    }
    try {
      const data = await grantResources(uid, parsed.data.displayName, parsed.data.resource, parsed.data.amount);
      return reply.send({ success: true, data });
    } catch (e) {
      const m = mapError(e);
      return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
    }
  });

  app.post("/api/admin/role", { preHandler: [...guard], config: { rateLimit: { max: 10, timeWindow: "10 minutes" } } }, async (req, reply) => {
    const uid = authed(req, reply);
    if (!uid) return;
    const parsed = AdminRoleSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid input." } });
    }
    try {
      const data = await setRole(uid, parsed.data.displayName, parsed.data.role);
      return reply.send({ success: true, data });
    } catch (e) {
      const m = mapError(e);
      return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
    }
  });

  app.post("/api/admin/events", { preHandler: [...guard], config: { rateLimit: { max: 10, timeWindow: "10 minutes" } } }, async (req, reply) => {
    const uid = authed(req, reply);
    if (!uid) return;
    const parsed = AdminEventSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid input." } });
    }
    try {
      const data = await spawnEvent(uid, parsed.data.name, parsed.data.durationHours);
      return reply.send({ success: true, data });
    } catch (e) {
      const m = mapError(e);
      return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
    }
  });
}
