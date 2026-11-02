import { prisma } from "../app.js";
const users = await prisma.user.count();
const players = await prisma.player.count();
const tiles = await prisma.tile.count();
const owned = await prisma.tile.count({ where: { ownerPlayerId: { not: null } } });
console.log(JSON.stringify({ devUsers: users, devPlayers: players, devTiles: tiles, devOwned: owned }));
await prisma.$disconnect();
process.exit(0);
//# sourceMappingURL=db-count.js.map