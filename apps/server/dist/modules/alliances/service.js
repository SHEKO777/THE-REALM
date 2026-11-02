import { Prisma } from "@prisma/client";
import { prisma } from "../../app.js";
function coded(message, code) {
    const err = new Error(message);
    err.code = code;
    return err;
}
const NAME_RE = /^[A-Za-z0-9_ ]{3,24}$/;
const TAG_RE = /^[A-Za-z0-9]{2,5}$/;
async function playerOf(userId) {
    const player = await prisma.player.findUnique({ where: { userId } });
    if (!player)
        throw coded("No character yet.", "NO_PLAYER");
    return player;
}
function isOfficer(role) {
    return role === "LEADER" || role === "OFFICER";
}
export async function getAlliance(userId) {
    const player = await playerOf(userId);
    const member = await prisma.allianceMember.findUnique({
        where: { playerId: player.id },
        include: { alliance: { include: { members: { include: { player: { select: { displayName: true } } } } } } },
    });
    const invites = await prisma.allianceInvite.findMany({
        where: { playerId: player.id, status: "PENDING" },
        include: { alliance: { select: { name: true, tag: true } } },
    });
    if (!member) {
        return { alliance: null, invites: invites.map((i) => ({ id: i.id, name: i.alliance.name, tag: i.alliance.tag })) };
    }
    return {
        alliance: {
            id: member.alliance.id,
            name: member.alliance.name,
            tag: member.alliance.tag,
            role: member.role,
            members: member.alliance.members.map((m) => ({ displayName: m.player.displayName, role: m.role })),
        },
        invites: invites.map((i) => ({ id: i.id, name: i.alliance.name, tag: i.alliance.tag })),
    };
}
export async function createAlliance(userId, name, tag) {
    const cleanName = name.trim();
    const cleanTag = tag.trim().toUpperCase();
    if (!NAME_RE.test(cleanName))
        throw coded("Alliance name must be 3-24 chars (letters/numbers/spaces).", "VALIDATION");
    if (!TAG_RE.test(cleanTag))
        throw coded("Tag must be 2-5 alphanumeric chars.", "VALIDATION");
    const player = await playerOf(userId);
    return prisma.$transaction(async (tx) => {
        const existing = await tx.allianceMember.findUnique({ where: { playerId: player.id } });
        if (existing)
            throw coded("Already in an alliance.", "ALREADY_MEMBER");
        try {
            const alliance = await tx.alliance.create({
                data: { name: cleanName, tag: cleanTag, leaderPlayerId: player.id },
            });
            await tx.allianceMember.create({ data: { allianceId: alliance.id, playerId: player.id, role: "LEADER" } });
            await tx.gameEventLog.create({
                data: { playerId: player.id, actorType: "USER", eventType: "alliance.created", payload: { allianceId: alliance.id, name: cleanName } },
            });
            return { id: alliance.id, name: alliance.name, tag: alliance.tag };
        }
        catch (e) {
            if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
                throw coded("Alliance name or tag taken.", "NAME_TAKEN");
            }
            throw e;
        }
    });
}
export async function invitePlayer(userId, displayName) {
    const player = await playerOf(userId);
    const target = await prisma.player.findUnique({ where: { displayNameLower: displayName.toLowerCase().trim() } });
    if (!target)
        throw coded("Player not found.", "NOT_FOUND");
    if (target.id === player.id)
        throw coded("Cannot invite yourself.", "SELF_INVITE");
    return prisma.$transaction(async (tx) => {
        const me = await tx.allianceMember.findUnique({ where: { playerId: player.id } });
        if (!me || !isOfficer(me.role))
            throw coded("Officers only.", "FORBIDDEN_ROLE");
        if (await tx.allianceMember.findUnique({ where: { playerId: target.id } })) {
            throw coded("Player already in an alliance.", "ALREADY_MEMBER");
        }
        try {
            const invite = await tx.allianceInvite.create({ data: { allianceId: me.allianceId, playerId: target.id, status: "PENDING" } });
            return { id: invite.id };
        }
        catch (e) {
            if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
                throw coded("Invite already pending.", "ALREADY_INVITED");
            }
            throw e;
        }
    });
}
export async function acceptInvite(userId, inviteId) {
    const player = await playerOf(userId);
    return prisma.$transaction(async (tx) => {
        // Claim the invite first: exactly one accept wins.
        const claimed = await tx.allianceInvite.updateMany({
            where: { id: inviteId, playerId: player.id, status: "PENDING" },
            data: { status: "ACCEPTED" },
        });
        if (claimed.count === 0)
            throw coded("Invite not available.", "INVITE_INVALID");
        if (await tx.allianceMember.findUnique({ where: { playerId: player.id } })) {
            throw coded("Already in an alliance.", "ALREADY_MEMBER");
        }
        const invite = await tx.allianceInvite.findUniqueOrThrow({ where: { id: inviteId } });
        await tx.allianceMember.create({ data: { allianceId: invite.allianceId, playerId: player.id, role: "MEMBER" } });
        return { allianceId: invite.allianceId };
    });
}
export async function declineInvite(userId, inviteId) {
    const player = await playerOf(userId);
    const updated = await prisma.allianceInvite.updateMany({
        where: { id: inviteId, playerId: player.id, status: "PENDING" },
        data: { status: "DECLINED" },
    });
    if (updated.count === 0)
        throw coded("Invite not available.", "INVITE_INVALID");
    return { id: inviteId, status: "DECLINED" };
}
export async function leaveAlliance(userId) {
    const player = await playerOf(userId);
    return prisma.$transaction(async (tx) => {
        const me = await tx.allianceMember.findUnique({ where: { playerId: player.id } });
        if (!me)
            throw coded("Not in an alliance.", "NOT_MEMBER");
        if (me.role === "LEADER") {
            // Leader must transfer first: never orphan an alliance implicitly.
            throw coded("Transfer leadership before leaving.", "TRANSFER_REQUIRED");
        }
        await tx.allianceMember.delete({ where: { id: me.id } });
        return { left: true };
    });
}
export async function kickMember(userId, displayName) {
    const player = await playerOf(userId);
    const target = await prisma.player.findUnique({ where: { displayNameLower: displayName.toLowerCase().trim() } });
    if (!target || target.id === player.id)
        throw coded("Invalid target.", "VALIDATION");
    return prisma.$transaction(async (tx) => {
        const me = await tx.allianceMember.findUnique({ where: { playerId: player.id } });
        const them = await tx.allianceMember.findUnique({ where: { playerId: target.id } });
        if (!me || !isOfficer(me.role) || !them || them.allianceId !== me.allianceId) {
            throw coded("Officers only.", "FORBIDDEN_ROLE");
        }
        if (them.role === "LEADER")
            throw coded("Cannot kick the leader.", "FORBIDDEN_ROLE");
        if (me.role !== "LEADER" && them.role === "OFFICER")
            throw coded("Only the leader can kick officers.", "FORBIDDEN_ROLE");
        await tx.allianceMember.delete({ where: { id: them.id } });
        return { kicked: true };
    });
}
export async function setRole(userId, displayName, role) {
    if (role !== "OFFICER" && role !== "MEMBER")
        throw coded("Invalid role.", "VALIDATION");
    const player = await playerOf(userId);
    const target = await prisma.player.findUnique({ where: { displayNameLower: displayName.toLowerCase().trim() } });
    if (!target)
        throw coded("Player not found.", "NOT_FOUND");
    return prisma.$transaction(async (tx) => {
        const me = await tx.allianceMember.findUnique({ where: { playerId: player.id } });
        const them = await tx.allianceMember.findUnique({ where: { playerId: target.id } });
        if (!me || me.role !== "LEADER" || !them || them.allianceId !== me.allianceId) {
            throw coded("Leader only.", "FORBIDDEN_ROLE");
        }
        await tx.allianceMember.update({ where: { id: them.id }, data: { role } });
        return { updated: true };
    });
}
export async function transferLeadership(userId, displayName) {
    const player = await playerOf(userId);
    const target = await prisma.player.findUnique({ where: { displayNameLower: displayName.toLowerCase().trim() } });
    if (!target || target.id === player.id)
        throw coded("Invalid target.", "VALIDATION");
    return prisma.$transaction(async (tx) => {
        const me = await tx.allianceMember.findUnique({ where: { playerId: player.id } });
        const them = await tx.allianceMember.findUnique({ where: { playerId: target.id } });
        if (!me || me.role !== "LEADER" || !them || them.allianceId !== me.allianceId) {
            throw coded("Leader only.", "FORBIDDEN_ROLE");
        }
        await tx.allianceMember.update({ where: { id: me.id }, data: { role: "OFFICER" } });
        await tx.allianceMember.update({ where: { id: them.id }, data: { role: "LEADER" } });
        await tx.alliance.update({ where: { id: me.allianceId }, data: { leaderPlayerId: target.id } });
        return { transferred: true };
    });
}
export async function disbandAlliance(userId, confirm) {
    if (confirm !== true)
        throw coded("Confirmation required.", "CONFIRM_REQUIRED");
    const player = await playerOf(userId);
    return prisma.$transaction(async (tx) => {
        const me = await tx.allianceMember.findUnique({ where: { playerId: player.id } });
        if (!me || me.role !== "LEADER")
            throw coded("Leader only.", "FORBIDDEN_ROLE");
        const memberCount = await tx.allianceMember.count({ where: { allianceId: me.allianceId } });
        if (memberCount > 1)
            throw coded("Kick or transfer all members first.", "NOT_EMPTY");
        await tx.allianceInvite.deleteMany({ where: { allianceId: me.allianceId } });
        await tx.allianceMember.delete({ where: { id: me.id } });
        await tx.alliance.delete({ where: { id: me.allianceId } });
        await tx.gameEventLog.create({
            data: { playerId: player.id, actorType: "USER", eventType: "alliance.disbanded", payload: { allianceId: me.allianceId } },
        });
        return { disbanded: true };
    });
}
//# sourceMappingURL=service.js.map