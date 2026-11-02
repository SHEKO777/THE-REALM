import { gameConfig } from "../config.js";
// Centralized claim cost (approved formula, amendment 8).
// n = COUNT(Tile WHERE ownerPlayerId = player.id), capital included.
// n=1 -> first paid claim costs base. n=0 is a corrupt/legacy fallback (base cost;
// adjacency still fails closed, so no free claim is possible).
export function claimCost(ownedCount) {
    const { baseCost, growth, softCap, linearPerTerritory, maxCost } = gameConfig.claim;
    const n = Math.max(1, Math.floor(ownedCount));
    if (n <= softCap) {
        return Math.ceil(baseCost * Math.pow(growth, n - 1));
    }
    return Math.min(Math.ceil(baseCost * Math.pow(growth, softCap - 1) + linearPerTerritory * (n - softCap)), maxCost);
}
//# sourceMappingURL=claim.js.map