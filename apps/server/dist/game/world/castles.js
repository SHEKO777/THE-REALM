// Phase 23: exactly five protected neutral trade castles. Positions are fixed
// fractions of the world size (four ring hubs + the central Crownmarket),
// snapped to holdable land deterministically. Pure: same (seed, size) → same
// castles. The count is enforced by the seeder (ledger + exact-count guard)
// and by tests, never by WorldBoss/landmark code.
import { nearestLand } from "./regions.js";
import { isConquerableTerrain } from "../territory/conquest.js";
import { terrainAt } from "./terrain.js";
const CASTLE_NAMES = [
    "Emberhold Exchange",
    "Saltwind Mart",
    "Stonebridge Fair",
    "Thornfield Exchange",
    "Crownmarket",
];
// Ring hubs at the compass points plus the heart of the realm.
const CASTLE_FRACTIONS = [
    [0.5, 0.18],
    [0.82, 0.5],
    [0.5, 0.82],
    [0.18, 0.5],
    [0.5, 0.5],
];
export const TRADE_CASTLE_COUNT = 5;
export function generateTradeCastles(seed, size) {
    const out = [];
    for (let i = 0; i < CASTLE_FRACTIONS.length; i++) {
        const [fx, fy] = CASTLE_FRACTIONS[i];
        // Spiral of fallback targets around the ideal point: the realm MUST have
        // its five castles, so a waterlogged or crowded ideal never silently
        // drops one (the seeder refuses a short count).
        let spot = null;
        for (let r = 0; r <= 20 && !spot; r++) {
            const ring = [];
            for (let dy = -r; dy <= r; dy++) {
                for (let dx = -r; dx <= r; dx++) {
                    if (Math.max(Math.abs(dx), Math.abs(dy)) !== r)
                        continue;
                    ring.push({ x: Math.round(fx * (size - 1)) + dx * 3, y: Math.round(fy * (size - 1)) + dy * 3 });
                }
            }
            for (const target of ring) {
                if (target.x < 2 || target.y < 2 || target.x > size - 3 || target.y > size - 3)
                    continue;
                const land = nearestLand(`${seed}:castle${i}:${r}`, size, target, 24);
                if (!isConquerableTerrain(terrainAt(seed, size, land.x, land.y)))
                    continue;
                if (out.some((c) => c.x === land.x && c.y === land.y))
                    continue;
                spot = land;
                break;
            }
        }
        if (!spot)
            continue;
        out.push({ x: spot.x, y: spot.y, name: CASTLE_NAMES[i] });
    }
    return out;
}
//# sourceMappingURL=castles.js.map