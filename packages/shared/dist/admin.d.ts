import { z } from "zod";
export declare const AdminGrantSchema: z.ZodObject<{
    displayName: z.ZodString;
    resource: z.ZodEnum<["gold", "wood", "stone", "food", "gems"]>;
    amount: z.ZodNumber;
}, "strip", z.ZodTypeAny, {
    displayName: string;
    resource: "gold" | "wood" | "stone" | "food" | "gems";
    amount: number;
}, {
    displayName: string;
    resource: "gold" | "wood" | "stone" | "food" | "gems";
    amount: number;
}>;
export declare const AdminRoleSchema: z.ZodObject<{
    displayName: z.ZodString;
    role: z.ZodEnum<["USER", "ADMIN"]>;
}, "strip", z.ZodTypeAny, {
    displayName: string;
    role: "USER" | "ADMIN";
}, {
    displayName: string;
    role: "USER" | "ADMIN";
}>;
export declare const AdminEventSchema: z.ZodObject<{
    name: z.ZodString;
    durationHours: z.ZodNumber;
}, "strip", z.ZodTypeAny, {
    name: string;
    durationHours: number;
}, {
    name: string;
    durationHours: number;
}>;
export declare const AdminCodes: {
    readonly SELF_ROLE: "SELF_ROLE";
};
//# sourceMappingURL=admin.d.ts.map