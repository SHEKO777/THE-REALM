import { CraftSchema, EquipSchema } from "@the-realm/shared";
import { isCsrfValid } from "../auth/csrf.js";
import { requireAuth } from "../auth/guard.js";
import { ITEM_DEFS } from "../../game/items/config.js";
import { craft, equip, getInventory, getInventoryWithCounts, unequip } from "./service.js";
function deny(reply) {
    return reply.code(403).send({ success: false, error: { code: "CSRF_INVALID", message: "Invalid CSRF token." } });
}
function mapError(e) {
    const code = e.code ?? "INTERNAL";
    const message = e instanceof Error ? e.message : "Request failed.";
    const status = code === "ITEM_LOCKED" || code === "RECIPE_LOCKED" || code === "SELF_TRADE" || code === "LISTING_GONE" || code === "TRADE_INVALID" || code === "HERO_UNAVAILABLE"
        ? 409
        : code === "NO_PLAYER" || code === "NO_ITEM" || code === "NOT_FOUND" || code === "NO_HERO"
            ? 404
            : code === "INTERNAL"
                ? 500
                : 400;
    return { status, code, message };
}
export async function registerItemRoutes(app) {
    app.get("/api/items", { preHandler: [requireAuth] }, async (req, reply) => {
        try {
            const data = await getInventory(req.user.id);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    app.get("/api/items/catalogue", { preHandler: [requireAuth] }, async (req, reply) => {
        try {
            const summary = await getInventoryWithCounts(req.user.id);
            return reply.send({
                success: true,
                data: {
                    counts: summary.counts,
                    items: Object.values(ITEM_DEFS).map((d) => ({
                        itemId: d.id,
                        name: d.name,
                        description: d.description,
                        slot: d.slot,
                        power: d.power,
                        cost: d.cost,
                        material: d.material,
                        owned: summary.counts[d.id] ?? 0,
                    })),
                },
            });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    app.post("/api/items/craft", { preHandler: [requireAuth], config: { rateLimit: { max: 30, timeWindow: "10 minutes" } } }, async (req, reply) => {
        if (!isCsrfValid(req))
            return deny(reply);
        const parsed = CraftSchema.safeParse(req.body);
        if (!parsed.success) {
            return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid input." } });
        }
        try {
            const data = await craft(req.user.id, parsed.data.itemId);
            return reply.code(201).send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    app.post("/api/items/:id/equip", { preHandler: [requireAuth], config: { rateLimit: { max: 30, timeWindow: "10 minutes" } } }, async (req, reply) => {
        if (!isCsrfValid(req))
            return deny(reply);
        const parsed = EquipSchema.safeParse({ id: req.params.id, heroId: req.body?.heroId ?? null });
        if (!parsed.success) {
            return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid id." } });
        }
        try {
            const data = await equip(req.user.id, parsed.data.id, parsed.data.heroId);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
    app.post("/api/items/:id/unequip", { preHandler: [requireAuth], config: { rateLimit: { max: 30, timeWindow: "10 minutes" } } }, async (req, reply) => {
        if (!isCsrfValid(req))
            return deny(reply);
        const parsed = EquipSchema.safeParse({ id: req.params.id });
        if (!parsed.success) {
            return reply.code(400).send({ success: false, error: { code: "VALIDATION", message: "Invalid id." } });
        }
        try {
            const data = await unequip(req.user.id, parsed.data.id);
            return reply.send({ success: true, data });
        }
        catch (e) {
            const m = mapError(e);
            return reply.code(m.status).send({ success: false, error: { code: m.code, message: m.message } });
        }
    });
}
//# sourceMappingURL=routes.js.map