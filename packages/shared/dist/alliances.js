import { z } from "zod";
export const CreateAllianceSchema = z.object({
    name: z.string().trim().min(3).max(24),
    tag: z.string().trim().min(2).max(5),
});
export const AllianceActionSchema = z.object({
    displayName: z.string().trim().min(3).max(16),
});
export const AllianceCodes = {
    ALREADY_MEMBER: "ALREADY_MEMBER",
    NOT_MEMBER: "NOT_MEMBER",
    FORBIDDEN_ROLE: "FORBIDDEN_ROLE",
    ALREADY_INVITED: "ALREADY_INVITED",
    INVITE_INVALID: "INVITE_INVALID",
    SELF_INVITE: "SELF_INVITE",
    TRANSFER_REQUIRED: "TRANSFER_REQUIRED",
    NOT_EMPTY: "NOT_EMPTY",
    CONFIRM_REQUIRED: "CONFIRM_REQUIRED",
};
//# sourceMappingURL=alliances.js.map