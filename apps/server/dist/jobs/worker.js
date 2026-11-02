import cron from "node-cron";
import { gameConfig } from "../game/config.js";
import { resolveDueAttacks } from "../modules/combat/service.js";
import { resolveDueScouts } from "../modules/scout/service.js";
import { resolveDueCaravans } from "../modules/caravan/service.js";
import { resolveDueCrafting } from "../modules/crafting/service.js";
import { settleTrades } from "../modules/trade/service.js";
import { disbandExpiredMercenaries } from "../modules/army/service.js";
import { ensureBoss, respawnSlainLairs } from "../modules/events/service.js";
import { advanceRegionScoutMissions } from "../modules/world/scouts.js";
// Workers run only in the serving process (never under Vitest:
// server.ts is not imported by tests). Overlaps are safe: resolution claims
// each attack/contract conditionally, so N workers still resolve exactly once.
export function startJobs(app) {
    const sweepSeconds = Math.max(1, Math.round(gameConfig.combat.resolveSweepMs / 1000));
    cron.schedule(`*/${sweepSeconds} * * * * *`, async () => {
        try {
            const { resolved } = await resolveDueAttacks();
            if (resolved > 0)
                app.log.info({ resolved }, "battles resolved");
        }
        catch (err) {
            app.log.error({ err }, "battle worker failed");
        }
        try {
            const { resolved } = await resolveDueScouts();
            if (resolved > 0)
                app.log.info({ resolved }, "scouts returned");
        }
        catch (err) {
            app.log.error({ err }, "scout worker failed");
        }
        try {
            const { arrived, completed } = await resolveDueCaravans();
            if (arrived + completed > 0)
                app.log.info({ arrived, completed }, "caravans moved");
        }
        catch (err) {
            app.log.error({ err }, "caravan worker failed");
        }
        try {
            const { started, failed } = await resolveDueCrafting();
            if (started + failed > 0)
                app.log.info({ started, failed }, "crafting jobs updated");
        }
        catch (err) {
            app.log.error({ err }, "crafting worker failed");
        }
        try {
            const traded = await settleTrades();
            if (traded.delivered + traded.settled + traded.expired + traded.failed > 0) {
                app.log.info(traded, "trades settled");
            }
        }
        catch (err) {
            app.log.error({ err }, "trade worker failed");
        }
        try {
            const { disbanded } = await disbandExpiredMercenaries();
            if (disbanded > 0)
                app.log.info({ disbanded }, "mercenary contracts expired");
        }
        catch (err) {
            app.log.error({ err }, "mercenary worker failed");
        }
    });
    // Phase 25: frontier scouts move on a 1-second server sweep. The same
    // advancement also runs lazily on authenticated scout/map reads, so a
    // process restart never freezes a mission; claiming is conditional and
    // idempotent, so overlapping sweeps are safe.
    const scoutSweepSeconds = Math.max(1, Math.round(gameConfig.regionScouting.sweepMs / 1000));
    cron.schedule(`*/${scoutSweepSeconds} * * * * *`, async () => {
        try {
            const { completed, moved } = await advanceRegionScoutMissions();
            if (completed + moved > 0)
                app.log.info({ completed, moved }, "region scouts advanced");
        }
        catch (err) {
            app.log.error({ err }, "region scout worker failed");
        }
    });
    // Daily boss spawn check (idempotent: at most one ACTIVE boss ever).
    cron.schedule("17 3 * * *", async () => {
        try {
            const { spawned } = await ensureBoss();
            if (spawned)
                app.log.info("world boss spawned");
        }
        catch (err) {
            app.log.error({ err }, "boss spawn failed");
        }
        try {
            const { respawned } = await respawnSlainLairs();
            if (respawned > 0)
                app.log.info({ respawned }, "boss lairs respawned");
        }
        catch (err) {
            app.log.error({ err }, "lair respawn failed");
        }
    });
}
//# sourceMappingURL=worker.js.map