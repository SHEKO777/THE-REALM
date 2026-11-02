import { PrismaClient } from "@prisma/client";
const dbName = (process.env.DATABASE_URL ?? "").match(/\/([^/?]+)(\?|$)/)?.[1] ?? null;
if (dbName !== "the_realm_test") throw new Error(`REFUSED: ${dbName}`);
const prisma = new PrismaClient();
const email = "phase291browser@example.com";
const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
if (user) { await prisma.user.delete({ where: { id: user.id } }); console.log("deleted", email); } else console.log("no user", email);
await prisma.$disconnect();
