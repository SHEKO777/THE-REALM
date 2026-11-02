// Deterministic PRNG (mulberry32) + string seed hashing (FNV-1a).
// No Math.random anywhere in world generation.

export function seedToInt(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function mulberry32(state: number): () => number {
  let a = state >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Deterministic per-tile hash in [0,1) from world seed + coords.
// Lets any tile be recomputed without RNG stream state.
export function tileHash(worldSeedInt: number, x: number, y: number, salt: number): number {
  let h = worldSeedInt >>> 0;
  h = Math.imul(h ^ (x | 0), 0x01000193);
  h = Math.imul(h ^ (y | 0), 0x01000193);
  h = Math.imul(h ^ (salt | 0), 0x01000193);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return (h >>> 0) / 4294967296;
}
