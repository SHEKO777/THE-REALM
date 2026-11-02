// Phase 20: centerward difficulty gradient. Pure functions of world coordinates.
//
// The realm grows more dangerous — and more rewarding — toward its heart:
//   OUTER  safe homelands and starter ground,
//   MID    contested marches, real resistance,
//   INNER  dangerous territory, rich rewards,
//   CORE   the deadliest ground and the rarest rewards.
//
// Bands are fractions of the world size so the curve survives any resize.
// Applied to enemy strength, boss difficulty, encounter risk, scouting danger
// ratings, resource richness and reward tables — never to colors alone.

export const DIFFICULTY_BANDS = ["OUTER", "MID", "INNER", "CORE"] as const;
export type DifficultyBand = (typeof DIFFICULTY_BANDS)[number];

/** Chebyshev distance from the world centre, in tiles. */
export function distanceFromCenter(size: number, x: number, y: number): number {
  const c = (size - 1) / 2;
  return Math.max(Math.abs(x - c), Math.abs(y - c));
}

/** 0 at the rim, 1 at the exact centre. */
export function centrality(size: number, x: number, y: number): number {
  const half = (size - 1) / 2;
  if (half <= 0) return 1;
  return 1 - distanceFromCenter(size, x, y) / half;
}

export function difficultyBand(size: number, x: number, y: number): DifficultyBand {
  const t = centrality(size, x, y);
  if (t >= 0.8) return "CORE";
  if (t >= 0.55) return "INNER";
  if (t >= 0.3) return "MID";
  return "OUTER";
}

export type DifficultyTuning = {
  band: DifficultyBand;
  /** Multiplier on enemy/boss power. */
  enemyPowerMult: number;
  /** Multiplier on material drop rates and reward quality. */
  rewardMult: number;
  /** 0..1 exploration risk shown in scouting reports. */
  risk: number;
};

const TUNING: Record<DifficultyBand, { enemyPowerMult: number; rewardMult: number; risk: number }> = {
  OUTER: { enemyPowerMult: 0.7, rewardMult: 0.8, risk: 0.1 },
  MID: { enemyPowerMult: 1.0, rewardMult: 1.0, risk: 0.35 },
  INNER: { enemyPowerMult: 1.5, rewardMult: 1.6, risk: 0.65 },
  CORE: { enemyPowerMult: 2.2, rewardMult: 2.5, risk: 0.9 },
};

export function difficultyAt(size: number, x: number, y: number): DifficultyTuning {
  const band = difficultyBand(size, x, y);
  return { band, ...TUNING[band] };
}
