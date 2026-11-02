import { Prisma } from "@prisma/client";
import { prisma } from "../../app.js";
import { env } from "../../config/env.js";
import { hashPassword, verifyPassword } from "./password.js";
import { randomToken, sha256Hex } from "./tokens.js";
import { sessionExpiryDate } from "./session.js";

export type PublicUser = { id: string; email: string; role: "USER" | "ADMIN" };

function toPublic(u: { id: string; email: string; role: "USER" | "ADMIN" }): PublicUser {
  return { id: u.id, email: u.email, role: u.role };
}

export async function register(
  email: string,
  password: string,
  req: { ip?: string; userAgent?: string },
): Promise<{ user: PublicUser; sessionToken: string }> {
  const passwordHash = await hashPassword(password);
  const rawToken = randomToken();
  const tokenHash = sha256Hex(rawToken);
  try {
    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: { email, passwordHash, role: "USER" },
      });
      await tx.session.create({
        data: {
          userId: created.id,
          tokenHash,
          expiresAt: sessionExpiryDate(),
          ip: req.ip,
          userAgent: req.userAgent,
        },
      });
      return created;
    });
    return { user: toPublic(user), sessionToken: rawToken };
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const err = new Error("Email already registered.") as Error & { code: string };
      err.code = "EMAIL_TAKEN";
      throw err;
    }
    throw e;
  }
}

export async function login(
  email: string,
  password: string,
  req: { ip?: string; userAgent?: string },
): Promise<{ user: PublicUser; sessionToken: string }> {
  const user = await prisma.user.findUnique({ where: { email } });
  const bad = () => {
    const err = new Error("Invalid email or password.") as Error & { code: string };
    err.code = "INVALID_CREDENTIALS";
    throw err;
  };
  if (!user) bad();
  const ok = await verifyPassword(user!.passwordHash, password);
  if (!ok) bad();
  const rawToken = randomToken();
  await prisma.session.create({
    data: {
      userId: user!.id,
      tokenHash: sha256Hex(rawToken),
      expiresAt: sessionExpiryDate(),
      ip: req.ip,
      userAgent: req.userAgent,
    },
  });
  return { user: toPublic(user!), sessionToken: rawToken };
}

export async function logoutByToken(rawToken: string): Promise<void> {
  await prisma.session.deleteMany({ where: { tokenHash: sha256Hex(rawToken) } });
}

export async function forgotPassword(email: string): Promise<{ rawToken: string | null }> {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) return { rawToken: null };
  const rawToken = randomToken();
  await prisma.passwordResetToken.create({
    data: {
      userId: user.id,
      tokenHash: sha256Hex(rawToken),
      expiresAt: new Date(Date.now() + env.RESET_TTL_HOURS * 60 * 60 * 1000),
    },
  });
  if (env.NODE_ENV !== "production") {
    // Dev/test: configurable email stand-in. Production wires a provider in P14.
     
    console.log(`[auth] password reset link: http://localhost:5173/reset?token=${rawToken}`);
  }
  return { rawToken };
}

export async function resetPassword(rawToken: string, newPassword: string): Promise<void> {
  const tokenHash = sha256Hex(rawToken);
  const record = await prisma.passwordResetToken.findUnique({ where: { tokenHash } });
  if (!record) {
    const err = new Error("Invalid reset token.") as Error & { code: string };
    err.code = "TOKEN_INVALID";
    throw err;
  }
  if (record.usedAt) {
    const err = new Error("Reset token already used.") as Error & { code: string };
    err.code = "TOKEN_USED";
    throw err;
  }
  if (record.expiresAt.getTime() < Date.now()) {
    const err = new Error("Reset token expired.") as Error & { code: string };
    err.code = "TOKEN_EXPIRED";
    throw err;
  }
  const passwordHash = await hashPassword(newPassword);
  await prisma.$transaction([
    prisma.passwordResetToken.update({
      where: { id: record.id },
      data: { usedAt: new Date() },
    }),
    prisma.user.update({ where: { id: record.userId }, data: { passwordHash } }),
    prisma.session.deleteMany({ where: { userId: record.userId } }),
  ]);
}
