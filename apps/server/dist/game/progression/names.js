// Centralized, configurable reserved-name list (amendment 4).
// Compared case-insensitively. Routes/schemas must import from here.
export const RESERVED_NAMES = [
    "admin",
    "administrator",
    "system",
    "moderator",
    "support",
    "official",
    "realm",
    "gm",
];
const RESERVED = new Set(RESERVED_NAMES.map((n) => n.toLowerCase()));
export function normalizeName(displayName) {
    return displayName.trim();
}
export function validateDisplayName(displayName) {
    const name = normalizeName(displayName);
    if (!/^[A-Za-z_][A-Za-z0-9_]{2,15}$/.test(name)) {
        return {
            ok: false,
            reason: "Name must be 3-16 chars, letters/numbers/underscore, and cannot start with a number.",
        };
    }
    if (RESERVED.has(name.toLowerCase())) {
        return { ok: false, reason: "That name is reserved." };
    }
    return { ok: true };
}
//# sourceMappingURL=names.js.map