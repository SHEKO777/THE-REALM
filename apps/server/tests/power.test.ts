import { describe, expect, it } from "vitest";
import {
  ARCHETYPE_DEFS,
  ARCHETYPE_IDS,
  LEGACY_CLASS_MAP,
  archetypeModifiers,
  getArchetype,
  isArchetype,
  normalizeArchetype,
} from "../src/game/rulers/archetypes.js";
import { validateDisplayName } from "../src/game/progression/names.js";
import { powerFor, statsForLevel } from "../src/game/progression/power.js";

describe("ruler archetypes (Phase 16)", () => {
  it("has exactly 5 archetypes, each with positive stat bases", () => {
    expect([...ARCHETYPE_IDS]).toHaveLength(5);
    for (const id of ARCHETYPE_IDS) {
      const d = getArchetype(id);
      expect(d.baseAtk).toBeGreaterThan(0);
      expect(d.baseDef).toBeGreaterThan(0);
      expect(d.baseVit).toBeGreaterThan(0);
      expect(d.growthAtk).toBeGreaterThan(0);
      expect(d.growthDef).toBeGreaterThan(0);
      expect(d.growthVit).toBeGreaterThan(0);
    }
  });

  it("rejects unknown archetypes", () => {
    expect(() => getArchetype("paladin")).toThrow();
    expect(isArchetype("paladin")).toBe(false);
    expect(isArchetype("warden")).toBe(true);
  });

  it("every archetype declares BOTH advantages and disadvantages (no free lunch)", () => {
    for (const id of ARCHETYPE_IDS) {
      const d = ARCHETYPE_DEFS[id];
      expect(d.advantages.length).toBeGreaterThan(0);
      expect(d.disadvantages.length).toBeGreaterThan(0);
      expect(d.title.length).toBeGreaterThan(0);
      expect(d.description.length).toBeGreaterThan(0);
    }
  });

  it("modifier axes are sane: multipliers strictly positive, bonuses finite", () => {
    const multiplierAxes = [
      "productionMult",
      "goldMult",
      "buildCostMult",
      "armyAttackMult",
      "armyDefenseMult",
      "upkeepMult",
      "marchSpeedMult",
      "storageCapMult",
    ] as const;
    const bonusAxes = ["buildSlotsBonus", "armyCapacityBonus"] as const;
    for (const id of ARCHETYPE_IDS) {
      const m = archetypeModifiers(id);
      for (const k of multiplierAxes) {
        expect(Number.isFinite(m[k])).toBe(true);
        expect(m[k]).toBeGreaterThan(0);
      }
      for (const k of bonusAxes) {
        expect(Number.isFinite(m[k])).toBe(true);
        expect(Number.isInteger(m[k])).toBe(true);
      }
    }
  });

  it("maps every legacy class id to an archetype", () => {
    for (const legacy of ["knight", "cleric", "archer", "assassin", "mage", "barbarian", "merchant"]) {
      expect(() => normalizeArchetype(legacy)).not.toThrow();
    }
    expect(normalizeArchetype("knight")).toBe("bulwark");
    expect(normalizeArchetype("merchant")).toBe("gilt");
    expect(() => normalizeArchetype("paladin")).toThrow();
  });

  it("no archetype beats another on every axis", () => {
    // For each archetype there is at least one other that is better on some axis.
    const axes: (keyof (typeof ARCHETYPE_DEFS)[keyof typeof ARCHETYPE_DEFS]["modifiers"])[] = [
      "productionMult",
      "goldMult",
      "buildCostMult",
      "buildSlotsBonus",
      "armyCapacityBonus",
      "armyAttackMult",
      "armyDefenseMult",
      "upkeepMult",
      "marchSpeedMult",
      "storageCapMult",
    ];
    for (const a of ARCHETYPE_IDS) {
      const ma = ARCHETYPE_DEFS[a].modifiers;
      const dominated = ARCHETYPE_IDS.some((b) => {
        if (b === a) return false;
        const mb = ARCHETYPE_DEFS[b].modifiers;
        // "b is at least as good on every axis" — note lower is better for
        // upkeepMult and buildCostMult, higher is better elsewhere.
        const worse = (k: (typeof axes)[number]) =>
          k === "upkeepMult" || k === "buildCostMult" ? mb[k] <= ma[k] : mb[k] >= ma[k];
        const strictlyBetter = axes.some(
          (k) => (k === "upkeepMult" || k === "buildCostMult" ? mb[k] < ma[k] : mb[k] > ma[k]),
        );
        return axes.every(worse) && strictlyBetter;
      });
      expect(dominated).toBe(false);
    }
  });
});

describe("stats + power", () => {
  it("warden L1 stats are server-derived (8/11/12, power 31)", () => {
    expect(statsForLevel("warden", 1)).toEqual({ attack: 8, defense: 11, vitality: 12 });
    expect(powerFor("warden", 1)).toBe(31);
  });

  it("accepts legacy class ids and normalizes them (knight == warden)", () => {
    expect(statsForLevel("knight", 1)).toEqual(statsForLevel("warden", 1));
    expect(powerFor("knight", 1)).toBe(powerFor("warden", 1));
  });

  it("growth is applied per level and power is a strict sum", () => {
    expect(statsForLevel("warden", 2)).toEqual({ attack: 9, defense: 12, vitality: 13 });
    const s = statsForLevel("warden", 5);
    expect(powerFor("warden", 5)).toBe(s.attack + s.defense + s.vitality);
  });

  it("future bonuses add without changing base callers", () => {
    const base = powerFor("warlord", 3);
    expect(powerFor("warlord", 3, { army: 10, building: 5 })).toBe(base + 15);
  });

  it("power is monotonic in level for every archetype", () => {
    for (const id of ARCHETYPE_IDS) {
      expect(powerFor(id, 5)).toBeGreaterThan(powerFor(id, 1));
    }
  });
});

describe("display names (amendment 4)", () => {
  it("accepts valid names", () => {
    expect(validateDisplayName("Aragorn_99").ok).toBe(true);
    expect(validateDisplayName("_shadow").ok).toBe(true);
  });

  it("rejects short/long, bad chars, leading digits", () => {
    expect(validateDisplayName("ab").ok).toBe(false);
    expect(validateDisplayName("9lives").ok).toBe(false);
    expect(validateDisplayName("has space").ok).toBe(false);
    expect(validateDisplayName("a".repeat(17)).ok).toBe(false);
  });

  it("rejects reserved names case-insensitively", () => {
    expect(validateDisplayName("Admin").ok).toBe(false);
    expect(validateDisplayName("ADMIN").ok).toBe(false);
    expect(validateDisplayName("system").ok).toBe(false);
  });

  it("LEGACY_CLASS_MAP covers exactly the historical class ids", () => {
    expect(Object.keys(LEGACY_CLASS_MAP).sort()).toEqual(
      ["archer", "assassin", "barbarian", "cleric", "knight", "mage", "merchant"].sort(),
    );
  });
});
