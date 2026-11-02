import { prisma } from './apps/server/src/app.ts';
import { terrainAt } from './apps/server/src/game/world/terrain.ts';

async function verify() {
  const world = await prisma.world.findUnique({ where: { name: 'main' } });
  if (!world) {
    console.log('No world found');
    return;
  }
  const { size, seed } = world;
  console.log(`World size: ${size}, seed: ${seed}`);

  // Test a few points
  const testPoints = [
    { x: Math.floor(size/2), y: Math.floor(size/2) }, // center
    { x: 0, y: 0 }, // top-left corner
    { x: size-1, y: size-1 }, // bottom-right corner
    { x: Math.floor(size/2), y: 0 }, // top middle
    { x: 0, y: Math.floor(size/2) }, // middle left
  ];

  for (const p of testPoints) {
    const dbTile = await prisma.tile.findFirst({
      where: { worldId: world.id, x: p.x, y: p.y },
      select: { terrain: true },
    });
    const computed = terrainAt(seed, size, p.x, p.y);
    console.log(`Tile (${p.x},${p.y}): DB=${dbTile?.terrain ?? 'null'}, Computed=${computed}, Match=${dbTile?.terrain === computed}`);
  }
}

verify().catch((e) => {
  console.error(e);
  process.exit(1);
});
