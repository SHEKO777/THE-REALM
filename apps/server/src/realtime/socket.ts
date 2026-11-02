import type { FastifyInstance } from "fastify";
import { Server as SocketServer } from "socket.io";
import { prisma } from "../app.js";
import { sha256Hex } from "../modules/auth/tokens.js";
import { SESSION_COOKIE } from "../modules/auth/session.js";

export type RealtimePlayer = { userId: string; playerId: string; displayName: string };

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

let io: SocketServer | null = null;

export function getIO(): SocketServer | null {
  return io;
}

// Emits are best-effort: realtime must never break gameplay (tests run without sockets).
export function emitTo(room: string, event: string, payload: unknown): void {
  try {
    io?.to(room).emit(event, payload);
  } catch {
    // ignore: gameplay already committed
  }
}

export function initRealtime(app: FastifyInstance): SocketServer {
  const server = new SocketServer(app.server, {
    path: "/socket.io",
    cors: { origin: true, credentials: true },
  });

  server.use(async (socket, next) => {
    try {
      const cookies = parseCookies(socket.handshake.headers.cookie);
      const raw = cookies[SESSION_COOKIE];
      if (!raw) return next(new Error("unauthorized"));
      const session = await prisma.session.findUnique({
        where: { tokenHash: sha256Hex(raw) },
        include: { user: { include: { player: true } } },
      });
      if (!session || session.expiresAt.getTime() < Date.now() || !session.user.player) {
        return next(new Error("unauthorized"));
      }
      socket.data.user = {
        userId: session.user.id,
        playerId: session.user.player.id,
        displayName: session.user.player.displayName,
      } as RealtimePlayer;
      next();
    } catch {
      next(new Error("unauthorized"));
    }
  });

  server.on("connection", async (socket) => {
    const me = socket.data.user as RealtimePlayer;
    await socket.join(`player:${me.playerId}`);
    await socket.join("global");
    const member = await prisma.allianceMember.findUnique({ where: { playerId: me.playerId } });
    if (member) await socket.join(`alliance:${member.allianceId}`);
  });

  io = server;
  return server;
}
