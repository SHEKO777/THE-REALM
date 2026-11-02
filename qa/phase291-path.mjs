import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();
const world = await prisma.world.findUniqueOrThrow({ where: { name: "main-b" } });
const tiles = await prisma.tile.findMany({ where: { worldId: world.id }, select: { id:true, regionKey:true } });
const keyOf = new Map(tiles.map(t=>[t.id,t.regionKey]));
const edges = await prisma.tileEdge.findMany({ where: { worldId: world.id }, select:{aTileId:true,bTileId:true} });
const adj = new Map();
for(const e of edges){const a=keyOf.get(e.aTileId),b=keyOf.get(e.bTileId); if(!a||!b||a===b)continue; if(!adj.has(a))adj.set(a,new Set()); if(!adj.has(b))adj.set(b,new Set()); adj.get(a).add(b); adj.get(b).add(a);}
const start="region-4003", goal="region-4662";
const prev=new Map([[start,null]]); let q=[start];
while(q.length){const n=q.shift(); if(n===goal)break; for(const m of adj.get(n)??[]){if(!prev.has(m)){prev.set(m,n);q.push(m);}}}
let path=[]; for(let k=goal;k;k=prev.get(k))path.unshift(k);
console.log(JSON.stringify({path,edges:path.length-1},null,2));
await prisma.$disconnect();
