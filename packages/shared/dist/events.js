import { z } from "zod";
export const BossHitSchema = z.object({});
export const ChatPostSchema = z.object({
    channel: z.enum(["global", "alliance"]),
    body: z.string().trim().min(1).max(500),
});
export const EventCodes = {
    BOSS_GONE: "BOSS_GONE",
    NO_ARMY: "NO_ARMY",
    COOLDOWN: "COOLDOWN",
};
//# sourceMappingURL=events.js.map