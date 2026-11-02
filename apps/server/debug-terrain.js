// Copy of the terrain generation functions from src/game/world/terrain.ts and prng.ts
// Using the terrain parameters from gameConfig.world.terrain as of the current config.

const terrainParams = {
  waterBelow: 0.24,
  hillAbove: 0.68,
  mountainAbove: 0.84,
  forestMoistureAbove: 0.55,
  desertBelow: 0.34,
  desertWarmth: 0.65,
};

function seedToInt(seed) {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function tileHash(worldSeedInt, x, y, salt) {
  let h = worldSeedInt >>> 0;
  h = Math.imul(h ^ (x | 0), 0x01000193);
  h = Math.imul(h ^ (y | 0), 0x01000193);
  h = Math.imul(h ^ (salt | 0), 0x01000193);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return (h >>> 0) / 4294967296;
}

function noise2(seedInt, x, y, salt) {
  const a = tileHash(seedInt, x, y, salt);
  const b = tileHash(seedInt, x + 13, y + 29, salt);
  const c = tileHash(seedInt, x * 2 + 5, y * 2 + 11, salt + 1000);
  return (a + b) / 4 + c / 2;
}

function equatorial(size, y) {
  const half = (size - 1) / 2;
  if (half <= 0) return 1;
  return 1 - Math.abs(y - half) / half;
}

function terrainAt(seed, size, x, y) {
  const t = terrainParams;
  // Readable map edge: outermost ring is always water.
  if (x === 0 || y === 0 || x === size - 1 || y === size - 1) return "water";
  
  // Central void and ring land parameters
  const voidRadius = 20;
  const landRingWidth = 30; // land from radius voidRadius to voidRadius + landRingWidth
  const centerX = (size - 1) / 2;
  const centerY = (size - 1) / 2;
  const dx = x - centerX;
  const dy = y - centerY;
  const distance = Math.sqrt(dx * dx + dy * dy);
  
  if (distance < voidRadius) {
    return "void";
  }
  
  if (distance < voidRadius + landRingWidth) {
    // Land ring: use noise-based terrain but ensure it's not water or void
    const seedInt = seedToInt(seed);
    const elevation = noise2(seedInt, x, y, 7);
    const moisture = noise2(seedInt, x, y, 77);
    if (elevation < t.waterBelow) return "plains"; // force land
    if (elevation > t.mountainAbove) return "mountain";
    if (elevation > t.hillAbove) return "hill";
    if (moisture > t.forestMoistureAbove) return "forest";
    // Phase A: hot AND dry lowland near the middle of the world reads as desert
    // rather than grass. Both gates are required, so the cold margins never grow
    // a desert and the wet middle never does either.
    if (moisture < t.desertBelow && equatorial(size, y) > t.desertWarmth) return "desert";
    return "plains";
  }
  
  // Outer region: use original noise-based terrain (but keep outermost water ring already handled)
  const seedInt = seedToInt(seed);
  const elevation = noise2(seedInt, x, y, 7);
  const moisture = noise2(seedInt, x, y, 77);
  if (elevation < t.waterBelow) return "water";
  if (elevation > t.mountainAbove) return "mountain";
  if (elevation > t.hillAbove) return "hill";
  if (moisture > t.forestMoistureAbove) return "forest";
  if (moisture < t.desertBelow && equatorial(size, y) > t.desertWarmth) return "desert";
  return "plains";
}

function isLand(terrain) {
  return terrain !== "water" && terrain !== "void";
}

// Now compute for the test seed and size
const TEST_SEED = "combat-test-seed";
const SIZE = 8;

console.log(`Terrain for seed "${TEST_SEED}" size ${SIZE}:`);
console.log('');

let map = '';
for (let y = 0; y < SIZE; y++) {
  let row = '';
  for (let x = 0; x < SIZE; x++) {
    const t = terrainAt(TEST_SEED, SIZE, x, y);
    // Use first letter for brevity
    const first = t.charAt(0);
    row += first;
  }
  map += row + '\n';
}
console.log(map);

// Find the first land tile (non-water, non-void) in reading order (y asc, x asc)
const lands = [];
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    const t = terrainAt(TEST_SEED, SIZE, x, y);
    if (isLand(t)) {
      lands.push({x, y, terrain: t});
    }
  }
}
console.log(`Land tiles (in order):`);
lands.forEach((l, i) => {
  console.log(`${i}: (${l.x},${l.y}) ${l.terrain}`);
});

// The attacker's capital is at lands[0] (if exists)
if (lands.length > 0) {
  const capital = lands[0];
  console.log(`\nAttacker capital at (${capital.x},${capital.y}) terrain: ${capital.terrain}`);
  
  // Now check for adjacent conquerable tiles (unowned plains/forest/hill)
  // In the test, the defender's capital is placed at the last land tile.
  // But for the adjacentConquerable function, we look for unowned tiles (ownerPlayerId: null)
  // and terrain in ["plains", "forest", "hill"].
  // Since we haven't placed any owners yet (except the capitals which are owned by players),
  // we need to mark the capitals as owned.
  // For simplicity, we'll assume the two capitals are owned and the rest are unowned.
  const ownedPositions = new Set();
  // Attacker capital is at lands[0]
  ownedPositions.add(`${capital.x},${capital.y}`);
  // Defender capital is at the last land tile (lands[lands.length-1])
  if (lands.length >= 2) {
    const defenderCapital = lands[lands.length-1];
    ownedPositions.add(`${defenderCapital.x},${defenderCapital.y}`);
  }
  
  console.log(`\nChecking adjacent tiles to attacker capital for conquerable (unowned plains/forest/hill):`);
  const adj = [];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const nx = capital.x + dx;
      const ny = capital.y + dy;
      if (nx < 0 || nx >= SIZE || ny < 0 || ny >= SIZE) continue;
      const t = terrainAt(TEST_SEED, SIZE, nx, ny);
      const key = `${nx},${ny}`;
      const isOwned = ownedPositions.has(key);
      const isConquerableTerrain = t === "plains" || t === "forest" || t === "hill";
      if (!isOwned && isConquerableTerrain) {
        adj.push({x: nx, y: ny, terrain: t});
      }
    }
  }
  if (adj.length > 0) {
    console.log(`Found ${adj.length} adjacent conquerable tiles:`);
    adj.forEach(a => {
      console.log(`  (${a.x},${a.y}) ${a.terrain}`);
    });
  } else {
    console.log(`No adjacent conquerable tiles found.`);
    // List all adjacent tiles for debugging
    console.log(`All adjacent tiles:`);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = capital.x + dx;
        const ny = capital.y + dy;
        if (nx < 0 || nx >= SIZE || ny < 0 || ny >= SIZE) continue;
        const t = terrainAt(TEST_SEED, SIZE, nx, ny);
        const key = `${nx},${ny}`;
        const isOwned = ownedPositions.has(key);
        console.log(`  (${nx},${ny}) ${t} owned:${isOwned}`);
      }
    }
  }
} else {
  console.log("No land tiles found!");
}
