import { hash, verify } from "@node-rs/argon2";
export async function hashPassword(password) {
    return hash(password);
}
export async function verifyPassword(passwordHash, password) {
    try {
        return await verify(passwordHash, password);
    }
    catch {
        return false;
    }
}
//# sourceMappingURL=password.js.map