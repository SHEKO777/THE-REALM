export declare const RESERVED_NAMES: readonly ["admin", "administrator", "system", "moderator", "support", "official", "realm", "gm"];
export declare function normalizeName(displayName: string): string;
export declare function validateDisplayName(displayName: string): {
    ok: boolean;
    reason?: string;
};
//# sourceMappingURL=names.d.ts.map