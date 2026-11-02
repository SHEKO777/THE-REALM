import { type FastifyInstance } from "fastify";
import { PrismaClient } from "@prisma/client";
declare const prisma: PrismaClient<import("@prisma/client").Prisma.PrismaClientOptions, never, import("@prisma/client/runtime/library").DefaultArgs>;
export declare function buildApp(): Promise<FastifyInstance>;
export { prisma };
//# sourceMappingURL=app.d.ts.map