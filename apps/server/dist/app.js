import Fastify from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import { PrismaClient } from "@prisma/client";
import { registerAuthRoutes } from "./modules/auth/routes.js";
import { registerEconomyRoutes } from "./modules/economy/routes.js";
import { registerPlayerRoutes } from "./modules/players/routes.js";
import { registerAdminRoutes } from "./modules/admin/routes.js";
import { registerChatRoutes, registerEventRoutes } from "./modules/events/routes.js";
import { registerAllianceRoutes } from "./modules/alliances/routes.js";
import { registerItemRoutes } from "./modules/items/routes.js";
import { registerMarketRoutes } from "./modules/market/routes.js";
import { registerTradeRoutes } from "./modules/trade/routes.js";
import { registerRankingRoutes } from "./modules/rankings/routes.js";
import { registerQuestRoutes } from "./modules/quests/routes.js";
import { registerArmyRoutes } from "./modules/army/routes.js";
import { registerCombatRoutes } from "./modules/combat/routes.js";
import { registerBuildingRoutes } from "./modules/buildings/routes.js";
import { registerConquestRoutes } from "./modules/conquest/routes.js";
import { registerHeroRoutes } from "./modules/heroes/routes.js";
import { registerScoutRoutes } from "./modules/scout/routes.js";
import { registerCaravanRoutes } from "./modules/caravan/routes.js";
import { registerCraftingRoutes } from "./modules/crafting/routes.js";
import { registerWorldRoutes } from "./modules/world/routes.js";
const prisma = new PrismaClient();
export async function buildApp() {
    const app = Fastify({ logger: true, trustProxy: true });
    await app.register(helmet);
    await app.register(cors, { origin: true, credentials: true });
    await app.register(cookie);
    const isTest = process.env.NODE_ENV === "test";
    await app.register(rateLimit, { max: isTest ? 10000 : 300, timeWindow: "1 minute" });
    // Phase 0 health check: confirms HTTP + DB connectivity.
    app.get("/api/health", async () => {
        let db = "up";
        try {
            await prisma.$queryRaw `SELECT 1`;
        }
        catch {
            db = "down";
        }
        return {
            success: true,
            data: { status: "ok", db, time: new Date().toISOString() },
        };
    });
    await registerAuthRoutes(app);
    await registerPlayerRoutes(app);
    await registerAdminRoutes(app);
    await registerEventRoutes(app);
    await registerChatRoutes(app);
    await registerAllianceRoutes(app);
    await registerItemRoutes(app);
    await registerMarketRoutes(app);
    await registerTradeRoutes(app);
    await registerRankingRoutes(app);
    await registerQuestRoutes(app);
    await registerArmyRoutes(app);
    await registerCombatRoutes(app);
    await registerBuildingRoutes(app);
    await registerConquestRoutes(app);
    await registerHeroRoutes(app);
    await registerScoutRoutes(app);
    await registerCaravanRoutes(app);
    await registerCraftingRoutes(app);
    await registerWorldRoutes(app);
    await registerEconomyRoutes(app);
    return app;
}
export { prisma };
//# sourceMappingURL=app.js.map