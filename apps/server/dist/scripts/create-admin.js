import { prisma } from "../app.js";
import { hashPassword } from "../modules/auth/password.js";
const email = process.argv[2];
const password = process.argv[3];
if (!email || !password) {
    console.error("Usage: tsx src/scripts/create-admin.ts <email> <password>");
    process.exit(1);
}
const existing = await prisma.user.findUnique({ where: { email: email.toLowerCase().trim() } });
if (existing) {
    await prisma.user.update({
        where: { id: existing.id },
        data: { role: "ADMIN", passwordHash: await hashPassword(password) },
    });
    console.log(`Updated ${email} to ADMIN.`);
}
else {
    await prisma.user.create({
        data: { email: email.toLowerCase().trim(), passwordHash: await hashPassword(password), role: "ADMIN" },
    });
    console.log(`Created ADMIN ${email}.`);
}
process.exit(0);
//# sourceMappingURL=create-admin.js.map