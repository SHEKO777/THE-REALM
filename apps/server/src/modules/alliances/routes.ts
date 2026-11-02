import type { FastifyInstance, FastifyReply } from "fastify";
import { AllianceActionSchema, CreateAllianceSchema } from "@the-realm/shared";
import { isCsrfValid } from "../auth/csrf.js";
import { requireAuth } from "../auth/guard.js";
import {
  acceptInvite,
  createAlliance,
  declineInvite,
  disbandAlliance,
  getAlliance,
  invitePlayer,
  kickMember,
  leaveAlliance,
  setRole,
  transferLeadership,
} from "./service.js";

function deny(reply: FastifyReply) {
  return reply.code(403).send({ success: false, error: { code: "CSRF_INVALID", message: "Invalid CSRF token." } });
}

function mapError(e: unknown): { status: number; code: string; message: string } {
  const code = (e as { code?: string }).code ?? "INTERNAL";
  const message = e instanceof Error ? e.message : "Request failed.";
  const status =
    code === "FORBIDDEN_ROLE" || code === "ALREADY_MEMBER" || code === "ALREADY_INVITED" || code === "TRANSFER_REQUIRED" || code === "INVITE_INVALID" || code === "NOT_EMPTY"
      ? 409
      : code === "NO_PLAYER" || code === "NOT_FOUND" || code === "NOT_MEMBER"
        ? 404
        : code === "INTERNAL"
          ? 500
          : 400;
  return { status, code, message };
}

export async function registerAllianceRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/alliance", { preHandler: [requireAuth] }, async (req, reply) => {
    try {
      const data = await getAlliance(req.user!.id);
      return reply.send({ success: true, data });
    } catch (e) {
      const m = mapError(e);
      return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
    }
  });

  app.post(
    "/api/alliance",
    { preHandler: [requireAuth], config: { rateLimit: { max: 10, timeWindow: "10 minutes" } } },
    async (req, reply) => {
      if (!isCsrfValid(req)) return deny(reply);
      const parsed = CreateAllianceSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid input." } });
      }
      try {
        const data = await createAlliance(req.user!.id, parsed.data.name, parsed.data.tag);
        return reply.code(201).send({ success: true, data });
      } catch (e) {
        const m = mapError(e);
        return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
      }
    },
  );

  async function act(
    req: { body: unknown; user?: { id: string } },
    reply: FastifyReply,
    fn: (userId: string, target: string) => Promise<unknown>,
  ) {
    if (!isCsrfValid(req as never)) return deny(reply);
    const parsed = AllianceActionSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid input." } });
    }
    try {
      const data = await fn(req.user!.id, parsed.data.displayName);
      return reply.send({ success: true, data });
    } catch (e) {
      const m = mapError(e);
      return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
    }
  }

  app.post("/api/alliance/invite", { preHandler: [requireAuth], config: { rateLimit: { max: 20, timeWindow: "10 minutes" } } }, (req, reply) => act(req, reply, invitePlayer));
  app.post("/api/alliance/kick", { preHandler: [requireAuth], config: { rateLimit: { max: 20, timeWindow: "10 minutes" } } }, (req, reply) => act(req, reply, kickMember));
  app.post("/api/alliance/promote", { preHandler: [requireAuth], config: { rateLimit: { max: 20, timeWindow: "10 minutes" } } }, (req, reply) =>
    act(req, reply, (uid, name) => setRole(uid, name, "OFFICER")),
  );
  app.post("/api/alliance/demote", { preHandler: [requireAuth], config: { rateLimit: { max: 20, timeWindow: "10 minutes" } } }, (req, reply) =>
    act(req, reply, (uid, name) => setRole(uid, name, "MEMBER")),
  );
  app.post("/api/alliance/transfer", { preHandler: [requireAuth], config: { rateLimit: { max: 10, timeWindow: "10 minutes" } } }, (req, reply) =>
    act(req, reply, transferLeadership),
  );

  app.post(
    "/api/alliance/invites/:id/accept",
    { preHandler: [requireAuth], config: { rateLimit: { max: 20, timeWindow: "10 minutes" } } },
    async (req, reply) => {
      if (!isCsrfValid(req)) return deny(reply);
      const { id } = req.params as { id?: string };
      if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) {
        return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid id." } });
      }
      try {
        const data = await acceptInvite(req.user!.id, id);
        return reply.send({ success: true, data });
      } catch (e) {
        const m = mapError(e);
        return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
      }
    },
  );

  app.post(
    "/api/alliance/invites/:id/decline",
    { preHandler: [requireAuth], config: { rateLimit: { max: 20, timeWindow: "10 minutes" } } },
    async (req, reply) => {
      if (!isCsrfValid(req)) return deny(reply);
      const { id } = req.params as { id?: string };
      if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) {
        return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid id." } });
      }
      try {
        const data = await declineInvite(req.user!.id, id);
        return reply.send({ success: true, data });
      } catch (e) {
        const m = mapError(e);
        return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
      }
    },
  );

  app.post(
    "/api/alliance/leave",
    { preHandler: [requireAuth], config: { rateLimit: { max: 10, timeWindow: "10 minutes" } } },
    async (req, reply) => {
      if (!isCsrfValid(req)) return deny(reply);
      try {
        const data = await leaveAlliance(req.user!.id);
        return reply.send({ success: true, data });
      } catch (e) {
        const m = mapError(e);
        return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
      }
    },
  );

  app.post(
    "/api/alliance/disband",
    { preHandler: [requireAuth], config: { rateLimit: { max: 10, timeWindow: "10 minutes" } } },
    async (req, reply) => {
      if (!isCsrfValid(req)) return deny(reply);
      const body = req.body as { confirm?: unknown };
      try {
        const data = await disbandAlliance(req.user!.id, body?.confirm === true);
        return reply.send({ success: true, data });
      } catch (e) {
        const m = mapError(e);
        return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
      }
    },
  );
}
