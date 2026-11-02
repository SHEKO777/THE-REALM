// Map Phase 13: the seeded region world itself — exact approved counts, the
// hash-verified artifact, the frozen spawn layout, database-level uniqueness,
// seeded adjacency that connects every start area, and idempotent re-runs that
// never touch foreign data.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { buildApp, prisma } from "../src/app.js";
import {
  REGION_LEDGER,
  REGION_WORLD_NAME,
  REGION_WORLD_SEED,
  seedRegionWorld,
} from "../src/scripts/seed-region-world.js";
import { cleanDb, getCsrf, mergeCookieHeaders, parseSetCookies } from "./helpers.js";

const artifact = JSON.parse(
  readFileSync(fileURLToPath(new URL("../src/scripts/data/region-world.json", import.meta.url)), "utf8"),
) as {
  hash: string;
  counts: { regions: number; edgePairs: number; components: number; mainland: number; islands: number[] };
  regions: string[];
  edges: [number, number][];
};

// The approved facts the whole Phase 13 series is built on.
const APPROVED = { regions: 7482, edgePairs: 19980, components: 6, mainland: 7406, islands: [51, 21, 2, 1, 1] };

describe("region world seed", () => {
  beforeEach(async () => {
    await cleanDb();
  });

  it("seeds exactly the approved counts and records the ledger", async () => {
    const summary = await seedRegionWorld(prisma);
    expect(summary.skipped).toBe(false);
    expect(summary.regions).toBe(APPROVED.regions);
    expect(summary.edges).toBe(APPROVED.edgePairs);

    const world = await prisma.world.findUniqueOrThrow({ where: { name: REGION_WORLD_NAME } });
    expect(world).toMatchObject({
      name: REGION_WORLD_NAME,
      kind: "region",
      size: APPROVED.regions,
      seed: REGION_WORLD_SEED,
    });

    const [tiles, edges, spawns, spawnTiles] = await Promise.all([
      prisma.tile.count({ where: { worldId: world.id, regionKey: { not: null } } }),
      prisma.tileEdge.count({ where: { worldId: world.id } }),
      prisma.kingdomSpawn.count({ where: { worldId: world.id } }),
      prisma.kingdomSpawnTile.count({ where: { spawn: { worldId: world.id } } }),
    ]);
    expect([tiles, edges, spawns, spawnTiles]).toEqual([APPROVED.regions, APPROVED.edgePairs, 10, 60]);

    const ledger = await prisma.dataMigration.findUniqueOrThrow({ where: { name: REGION_LEDGER } });
    expect(ledger.details).toMatchObject({
      world: REGION_WORLD_NAME,
      artifactHash: artifact.hash,
      regions: APPROVED.regions,
      edgePairs: APPROVED.edgePairs,
      spawns: 10,
      spawnTiles: 60,
    });
  }, 120_000);

  it("matches the artifact hash and the frozen spawn layout", async () => {
    // The hash covers exactly {regions, edges} — the drift tripwire.
    const recomputed = createHash("sha256")
      .update(JSON.stringify({ regions: artifact.regions, edges: artifact.edges }))
      .digest("hex");
    expect(recomputed).toBe(artifact.hash);
    expect(artifact.counts).toMatchObject({
      regions: APPROVED.regions,
      edgePairs: APPROVED.edgePairs,
      components: APPROVED.components,
      mainland: APPROVED.mainland,
      islands: APPROVED.islands,
    });

    await seedRegionWorld(prisma);
    const world = await prisma.world.findUniqueOrThrow({ where: { name: REGION_WORLD_NAME } });
    const spawns = await prisma.kingdomSpawn.findMany({
      where: { worldId: world.id },
      orderBy: { spawnIndex: "asc" },
      select: {
        spawnIndex: true,
        name: true,
        radius: true,
        centerX: true,
        centerY: true,
        reservedByPlayerId: true,
        castleTileId: true,
        // Explicit orderBy: a nested relation select has no guaranteed row
        // order, and heavy tile churn in other suites changes which physical
        // order Postgres happens to return. The ord sequence itself is the
        // frozen contract and is asserted below unchanged.
        tiles: { select: { tileId: true, ord: true, tile: { select: { regionKey: true } } }, orderBy: { ord: "asc" } },
      },
    });
    expect(spawns.map((s) => s.spawnIndex)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const allKeys = new Set<string>();
    for (const s of spawns) {
      // Approved geometry, verbatim: radius 1642.0, six regions, castle inside.
      expect(s.radius).toBe(1642.0);
      expect(s.reservedByPlayerId).toBeNull();
      expect(s.tiles).toHaveLength(6);
      expect(s.tiles.map((t) => t.ord)).toEqual([0, 1, 2, 3, 4, 5]);
      expect(s.tiles.some((t) => t.tileId === s.castleTileId)).toBe(true);
      for (const t of s.tiles) {
        expect(artifact.regions).toContain(t.tile.regionKey);
        allKeys.add(t.tile.regionKey as string);
      }
    }
    // 60 unique regions across the ten areas: no spawn ever overlaps another.
    expect(allKeys.size).toBe(60);
    // Centres frozen verbatim from the layout.
    expect(spawns[0]).toMatchObject({ name: "spawn-1", centerX: 2569.58, centerY: -365.47 });
  }, 120_000);

  it("keeps region keys and coordinates unique at the database level", async () => {
    await seedRegionWorld(prisma);
    const world = await prisma.world.findUniqueOrThrow({ where: { name: REGION_WORLD_NAME } });
    const sample = await prisma.tile.findFirstOrThrow({ where: { worldId: world.id, regionKey: { not: null } } });
    // (worldId, regionKey) and (worldId, x, y) are both backstops.
    await expect(
      prisma.tile.create({ data: { worldId: world.id, x: sample.x + 1, y: sample.y, terrain: "plains", regionKey: sample.regionKey } }),
    ).rejects.toMatchObject({ code: "P2002" });
    await expect(
      prisma.tile.create({ data: { worldId: world.id, x: sample.x, y: sample.y, terrain: "plains", regionKey: "region-dup-check" } }),
    ).rejects.toMatchObject({ code: "P2002" });
  }, 120_000);

  it("connects every spawn's six regions through the seeded adjacency", async () => {
    await seedRegionWorld(prisma);
    const world = await prisma.world.findUniqueOrThrow({ where: { name: REGION_WORLD_NAME } });
    const tiles = await prisma.tile.findMany({ where: { worldId: world.id }, select: { id: true, regionKey: true } });
    const keyById = new Map(tiles.map((t) => [t.id, t.regionKey as string]));
    const edges = await prisma.tileEdge.findMany({ where: { worldId: world.id }, select: { aTileId: true, bTileId: true } });
    expect(edges).toHaveLength(APPROVED.edgePairs);
    const adj = new Map<string, Set<string>>();
    const link = (a: string, b: string) => {
      if (!adj.has(a)) adj.set(a, new Set());
      adj.get(a)!.add(b);
    };
    for (const e of edges) {
      const a = keyById.get(e.aTileId) as string;
      const b = keyById.get(e.bTileId) as string;
      link(a, b);
      link(b, a);
    }
    const spawns = await prisma.kingdomSpawn.findMany({
      where: { worldId: world.id },
      select: { name: true, tiles: { select: { tile: { select: { regionKey: true } } } } },
    });
    expect(spawns).toHaveLength(10);
    for (const sp of spawns) {
      const members = sp.tiles.map((t) => t.tile.regionKey as string);
      const visited = new Set<string>([members[0] as string]);
      const stack = [members[0] as string];
      while (stack.length) {
        const u = stack.pop() as string;
        for (const v of adj.get(u) ?? []) {
          if (!visited.has(v) && members.includes(v)) {
            visited.add(v);
            stack.push(v);
          }
        }
      }
      expect(visited.size, `${sp.name} connectivity`).toBe(6);
    }
  }, 120_000);

  it("re-runs skip cleanly and never touch a pre-existing account", async () => {
    // A legacy account is born BEFORE the region world lands; seeding must not
    // touch it in any way (preservation guarantee of Phase 13A).
    const app = await buildApp();
    const csrf = await getCsrf(app);
    const h = { ...csrf.headers, "content-type": "application/json" };
    await app.inject({ method: "POST", url: "/api/auth/register", headers: h, payload: { email: "legacy@example.com", password: "password123" } });
    const login = await app.inject({ method: "POST", url: "/api/auth/login", headers: h, payload: { email: "legacy@example.com", password: "password123" } });
    const jar = mergeCookieHeaders(csrf.jar, parseSetCookies(login));
    const created = await app.inject({
      method: "POST",
      url: "/api/players",
      headers: { "x-csrf-token": csrf.token, ...jar, "content-type": "application/json" },
      payload: { displayName: "LegacyLord", classId: "warden" },
    });
    expect(created.statusCode).toBe(201);

    const first = await seedRegionWorld(prisma);
    expect(first.skipped).toBe(false);
    const second = await seedRegionWorld(prisma);
    expect(second.skipped).toBe(true);
    expect(second.regions).toBe(APPROVED.regions);
    expect(second.edges).toBe(APPROVED.edgePairs);

    // The pre-existing account is byte-identical: still the legacy grid path.
    const player = await prisma.player.findUniqueOrThrow({ where: { displayNameLower: "legacylord" } });
    expect(player.worldId).toBeNull();
    expect(player.spawnId).toBeNull();
    expect(await prisma.user.count()).toBe(1);
    expect(await prisma.tile.count({ where: { ownerPlayerId: { not: null } } })).toBe(0);
    await app.close();
  }, 120_000);
});
