import { z } from "zod";
export declare const CreateAllianceSchema: z.ZodObject<{
    name: z.ZodString;
    tag: z.ZodString;
}, "strip", z.ZodTypeAny, {
    name: string;
    tag: string;
}, {
    name: string;
    tag: string;
}>;
export declare const AllianceActionSchema: z.ZodObject<{
    displayName: z.ZodString;
}, "strip", z.ZodTypeAny, {
    displayName: string;
}, {
    displayName: string;
}>;
export declare const AllianceCodes: {
    readonly ALREADY_MEMBER: "ALREADY_MEMBER";
    readonly NOT_MEMBER: "NOT_MEMBER";
    readonly FORBIDDEN_ROLE: "FORBIDDEN_ROLE";
    readonly ALREADY_INVITED: "ALREADY_INVITED";
    readonly INVITE_INVALID: "INVITE_INVALID";
    readonly SELF_INVITE: "SELF_INVITE";
    readonly TRANSFER_REQUIRED: "TRANSFER_REQUIRED";
    readonly NOT_EMPTY: "NOT_EMPTY";
    readonly CONFIRM_REQUIRED: "CONFIRM_REQUIRED";
};
//# sourceMappingURL=alliances.d.ts.map