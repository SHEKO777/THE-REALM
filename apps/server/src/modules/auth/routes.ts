import type { FastifyInstance } from "fastify";
import {
  ForgotPasswordSchema,
  LoginSchema,
  RegisterSchema,
  ResetPasswordSchema,
} from "@the-realm/shared";
import { isCsrfValid, newCsrfToken, setCsrfCookie } from "./csrf.js";
import { requireAuth, requireRole } from "./guard.js";
import { forgotPassword, login, logoutByToken, register, resetPassword } from "./service.js";
import { SESSION_COOKIE, clearSessionCookie, setSessionCookie } from "./session.js";

function fail(code: string, message: string, status: number) {
  return { status, body: { success: false as const, error: { code, message } } };
}

function mapServiceError(e: unknown): { status: number; body: { success: false; error: { code: string; message: string } } } {
  const code = (e as { code?: string } | null)?.code;
  const message = e instanceof Error ? e.message : "Request failed.";
  switch (code) {
    case "EMAIL_TAKEN":
      return fail(code, message, 409);
    case "INVALID_CREDENTIALS":
      return fail(code, message, 401);
    case "TOKEN_USED":
      return fail(code, message, 410);
    case "TOKEN_EXPIRED":
      return fail(code, message, 410);
    case "TOKEN_INVALID":
      return fail(code, message, 400);
    default:
      return fail("INTERNAL", "Internal error.", 500);
  }
}

// In-memory per-email login throttle (plugin covers per-IP).
// Production can move this to Redis without changing the route contract.
const emailAttempts = new Map<string, number[]>();
const EMAIL_WINDOW_MS = 10 * 60 * 1000;
const EMAIL_MAX = 10;

function emailThrottled(email: string): boolean {
  const now = Date.now();
  const list = (emailAttempts.get(email) ?? []).filter((t) => now - t < EMAIL_WINDOW_MS);
  if (list.length >= EMAIL_MAX) {
    emailAttempts.set(email, list);
    return true;
  }
  list.push(now);
  emailAttempts.set(email, list);
  return false;
}

export function resetLoginThrottleForTests(): void {
  emailAttempts.clear();
}

async function checkCsrf(
  req: Parameters<typeof isCsrfValid>[0],
): Promise<{ ok: boolean; status: number; body: { success: false; error: { code: string; message: string } } } | null> {
  if (isCsrfValid(req)) return null;
  return { ok: false, ...fail("CSRF_INVALID", "Invalid CSRF token.", 403) };
}

export async function registerAuthRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/auth/csrf", async (_req, reply) => {
    const token = newCsrfToken();
    setCsrfCookie(reply, token);
    return reply.send({ success: true, data: { csrfToken: token } });
  });

  app.post(
    "/api/auth/register",
    { config: { rateLimit: { max: 10, timeWindow: "10 minutes" } } },
    async (req, reply) => {
      const denied = await checkCsrf(req);
      if (denied) return reply.code(denied.status).send(denied.body);
      const parsed = RegisterSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({
          success: false,
          error: { code: "VALIDATION", message: parsed.error.issues[0]?.message ?? "Invalid input." },
        });
      }
      try {
        const { user, sessionToken } = await register(parsed.data.email, parsed.data.password, {
          ip: req.ip,
          userAgent: req.headers["user-agent"],
        });
        setSessionCookie(reply, sessionToken);
        return reply.code(201).send({ success: true, data: { user } });
      } catch (e) {
        const m = mapServiceError(e);
        return reply.code(m.status).send(m.body);
      }
    },
  );

  app.post(
    "/api/auth/login",
    { config: { rateLimit: { max: 30, timeWindow: "10 minutes" } } },
    async (req, reply) => {
      const denied = await checkCsrf(req);
      if (denied) return reply.code(denied.status).send(denied.body);
      const parsed = LoginSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({
          success: false,
          error: { code: "VALIDATION", message: parsed.error.issues[0]?.message ?? "Invalid input." },
        });
      }
      if (emailThrottled(parsed.data.email)) {
        return reply.code(429).send({
          success: false,
          error: { code: "RATE_LIMITED", message: "Too many attempts. Try again later." },
        });
      }
      try {
        const { user, sessionToken } = await login(parsed.data.email, parsed.data.password, {
          ip: req.ip,
          userAgent: req.headers["user-agent"],
        });
        setSessionCookie(reply, sessionToken);
        return reply.send({ success: true, data: { user } });
      } catch (e) {
        const m = mapServiceError(e);
        return reply.code(m.status).send(m.body);
      }
    },
  );

  app.post("/api/auth/logout", async (req, reply) => {
    const denied = await checkCsrf(req);
    if (denied) return reply.code(denied.status).send(denied.body);
    const raw = req.cookies?.[SESSION_COOKIE] as string | undefined;
    if (raw) await logoutByToken(raw);
    clearSessionCookie(reply);
    return reply.send({ success: true, data: { ok: true } });
  });

  app.get("/api/auth/me", { preHandler: [requireAuth] }, async (req, reply) => {
    return reply.send({ success: true, data: { user: req.user } });
  });

  app.post(
    "/api/auth/forgot-password",
    { config: { rateLimit: { max: 5, timeWindow: "10 minutes" } } },
    async (req, reply) => {
      const denied = await checkCsrf(req);
      if (denied) return reply.code(denied.status).send(denied.body);
      const parsed = ForgotPasswordSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({
          success: false,
          error: { code: "VALIDATION", message: "Invalid input." },
        });
      }
      // Always 200: never reveal whether the email exists.
      await forgotPassword(parsed.data.email);
      return reply.send({ success: true, data: { ok: true } });
    },
  );

  app.post(
    "/api/auth/reset-password",
    { config: { rateLimit: { max: 10, timeWindow: "10 minutes" } } },
    async (req, reply) => {
      const denied = await checkCsrf(req);
      if (denied) return reply.code(denied.status).send(denied.body);
      const parsed = ResetPasswordSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({
          success: false,
          error: { code: "VALIDATION", message: parsed.error.issues[0]?.message ?? "Invalid input." },
        });
      }
      try {
        await resetPassword(parsed.data.token, parsed.data.newPassword);
        return reply.send({ success: true, data: { ok: true } });
      } catch (e) {
        const m = mapServiceError(e);
        return reply.code(m.status).send(m.body);
      }
    },
  );

  // Minimal admin probe so requireRole(ADMIN) is covered by tests from Phase 1.
  // Full dashboard lands in Phase 14; authorization stays server-side.
  app.get(
    "/api/admin/ping",
    { preHandler: [requireAuth, requireRole("ADMIN")] },
    async (_req, reply) => {
      return reply.send({ success: true, data: { ok: true } });
    },
  );
}
