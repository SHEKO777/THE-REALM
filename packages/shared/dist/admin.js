import { z } from "zod";
export const AdminGrantSchema = z.object({
    displayName: z.string().trim().min(3).max(16),
    resource: z.enum(["gold", "wood", "stone", "food", "gems"]),
    amount: z.number().int().min(1).max(100_000),
});
export const AdminRoleSchema = z.object({
    displayName: z.string().trim().min(3).max(16),
    role: z.enum(["USER", "ADMIN"]),
});
export const AdminEventSchema = z.object({
    name: z.string().trim().min(3).max(80),
    durationHours: z.number().int().min(1).max(720),
});
export const AdminCodes = {
    SELF_ROLE: "SELF_ROLE",
};
//# sourceMappingURL=admin.js.map