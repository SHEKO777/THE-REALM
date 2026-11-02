import { describe, expect, it } from "vitest";
import {
  ABILITY_BATTLE_EFFECTS,
  commandBonus,
  heroLevelGrowth,
  heroXpNext,
} from "../src/game/heroes/command";
import { resolveBattle } from "../src/game/combat/resolve.js";

const BASE = { attack: 10, defense: 10, abilities: [] as { id: string }[] };

describe("commandBonus", () => {
  it("scales +1% per stat point with no gear or abilities", () => {
    expect(commandBonus(BASE)).toEqual({ attackMult: 1.1, defenseMult: 1.1, casualtyMult: 1 });
  });

  it("adds +0.5% per gear power point on both axes", () => {
    const b = commandBonus({ ...BASE, gearPower: 20 });
    expect(b.attackMult).toBeCloseTo(1.1 * 1.1, 10);
    expect(b.defenseMult).toBeCloseTo(1.1 * 1.1, 10);
  });

  it("applies each documented ability multiplicatively", () => {
    const charge = commandBonus({ ...BASE, abilities: [{ id: "charge" }] });
    expect(charge.attackMult).toBeCloseTo(1.1 * 1.15, 10);
    expect(charge.defenseMult).toBeCloseTo(1.1, 10);
    const wall = commandBonus({ ...BASE, abilities: [{ id: "formation" }, { id: "shield" }] });
    expect(wall.defenseMult).toBeCloseTo(1.1 * 1.2 * 1.1, 10);
    const rally = commandBonus({ ...BASE, abilities: [{ id: "rally" }] });
    expect(rally.casualtyMult).toBe(0.9);
  });

  it("ignores unknown abilities and clamps runaway multipliers", () => {
    const weird = commandBonus({ ...BASE, abilities: [{ id: "godmode" }] });
    expect(weird).toEqual(commandBonus(BASE));
    const stacked = commandBonus({ attack: 200, defense: 200, abilities: [], gearPower: 500 });
    expect(stacked.attackMult).toBe(2.0);
    expect(stacked.defenseMult).toBe(2.0);
  });

  it("every documented ability id resolves", () => {
    for (const id of ["charge", "volley", "rally", "formation", "shield", "scout"]) {
      expect(ABILITY_BATTLE_EFFECTS[id]).toBeDefined();
    }
  });
});

describe("hero XP curve", () => {
  it("needs more XP per level with flat +1 growth", () => {
    expect(heroXpNext(1)).toBe(100);
    expect(heroXpNext(5)).toBe(500);
    expect(heroLevelGrowth()).toEqual({ attack: 1, defense: 1, vitality: 1 });
  });
});

describe("resolveBattle with commanding heroes", () => {
  const units = { militia: 20 };
  const base = {
    attackId: "hero-probe",
    attackerUnits: units,
    attackerMult: 1,
    attackerArchetypeId: "warden",
    defenderUnits: units,
    defenderMult: 1,
    defenderArchetypeId: "warden",
    defenderLevel: 1,
  };
  it("a plain battle is unchanged without heroes", () => {
    const plain = resolveBattle(base);
    const explicit = resolveBattle({
      ...base,
      attackerHero: { attackMult: 1, defenseMult: 1, casualtyMult: 1 },
    });
    expect(explicit.attackerPower).toBe(plain.attackerPower);
    expect(explicit.attackerWins).toBe(plain.attackerWins);
  });

  it("a charged assault hits harder and a shieldwall holds better", () => {
    const plain = resolveBattle(base);
    const charged = resolveBattle({ ...base, attackerHero: commandBonus({ attack: 14, defense: 9, abilities: [{ id: "charge" }] }) });
    expect(charged.attackerPower).toBeGreaterThan(plain.attackerPower);
    const walled = resolveBattle({
      ...base,
      defenderHero: commandBonus({ attack: 9, defense: 14, abilities: [{ id: "formation" }] }),
    });
    expect(walled.defenderPower).toBeGreaterThan(plain.defenderPower);
  });

  it("rally preserves the commander's own troops", () => {
    const plain = resolveBattle(base);
    const rallied = resolveBattle({
      ...base,
      attackerHero: commandBonus({ attack: 8, defense: 8, abilities: [{ id: "rally" }] }),
    });
    const lost = (u: Record<string, number>) => Object.values(u).reduce((a, b) => a + (b as number), 0);
    expect(lost(rallied.attackerLosses as Record<string, number>)).toBeLessThanOrEqual(
      lost(plain.attackerLosses as Record<string, number>),
    );
  });
});
