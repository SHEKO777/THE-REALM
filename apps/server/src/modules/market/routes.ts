import type { FastifyInstance, FastifyReply } from "fastify";
import { ListItemSchema } from "@the-realm/shared";
import { isCsrfValid } from "../auth/csrf.js";
import { requireAuth } from "../auth/guard.js";
import { buyListing, cancelListing, createListing, listMarket } from "./service.js";

function deny(reply: FastifyReply) {
  return reply.code(403).send({ success: false, error: { code: "CSRF_INVALID", message: "Invalid CSRF token." } });
}

function mapError(e: unknown): { status: number; code: string; message: string } {
  const code = (e as { code?: string }).code ?? "INTERNAL";
  const message = e instanceof Error ? e.message : "Request failed.";
  const status =
    code === "ITEM_LOCKED" || code === "SELF_TRADE" || code === "LISTING_GONE" || code === "ESCROW"
      ? 409
      : code === "NO_PLAYER" || code === "NOT_FOUND"
        ? 404
        : code === "INTERNAL"
          ? 500
          : 400;
  return { status, code, message };
}

export async function registerMarketRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/market", { preHandler: [requireAuth] }, async (_req, reply) => {
    try {
      const data = await listMarket();
      return reply.send({ success: true, data });
    } catch (e) {
      const m = mapError(e);
      return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
    }
  });

  app.post(
    "/api/market",
    { preHandler: [requireAuth], config: { rateLimit: { max: 30, timeWindow: "10 minutes" } } },
    async (req, reply) => {
      if (!isCsrfValid(req)) return deny(reply);
      const parsed = ListItemSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid input." } });
      }
      try {
        const data = await createListing(req.user!.id, parsed.data.inventoryItemId, parsed.data.priceGold);
        return reply.code(201).send({ success: true, data });
      } catch (e) {
        const m = mapError(e);
        return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
      }
    },
  );

  app.post(
    "/api/market/:id/buy",
    { preHandler: [requireAuth], config: { rateLimit: { max: 30, timeWindow: "10 minutes" } } },
    async (req, reply) => {
      if (!isCsrfValid(req)) return deny(reply);
      const { id } = req.params as { id?: string };
      if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) {
        return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid id." } });
      }
      try {
        const data = await buyListing(req.user!.id, id);
        return reply.send({ success: true, data });
      } catch (e) {
        const m = mapError(e);
        return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
      }
    },
  );

  app.post(
    "/api/market/:id/cancel",
    { preHandler: [requireAuth], config: { rateLimit: { max: 30, timeWindow: "10 minutes" } } },
    async (req, reply) => {
      if (!isCsrfValid(req)) return deny(reply);
      const { id } = req.params as { id?: string };
      if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) {
        return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid id." } });
      }
      try {
        const data = await cancelListing(req.user!.id, id);
        return reply.send({ success: true, data });
      } catch (e) {
        const m = mapError(e);
        return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
      }
    },
  );
}
