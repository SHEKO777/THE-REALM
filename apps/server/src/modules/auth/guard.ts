import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { prisma } from "../../app.js";
import { sha256Hex } from "./tokens.js";
import { SESSION_COOKIE } from "./session.js";

export type AuthUser = { id: string; email: string; role: "USER" | "ADMIN" };

declare module "fastify" {
  interface FastifyRequest {
    user?: AuthUser;
  }
}

export async function requireAuth(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const raw = req.cookies?.[SESSION_COOKIE] as string | undefined;
  if (!raw) {
    await reply
      .code(401)
      .send({ success: false, error: { code: "UNAUTHORIZED", message: "Not authenticated." } });
    return;
  }
  const session = await prisma.session.findUnique({
    where: { tokenHash: sha256Hex(raw) },
    include: { user: true },
  });
  if (!session || session.expiresAt.getTime() < Date.now()) {
    if (session) await prisma.session.delete({ where: { id: session.id } });
    await reply
      .code(401)
      .send({ success: false, error: { code: "UNAUTHORIZED", message: "Session expired." } });
    return;
  }
  req.user = { id: session.user.id, email: session.user.email, role: session.user.role };
}

export function requireRole(role: "ADMIN") {
  return async function (req: FastifyRequest, reply: FastifyReply): Promise<void> {
    if (!req.user) {
      await reply
        .code(401)
        .send({ success: false, error: { code: "UNAUTHORIZED", message: "Not authenticated." } });
      return;
    }
    if (req.user.role !== role) {
      await reply
        .code(403)
        .send({ success: false, error: { code: "FORBIDDEN", message: "Admin access required." } });
    }
  };
}

export async function registerAuthDecorators(app: FastifyInstance): Promise<void> {
  app.decorateRequest("user", undefined);
  void app;
}
