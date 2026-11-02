import { gameConfig } from "../config.js";

export type Coord = { x: number; y: number };

export function chebyshev(a: Coord, b: Coord): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

export function manhattan(a: Coord, b: Coord): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

// Honors gameConfig.adjacency: 8-direction (Chebyshev) or 4-direction (Manhattan).
export function isAdjacent(a: Coord, b: Coord): boolean {
  if (a.x === b.x && a.y === b.y) return false;
  if (gameConfig.adjacency === "4-direction") return manhattan(a, b) === 1;
  return chebyshev(a, b) === 1;
}

export function inBounds(size: number, x: number, y: number): boolean {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < size && y < size;
}

// All 8 neighbors (or 4 in 4-direction mode), clipped to world bounds.
export function neighbors(size: number, x: number, y: number): Coord[] {
  const out: Coord[] = [];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      if (gameConfig.adjacency === "4-direction" && Math.abs(dx) + Math.abs(dy) !== 1) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (inBounds(size, nx, ny)) out.push({ x: nx, y: ny });
    }
  }
  return out;
}
