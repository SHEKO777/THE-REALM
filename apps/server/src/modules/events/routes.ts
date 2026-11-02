import type { FastifyInstance, FastifyReply } from "fastify";
import { BossHitSchema, ChatPostSchema } from "@the-realm/shared";
import { isCsrfValid } from "../auth/csrf.js";
import { requireAuth } from "../auth/guard.js";
import { getBoss, getEvents, hitBoss, listLairBosses } from "../events/service.js";
import { listMessages, postMessage } from "../chat/service.js";

function deny(reply: FastifyReply) {
  return reply.code(403).send({ success: false, error: { code: "CSRF_INVALID", message: "Invalid CSRF token." } });
}

export async function registerEventRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/events", { preHandler: [requireAuth] }, async (_req, reply) => {
    try {
      const data = await getEvents();
      return reply.send({ success: true, data });
    } catch {
      return reply.code(500).send({ success: false, error: { code: "INTERNAL", message: "Request failed." } });
    }
  });

  // Phase 21: lair markers for the map. Only lairs this ruler has scouted are
  // listed; unexplored lairs never leak through this feed.
  app.get("/api/world/bosses", { preHandler: [requireAuth] }, async (req, reply) => {
    try {
      const data = await listLairBosses(req.user!.id);
      return reply.send({ success: true, data });
    } catch (e) {
      const code = (e as { code?: string }).code ?? "INTERNAL";
      const message = e instanceof Error ? e.message : "Request failed.";
      return reply.code(code === "NO_PLAYER" ? 404 : code === "NOT_AVAILABLE_IN_WORLD" ? 409 : 500).send({ success: false, error: { code, message } });
    }
  });

  app.get("/api/boss/:id", { preHandler: [requireAuth] }, async (req, reply) => {
    const { id } = req.params as { id?: string };
    if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) {
      return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid id." } });
    }
    try {
      const data = await getBoss(id, req.user!.id);
      return reply.send({ success: true, data });
    } catch (e) {
      const code = (e as { code?: string }).code ?? "INTERNAL";
      const message = e instanceof Error ? e.message : "Request failed.";
      return reply.code(code === "NOT_FOUND" || code === "NO_PLAYER" ? 404 : 500).send({ success: false, error: { code, message } });
    }
  });

  app.post(
    "/api/boss/:id/hit",
    { preHandler: [requireAuth], config: { rateLimit: { max: 30, timeWindow: "10 minutes" } } },
    async (req, reply) => {
      if (!isCsrfValid(req)) return deny(reply);
      const { id } = req.params as { id?: string };
      if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) {
        return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid id." } });
      }
      const parsed = BossHitSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid input." } });
      }
      try {
        const data = await hitBoss(req.user!.id, id);
        return reply.send({ success: true, data });
      } catch (e) {
        const code = (e as { code?: string }).code ?? "INTERNAL";
        const message = e instanceof Error ? e.message : "Request failed.";
        const status = code === "COOLDOWN" ? 429 : code === "BOSS_GONE" || code === "NO_ARMY" ? 409 : code === "NO_PLAYER" ? 404 : 500;
        return reply.code(status).send({ success: false, error: { code, message } });
      }
    },
  );
}

export async function registerChatRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/chat", { preHandler: [requireAuth] }, async (req, reply) => {
    const q = req.query as { channel?: string; limit?: string; before?: string };
    try {
      const data = await listMessages(
        req.user!.id,
        q.channel ?? "global",
        q.limit === undefined ? 50 : Number(q.limit),
        q.before,
      );
      return reply.send({ success: true, data });
    } catch (e) {
      const code = (e as { code?: string }).code ?? "INTERNAL";
      const message = e instanceof Error ? e.message : "Request failed.";
      return reply.code(code === "NO_PLAYER" || code === "NOT_MEMBER" ? 404 : 400).send({ success: false, error: { code, message } });
    }
  });

  app.post(
    "/api/chat",
    { preHandler: [requireAuth], config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      if (!isCsrfValid(req)) return deny(reply);
      const parsed = ChatPostSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid input." } });
      }
      try {
        const data = await postMessage(req.user!.id, parsed.data.channel, parsed.data.body);
        return reply.code(201).send({ success: true, data });
      } catch (e) {
        const code = (e as { code?: string }).code ?? "INTERNAL";
        const message = e instanceof Error ? e.message : "Request failed.";
        return reply.code(code === "NO_PLAYER" || code === "NOT_MEMBER" ? 404 : 400).send({ success: false, error: { code, message } });
      }
    },
  );
}
