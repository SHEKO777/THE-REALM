// Single source of truth for tunable game values (ARCHITECTURE.md).
// Phase 16 (realm overhaul) revised: 256x256 world with starting regions,
// building-gated production, route-aware marches, military-only conquest,
// ruler archetypes, and mercenary contracts.
export const gameConfig = {
    adjacency: "8-direction", // pure isAdjacent() + tests
    // Conquest is MILITARY ONLY. There is deliberately no gold/purchase route;
    // `claimCost` and POST /claim were removed in Phase 16.
    conquest: {
        // A tile is conquerable when it is unowned (wilderness) or owned by another
        // ruler, is not a capital, is passable terrain, and is adjacent (8-dir) to
        // land you already hold. Enforced at launch AND re-checked at resolution.
        requireAdjacency: true,
        capitalImmune: true, // capital tiles can never be conquered
        // Max Chebyshev radius searched for the attacker's nearest owned tile.
        maxOwnTileSearch: 64,
        cooldownMs: 60_000,
        requiresLevel: 1,
    },
    travel: {
        // Route-aware march time: base + sum of per-step terrain cost / slowest speed.
        msPerTerrainCost: 20_000,
        minimumMs: 30_000,
        // Hard cap so a cross-world march cannot run away.
        maxMarchMs: 6 * 3_600_000,
    },
    combat: {
        protectionHours: 48, // new players cannot be attacked during this window
        capitalImmune: true, // capital tiles can never be conquered
        resolveSweepMs: 10_000, // due-march worker interval
        staleClaimMs: 5 * 60_000, // RESOLVING older than this is retried
        // Counter multiplier applied when A's role beats B's role.
        counterBonus: 0.6,
    },
    world: {
        // Phase A: the playable world is 128x128 = 16384 tiles, down from 256x256
        // = 65536. Terrain is a pure function of (seed, size) except for the border
        // ring, so shrinking keeps every interior tile's landform identical; only
        // the tiles that fall outside the new square are removed.
        defaultSize: 50,
        seed: "the-realm-test-world-v1",
        // Amendment 3: viewport/chunk limits are config, never hard-coded in logic.
        maxViewportTiles: 4096, // 64x64 max bbox per request
        chunkSize: 16, // client fetch chunk alignment
        capitalMinDistance: 9, // min Chebyshev spacing between capitals
        startingRegionCount: 5, // deterministic homelands for new rulers
        startingRegionRing: 0.34, // ring radius as a fraction of world size
        startingRegionRadius: 5, // Chebyshev radius of guaranteed starter land
        terrain: {
            waterBelow: 0.24,
            hillAbove: 0.68,
            mountainAbove: 0.84,
            forestMoistureAbove: 0.55,
            // Phase A: a hot, dry band near the equator (the middle of the map) turns
            // to desert instead of grass. Gated on BOTH dryness and warmth so the poles
            // never grow a desert.
            desertBelow: 0.34,
            desertWarmth: 0.65,
        },
    },
    // Mercenaries: gold up-front, food upkeep like raised units, fixed contract.
    mercenaries: {
        contractHours: 24,
        // Hire fee multiplier over the unit's normal recruitment cost (gold only).
        hireFeeMultiplier: 2.5,
        capacityShare: 1, // each mercenary occupies 1 army capacity slot
    },
    // Scouting: parties ride out from the garrison (army position when placed,
    // else the capital). Duration grows with distance and shrinks with the
    // ruler's scouting bonus; resolution always happens in the sweep worker.
    scouting: {
        baseMs: 30_000,
        perTileMs: 20_000,
        maxMs: 3 * 3_600_000,
        exploreRadius: 3, // Chebyshev radius of tiles a mission reveals
        homeRadius: 4, // ground around owned tiles that counts as explored
    },
    // Phase 25: region-world frontier scouting. Speeds are fixed per crossed
    // TileEdge boundary, then a separate server-confirmed discovery pause.
    regionScouting: {
        msPerEdge: 10_000,
        discoveryMs: 5_000,
        sweepMs: 1_000,
    },
    // Phase 25: region-world armies move one real adjacent region per 30s.
    // Grid marches keep the route-aware travel formula above untouched.
    regionMarches: {
        msPerEdge: 30_000,
    },
};
//# sourceMappingURL=config.js.map