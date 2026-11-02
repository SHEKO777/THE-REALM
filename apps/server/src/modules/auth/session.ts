import type { FastifyReply } from "fastify";
import { cookieSecure, env } from "../../config/env.js";

export const SESSION_COOKIE = "session";

export function sessionMaxAgeSeconds(): number {
  return env.SESSION_TTL_DAYS * 24 * 60 * 60;
}

export function setSessionCookie(reply: FastifyReply, rawToken: string): void {
  reply.setCookie(SESSION_COOKIE, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSecure,
    path: "/",
    maxAge: sessionMaxAgeSeconds(),
  });
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSecure,
    path: "/",
  });
}

export function sessionExpiryDate(): Date {
  return new Date(Date.now() + sessionMaxAgeSeconds() * 1000);
}
