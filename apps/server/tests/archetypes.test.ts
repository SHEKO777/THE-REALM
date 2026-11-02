import { beforeEach, describe, expect, it } from "vitest";
import { CreatePlayerSchema } from "@the-realm/shared";
import { buildApp } from "../src/app.js";
import {
  LEGACY_CLASS_MAP,
  NATION_IDS,
  isCreatableFaction,
  normalizeArchetype,
} from "../src/game/rulers/archetypes.js";
import { cleanDb, cookieHeader, getCsrf, mergeCookieHeaders, parseSetCookies } from "./helpers.js";

type Ctx = { csrf: { token: string; jar: Record<string, string> }; sessionJar: Record<string, string> };

async function register(app: Awaited<ReturnType<typeof buildApp>>, email: string): Promise<Ctx> {
  const csrf = await getCsrf(app);
  const h = { ...csrf.headers, "content-type": "application/json" };
  await app.inject({ method: "POST", url: "/api/auth/register", headers: h, payload: { email, password: "password123" } });
  const login = await app.inject({ method: "POST", url: "/api/auth/login", headers: h, payload: { email, password: "password123" } });
  return { csrf, sessionJar: parseSetCookies(login) };
}

const auth = (ctx: Ctx) => ({
  "x-csrf-token": ctx.csrf.token,
  ...mergeCookieHeaders(ctx.csrf.jar, ctx.sessionJar),
  "content-type": "application/json",
});

const createCharacter = (app: Awaited<ReturnType<typeof buildApp>>, ctx: Ctx, displayName: string, classId: string) =>
  app.inject({ method: "POST", url: "/api/players", headers: auth(ctx), payload: { displayName, classId } });

describe("ruler archetypes API", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("publishes exactly five nations with real advantages AND disadvantages", async () => {
    const app = await buildApp();
    // Public: the creation screen needs it before a session exists.
    // Both the canonical and the legacy path serve the nation catalogue.
    for (const path of ["/api/nations", "/api/archetypes"]) {
      const anon = await app.inject({ method: "GET", url: path });
      expect(anon.statusCode).toBe(200);
      const list = anon.json().data as {
        id: string;
        name: string;
        title: string;
        description: string;
        advantages: string[];
        disadvantages: string[];
        colors: { primary: string; secondary: string };
        emblem: string;
      }[];
      expect(list.map((a) => a.id).sort()).toEqual([...NATION_IDS].sort());
      for (const a of list) {
        expect(a.name.length).toBeGreaterThan(0);
        expect(a.title.length).toBeGreaterThan(0);
        expect(a.description.length).toBeGreaterThan(0);
        // Every pick must genuinely trade something away.
        expect(a.advantages.length).toBeGreaterThan(0);
        expect(a.disadvantages.length).toBeGreaterThan(0);
        // ...and carry a distinct visual identity.
        expect(a.colors.primary).toMatch(/^#[0-9a-f]{6}$/);
        expect(a.colors.secondary).toMatch(/^#[0-9a-f]{6}$/);
        expect(a.emblem.length).toBeGreaterThan(0);
      }
      // No payload leaks internal economy tuning.
      expect(anon.json().data[0]).not.toHaveProperty("modifiers");
    }
    await app.close();
  });

  it("rejects legacy player-class ids on create but accepts nations and prior archetypes", async () => {
    // Pure schema check for every historical class id: none is a valid choice
    // on the creation screen.
    for (const legacy of Object.keys(LEGACY_CLASS_MAP)) {
      const parsed = CreatePlayerSchema.safeParse({ displayName: "AnyName", classId: legacy });
      expect(parsed.success).toBe(false);
    }
    expect(CreatePlayerSchema.safeParse({ displayName: "AnyName", classId: "ranger" }).success).toBe(true);
    expect(CreatePlayerSchema.safeParse({ displayName: "AnyName", classId: "mistral" }).success).toBe(true);
    // Server rule: nations + previous-generation archetypes are foundable,
    // ancient class ids never are.
    expect(isCreatableFaction("mistral")).toBe(true);
    expect(isCreatableFaction("ranger")).toBe(true);
    expect(isCreatableFaction("knight")).toBe(false);
    expect(isCreatableFaction("paladin")).toBe(false);

    const app = await buildApp();
    const ctx = await register(app, "arch1@example.com");

    // And over HTTP the rejection is a clean 400, not a 500.
    const legacyRes = await createCharacter(app, ctx, "OldKnight", "knight");
    expect(legacyRes.statusCode).toBe(400);
    expect(legacyRes.json().error.code).toBe("VALIDATION");
    const unknownRes = await createCharacter(app, ctx, "PaladinFan", "paladin");
    expect(unknownRes.statusCode).toBe(400);

    const ok = await createCharacter(app, ctx, "NewRuler", "ranger");
    expect(ok.statusCode).toBe(201);
    expect(ok.json().data.player.classId).toBe("ranger");
    expect(ok.json().data.stats).toMatchObject({ attack: 12, defense: 7, vitality: 9, power: 28 });
    await app.close();
  });

  it("founds a house under a nation id with identical engine math", async () => {
    const app = await buildApp();
    const ctx = await register(app, "arch3@example.com");
    // Mistral carries the ranger profile: same stats, nation branding.
    const ok = await createCharacter(app, ctx, "SeaRuler", "mistral");
    expect(ok.statusCode).toBe(201);
    expect(ok.json().data.player.classId).toBe("mistral");
    expect(ok.json().data.stats).toMatchObject({ attack: 12, defense: 7, vitality: 9, power: 28 });
    const nation = ok.json().data.archetype as {
      nationId: string;
      nationName: string;
      colors: { primary: string; secondary: string };
      emblem: string;
    };
    expect(nation.nationId).toBe("mistral");
    expect(nation.nationName).toBe("The Mistral Coast");
    expect(nation.emblem).toBe("sail");
    await app.close();
  });

  it("me returns the archetype view used by the UI", async () => {
    const app = await buildApp();
    const ctx = await register(app, "arch2@example.com");
    expect((await createCharacter(app, ctx, "Stewardess", "steward")).statusCode).toBe(201);

    const me = await app.inject({ method: "GET", url: "/api/players/me", headers: { cookie: cookieHeader(ctx.sessionJar) } });
    expect(me.statusCode).toBe(200);
    const arch = me.json().data.archetype as { id: string; name: string; advantages: string[]; disadvantages: string[] };
    expect(arch.id).toBe("steward");
    expect(arch.name).toBe("Steward");
    expect(arch.advantages.some((a) => a.includes("building slots"))).toBe(true);
    expect(arch.disadvantages.length).toBeGreaterThan(0);
    await app.close();
  });

  it("legacy class ids stored in the DB still resolve after the migration", () => {
    // Data-migration safety net: an unmigrated row must not crash a read.
    expect(normalizeArchetype("knight")).toBe("bulwark");
    expect(normalizeArchetype("merchant")).toBe("gilt");
    expect(normalizeArchetype("architect")).toBe("architect");
    expect(() => normalizeArchetype("paladin")).toThrow();
  });
});
