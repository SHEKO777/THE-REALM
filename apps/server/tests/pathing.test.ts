import { describe, expect, it } from "vitest";
import { DIAGONAL_COST, TERRAIN_MOVE_COST, findRoute, type TerrainAt } from "../src/game/world/pathing.js";

const SIZE = 9;

const plains: TerrainAt = () => "plains";
const allWater: TerrainAt = () => "water";

// ASCII map helper: W is water, anything else is plains.
const grid = (rows: string[]): TerrainAt => (x, y) => (rows[y]?.[x] === "W" ? "water" : "plains");

const route = (
  terrainAt: TerrainAt,
  from: { x: number; y: number },
  to: { x: number; y: number },
  size = SIZE,
  opts?: { blocked?: (x: number, y: number) => boolean },
) => findRoute(size, terrainAt, from, to, opts);

describe("terrain movement costs", () => {
  it("ranks terrain and keeps water impassable", () => {
    expect(TERRAIN_MOVE_COST.plains).toBe(1);
    expect(TERRAIN_MOVE_COST.forest).toBeGreaterThan(TERRAIN_MOVE_COST.plains);
    expect(TERRAIN_MOVE_COST.hill).toBeGreaterThan(TERRAIN_MOVE_COST.forest);
    expect(TERRAIN_MOVE_COST.mountain).toBeGreaterThan(TERRAIN_MOVE_COST.hill);
    expect(Number.isFinite(TERRAIN_MOVE_COST.water)).toBe(false);
    expect(DIAGONAL_COST).toBe(Math.SQRT2);
  });
});

describe("findRoute", () => {
  it("walks a straight open line at one cost per step", () => {
    const r = route(plains, { x: 0, y: 0 }, { x: 3, y: 0 })!;
    expect(r).not.toBeNull();
    expect(r.steps).toBe(3);
    expect(r.cost).toBeCloseTo(3, 6);
    // Collinear hops are collapsed for drawing; endpoints survive.
    expect(r.path[0]).toEqual({ x: 0, y: 0 });
    expect(r.path[r.path.length - 1]).toEqual({ x: 3, y: 0 });
  });

  it("prefers diagonals when they are shorter", () => {
    const r = route(plains, { x: 0, y: 0 }, { x: 3, y: 3 })!;
    expect(r.cost).toBeCloseTo(3 * Math.SQRT2, 6);
    expect(r.steps).toBe(3);
  });

  it("returns a zero-cost self route and rejects out-of-bounds", () => {
    expect(route(plains, { x: 4, y: 4 }, { x: 4, y: 4 })).toEqual({
      path: [{ x: 4, y: 4 }],
      cost: 0,
      steps: 0,
    });
    expect(route(plains, { x: -1, y: 0 }, { x: 2, y: 2 })).toBeNull();
    expect(route(plains, { x: 0, y: 0 }, { x: 9, y: 0 })).toBeNull();
  });

  it("refuses to start or finish on water", () => {
    expect(route(allWater, { x: 0, y: 0 }, { x: 1, y: 0 })).toBeNull();
    expect(route(allWater, { x: 1, y: 0 }, { x: 0, y: 0 })).toBeNull();
  });

  it("reports no route when a wall of water fully splits the realm", () => {
    const wall: TerrainAt = (x) => (x === 4 ? "water" : "plains");
    expect(route(wall, { x: 0, y: 4 }, { x: 8, y: 4 })).toBeNull();
  });

  it("routes through the only gap in the sea, paying more than a straight line", () => {
    const sea: TerrainAt = (x, y) => (x === 4 && y !== 7 ? "water" : "plains");
    const around = route(sea, { x: 0, y: 4 }, { x: 8, y: 4 })!;
    expect(around).not.toBeNull();
    // The open corridor costs 8; squeezing through the gap at y=7 costs more.
    expect(around.cost).toBeGreaterThan(8);
    expect(around.path.some((p) => p.y === 7)).toBe(true);
    // Deterministic: same inputs, same route.
    expect(route(sea, { x: 0, y: 4 }, { x: 8, y: 4 })).toEqual(around);
  });

  it("pays the mountain toll when it is the only way through", () => {
    // Everything is water except a mountain causeway along y=4.
    const causeway: TerrainAt = (_x, y) => (y === 4 ? "mountain" : "water");
    const r = route(causeway, { x: 0, y: 4 }, { x: 7, y: 4 })!;
    expect(r.steps).toBe(7);
    expect(r.cost).toBeCloseTo(7 * TERRAIN_MOVE_COST.mountain, 6);
  });

  it("never cuts a diagonal corner between two blocked tiles", () => {
    // (0,0) touches (1,1) only diagonally, and both orthogonal neighbours are
    // water — so the step is forbidden and the start is unreachable.
    const trap = grid([".WW", "W..", "..."]);
    expect(route(trap, { x: 0, y: 0 }, { x: 1, y: 1 }, 3)).toBeNull();

    // Open the same corner: the diagonal becomes legal and is used.
    const open = grid(["...", "...", "..."]);
    const ok = route(open, { x: 0, y: 0 }, { x: 1, y: 1 }, 3)!;
    expect(ok.cost).toBeCloseTo(Math.SQRT2, 6);
  });

  it("honours an extra blocked predicate", () => {
    expect(route(plains, { x: 0, y: 4 }, { x: 8, y: 4 }, SIZE, { blocked: (x) => x >= 4 })).toBeNull();
    expect(route(plains, { x: 0, y: 4 }, { x: 8, y: 4 }, SIZE, { blocked: () => false })).not.toBeNull();
  });
});
