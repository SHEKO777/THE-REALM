import { prisma } from "../../app.js";
import { emitTo } from "../../realtime/socket.js";
function coded(message, code) {
    const err = new Error(message);
    err.code = code;
    return err;
}
const MAX_BODY = 500;
async function playerOf(userId) {
    const player = await prisma.player.findUnique({ where: { userId } });
    if (!player)
        throw coded("No character yet.", "NO_PLAYER");
    return player;
}
// Channels: "global", or "alliance". Alliance channel resolves the sender's
// own alliance server-side (never trusted from the client beyond the keyword).
export async function postMessage(userId, channel, body) {
    const clean = body.trim().slice(0, MAX_BODY);
    if (clean.length === 0)
        throw coded("Message cannot be empty.", "VALIDATION");
    if (channel !== "global" && channel !== "alliance")
        throw coded("Unknown channel.", "VALIDATION");
    const player = await playerOf(userId);
    let allianceId = null;
    let room = "global";
    if (channel === "alliance") {
        const member = await prisma.allianceMember.findUnique({ where: { playerId: player.id } });
        if (!member)
            throw coded("Not in an alliance.", "NOT_MEMBER");
        allianceId = member.allianceId;
        room = `alliance:${allianceId}`;
    }
    const msg = await prisma.chatMessage.create({
        data: { channel, allianceId, playerId: player.id, body: clean },
        include: { player: { select: { displayName: true } } },
    });
    emitTo(room, "chat:new", {
        id: msg.id,
        channel,
        body: msg.body,
        displayName: msg.player.displayName,
        createdAt: msg.createdAt.toISOString(),
    });
    return {
        id: msg.id,
        channel,
        body: msg.body,
        displayName: msg.player.displayName,
        createdAt: msg.createdAt.toISOString(),
    };
}
export async function listMessages(userId, channel, limit = 50, before) {
    if (channel !== "global" && channel !== "alliance")
        throw coded("Unknown channel.", "VALIDATION");
    if (!Number.isInteger(limit) || limit < 1 || limit > 50)
        throw coded("Invalid limit.", "VALIDATION");
    const player = await playerOf(userId);
    let allianceId = null;
    if (channel === "alliance") {
        const member = await prisma.allianceMember.findUnique({ where: { playerId: player.id } });
        if (!member)
            throw coded("Not in an alliance.", "NOT_MEMBER");
        allianceId = member.allianceId;
    }
    const rows = await prisma.chatMessage.findMany({
        where: {
            channel,
            ...(channel === "alliance" ? { allianceId } : {}),
            ...(before ? { createdAt: { lt: new Date(before) } } : {}),
        },
        orderBy: { createdAt: "desc" },
        take: limit,
        include: { player: { select: { displayName: true } } },
    });
    return rows.reverse().map((m) => ({
        id: m.id,
        channel: m.channel,
        body: m.body,
        displayName: m.player.displayName,
        createdAt: m.createdAt.toISOString(),
    }));
}
//# sourceMappingURL=service.js.map