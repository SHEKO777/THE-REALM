import { z } from "zod";
export declare const BossHitSchema: z.ZodObject<{}, "strip", z.ZodTypeAny, {}, {}>;
export declare const ChatPostSchema: z.ZodObject<{
    channel: z.ZodEnum<["global", "alliance"]>;
    body: z.ZodString;
}, "strip", z.ZodTypeAny, {
    channel: "global" | "alliance";
    body: string;
}, {
    channel: "global" | "alliance";
    body: string;
}>;
export declare const EventCodes: {
    readonly BOSS_GONE: "BOSS_GONE";
    readonly NO_ARMY: "NO_ARMY";
    readonly COOLDOWN: "COOLDOWN";
};
//# sourceMappingURL=events.d.ts.map