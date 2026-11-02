import { prisma } from './apps/server/src/app.ts';
import { terrainAt } from './apps/server/src/game/world/terrain.ts';

async function updateTerrain() {
  const world = await prisma.world.findUnique({ where: { name: 'main' } });
  if (!world) {
    console.log('No world found');
    return;
  }
  const { size, seed } = world;
  console.log(`Updating terrain for world size ${size}, seed ${seed}`);

  // Process in chunks to avoid too many queries
  const chunkSize = 64; // process 64x64 chunks
  for (let chunkY = 0; chunkY < size; chunkY += chunkSize) {
    for (let chunkX = 0; chunkX < size; chunkX += chunkSize) {
      const maxX = Math.min(chunkX + chunkSize, size);
      const maxY = Math.min(chunkY + chunkSize, size);
      const tiles: { x: number; y: number; terrain: string }[] = [];
      for (let y = chunkY; y < maxY; y++) {
        for (let x = chunkX; x < maxX; x++) {
          const terrain = terrainAt(seed, size, x, y);
          tiles.push({ x, y, terrain });
        }
      }
      // Update each tile individually (could be optimized with batch updates)
      for (const { x, y, terrain } of tiles) {
        await prisma.tile.updateMany({
          where: { worldId: world.id, x, y },
          data: { terrain },
        });
      }
      console.log(`Processed chunk (${chunkX},${chunkY}) to (${maxX},${maxY})`);
    }
  }
  console.log('Terrain update complete');
}

updateTerrain().catch((e) => {
  console.error(e);
  process.exit(1);
});
