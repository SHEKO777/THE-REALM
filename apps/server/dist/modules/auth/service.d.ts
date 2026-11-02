export type PublicUser = {
    id: string;
    email: string;
    role: "USER" | "ADMIN";
};
export declare function register(email: string, password: string, req: {
    ip?: string;
    userAgent?: string;
}): Promise<{
    user: PublicUser;
    sessionToken: string;
}>;
export declare function login(email: string, password: string, req: {
    ip?: string;
    userAgent?: string;
}): Promise<{
    user: PublicUser;
    sessionToken: string;
}>;
export declare function logoutByToken(rawToken: string): Promise<void>;
export declare function forgotPassword(email: string): Promise<{
    rawToken: string | null;
}>;
export declare function resetPassword(rawToken: string, newPassword: string): Promise<void>;
//# sourceMappingURL=service.d.ts.map