import { createHash, randomBytes } from "node:crypto";
export function randomToken(bytes = 32) {
    return randomBytes(bytes).toString("hex");
}
export function sha256Hex(raw) {
    return createHash("sha256").update(raw, "utf8").digest("hex");
}
//# sourceMappingURL=tokens.js.map