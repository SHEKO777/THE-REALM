import { describe, expect, it } from "vitest";
import {
  LEGACY_ARCHETYPE_MAP,
  NATION_IDS,
  getNation,
  isNation,
  listNations,
  nationLabel,
  nationModifiers,
  normalizeNation,
} from "../src/game/nations/config.js";
import { ARCHETYPE_DEFS, archetypeModifiers } from "../src/game/rulers/archetypes.js";

describe("nations (Phase D)", () => {
  it("defines exactly five nations with identity, trade-offs, and heraldry", () => {
    expect([...NATION_IDS]).toHaveLength(5);
    const emblems = new Set<string>();
    const primaries = new Set<string>();
    for (const id of NATION_IDS) {
      const d = getNation(id);
      expect(d.name.length).toBeGreaterThan(0);
      expect(d.title.length).toBeGreaterThan(0);
      expect(d.description.length).toBeGreaterThan(0);
      expect(d.advantages.length).toBeGreaterThan(0);
      expect(d.disadvantages.length).toBeGreaterThan(0);
      expect(d.colors.primary).toMatch(/^#[0-9a-f]{6}$/);
      expect(d.colors.secondary).toMatch(/^#[0-9a-f]{6}$/);
      expect(d.emblem.length).toBeGreaterThan(0);
      emblems.add(d.emblem);
      primaries.add(d.colors.primary);
      expect(d.baseAtk).toBeGreaterThan(0);
      expect(d.baseDef).toBeGreaterThan(0);
      expect(d.baseVit).toBeGreaterThan(0);
    }
    // Distinct visual identity per nation.
    expect(emblems.size).toBe(5);
    expect(primaries.size).toBe(5);
  });

  it("rejects unknown nations", () => {
    expect(() => getNation("paladin")).toThrow();
    expect(isNation("paladin")).toBe(false);
    expect(isNation("pyre")).toBe(true);
  });

  it("resolves every historical id to a nation", () => {
    for (const legacy of Object.keys(LEGACY_ARCHETYPE_MAP)) {
      expect(NATION_IDS).toContain(normalizeNation(legacy));
    }
    expect(normalizeNation("warlord")).toBe("pyre");
    expect(normalizeNation("warden")).toBe("bulwark");
    expect(normalizeNation("knight")).toBe("bulwark");
    expect(() => normalizeNation("paladin")).toThrow();
  });

  it("keeps the validated balance profiles on every shared axis", () => {
    // The five modifier profiles are the Phase 16 values verbatim: the engine
    // math for existing rows cannot shift under this migration.
    const expected: Record<string, number> = {
      "pyre.armyAttackMult": 1.25,
      "pyre.productionMult": 0.8,
      "mistral.marchSpeedMult": 1.3,
      "mistral.storageCapMult": 0.8,
      "mistral.goldMult": 1.1,
      "mistral.scoutMult": 1.25,
      "bulwark.armyDefenseMult": 1.3,
      "bulwark.marchSpeedMult": 0.9,
      "gilt.productionMult": 1.35,
      "gilt.goldMult": 1.25,
      "gilt.armyCapacityBonus": -10,
      "keystone.buildCostMult": 0.7,
      "keystone.buildSlotsBonus": 3,
    };
    for (const [key, value] of Object.entries(expected)) {
      const [id, axis] = key.split(".") as [string, keyof ReturnType<typeof nationModifiers>];
      expect(nationModifiers(id)[axis]).toBe(value);
    }
    // ...and the legacy shim reads the same numbers.
    expect(archetypeModifiers("warden").armyDefenseMult).toBe(1.3);
    expect(ARCHETYPE_DEFS["steward"]!.modifiers.productionMult).toBe(1.35);
  });

  it("no nation beats another on every axis", () => {
    const axes = [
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
      "scoutMult",
    ] as const;
    for (const a of NATION_IDS) {
      const ma = nationModifiers(a);
      const dominated = NATION_IDS.some((b) => {
        if (b === a) return false;
        const mb = nationModifiers(b);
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

  it("labels never fail, even for garbage input", () => {
    expect(nationLabel("pyre")).toBe("The Pyrelands");
    expect(nationLabel("warden")).toBe("The Bulwark Holds");
    expect(nationLabel("???")).toBe("???".charAt(0).toUpperCase() + "??");
  });

  it("every nation ships a valid signature starting hero", () => {
    for (const id of NATION_IDS) {
      const hero = getNation(id).startingHero;
      expect(hero.key).toBe(`${id}-${hero.key.split("-").slice(1).join("-")}`);
      expect(hero.name.length).toBeGreaterThan(0);
      expect(hero.title.length).toBeGreaterThan(0);
      expect(hero.lore.length).toBeGreaterThan(0);
      expect(hero.attack).toBeGreaterThan(0);
      expect(hero.defense).toBeGreaterThan(0);
      expect(hero.vitality).toBeGreaterThan(0);
      expect(hero.abilities.length).toBeGreaterThan(0);
      for (const ab of hero.abilities) {
        expect(ab.id.length).toBeGreaterThan(0);
        expect(ab.name.length).toBeGreaterThan(0);
      }
    }
    // Hero keys are unique across nations (idempotent creation depends on it).
    const keys = NATION_IDS.map((id) => getNation(id).startingHero.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("publishes a UI-ready catalogue with no tuning leaks", () => {
    const list = listNations();
    expect(list.map((n) => n.id).sort()).toEqual([...NATION_IDS].sort());
    for (const n of list) {
      expect(n).not.toHaveProperty("modifiers");
      expect(n).not.toHaveProperty("startingHero");
    }
  });
});
