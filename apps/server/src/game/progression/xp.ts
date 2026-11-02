import { MAX_LEVEL } from "./levels.js";

// Approved: xpForNextLevel(L) = floor(100 * L^1.5).
// Persisted player.xp = XP inside the CURRENT level (amendment 1).
export function xpForNextLevel(level: number): number {
  if (!Number.isInteger(level) || level < 1) throw new Error("level must be >= 1");
  return Math.floor(100 * Math.pow(level, 1.5));
}

// Pure carry-over helper used by grantXp and tests.
export function applyXpGain(
  level: number,
  xpInLevel: number,
  gain: number,
): { level: number; xp: number } {
  if (gain < 0) throw new Error("gain must be >= 0");
  let l = level;
  let x = xpInLevel + gain;
  while (l < MAX_LEVEL && x >= xpForNextLevel(l)) {
    x -= xpForNextLevel(l);
    l += 1;
  }
  if (l >= MAX_LEVEL) {
    l = MAX_LEVEL;
    x = Math.min(x, xpForNextLevel(MAX_LEVEL) - 1);
  }
  return { level: l, xp: x };
}

// Test/internal helper only: cumulative total XP needed to REACH level n from L1/0.
export function totalXpForLevel(n: number): number {
  let total = 0;
  for (let l = 1; l < n; l++) total += xpForNextLevel(l);
  return total;
}

// Test/internal helper only: level for a lifetime total (inverse of above).
export function levelForTotalXp(total: number): number {
  let level = 1;
  let remaining = total;
  while (level < MAX_LEVEL && remaining >= xpForNextLevel(level)) {
    remaining -= xpForNextLevel(level);
    level += 1;
  }
  return level;
}
