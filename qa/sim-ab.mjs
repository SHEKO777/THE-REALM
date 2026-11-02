// QA Scenario A+B: early game + mid-game expansion for all five players.
import { PrismaClient } from "@prisma/client";
import { session, get, post, assert, log } from "./client.mjs";
import fs from "fs";

const players = JSON.parse(fs.readFileSync(new URL("./sessions.json", import.meta.url)));
const prisma = new PrismaClient();
for (const p of players) p.s = session(p.sessionToken);

const hire = (p, path, body) => post(p.s, path, body);

async function main() {
  // A1: snapshot initial state for all five.
  for (const p of players) {
    const me = await get(p.s, "/api/players/me");
    assert(me.status === 200, `${p.name} me`);
    const heroes = await get(p.s, "/api/heroes");
    assert(heroes.body.data.length === 1 && heroes.body.data[0].isStarter, `${p.name} one starter`);
    const inv = await get(p.s, "/api/items");
    assert(inv.status === 200, `${p.name} inventory`);
    const army = await get(p.s, "/api/army");
    assert(army.status === 200, `${p.name} army view`);
    const econ = await get(p.s, "/api/economy");
    assert(econ.status === 200, `${p.name} economy`);
    log("A", `initial ${p.name}`, {
      nation: p.nation, capital: p.capital, hero: p.hero,
      gold: econ.body.data?.gold ?? econ.body.data?.resources?.gold,
      armyUnits: (army.body.data?.units ?? []).map((u) => `${u.type}x${u.count}`).join(",") || "none",
    });
  }

  // A2: craft gear (sword+shield+2 bows each), equip, commander, recruit.
  for (const p of players) {
    if (p.name === "QaPyre") console.log("JAR:", JSON.stringify(p.s.cookies).slice(0, 160));
    for (const item of ["iron_sword", "iron_shield", "oak_bow", "oak_bow"]) {
      const c = await hire(p, "/api/items/craft", { itemId: item });
      if (c.status !== 201) throw new Error(`CRAFT ${p.name} ${item} -> ${c.status} ${JSON.stringify(c.body).slice(0, 200)}`);
      assert(c.status === 201, `${p.name} craft ${item} -> ${c.status}`);
    }
    const inv = (await get(p.s, "/api/items")).body.data;
    const byItem = (id) => inv.filter((i) => i.itemId === id).map((i) => i.id);
    const heroId = (await get(p.s, "/api/heroes")).body.data[0].id;
    p.heroId = heroId;
    const e1 = await post(p.s, `/api/items/${byItem("iron_sword")[0]}/equip`, { heroId });
    assert(e1.status === 200, `${p.name} equip sword to hero`);
    const e2 = await post(p.s, `/api/items/${byItem("iron_shield")[0]}/equip`, { heroId });
    assert(e2.status === 200, `${p.name} equip shield to hero`);
    const rec = await hire(p, "/api/army/recruit", { type: "militia", count: 10 });
    assert(rec.status === 201, `${p.name} recruit -> ${rec.status}`);
    const rec2 = await hire(p, "/api/army/recruit", { type: "archer", count: 5 });
    assert(rec2.status === 201, `${p.name} recruit archers -> ${rec2.status}`);
    const cmd = await post(p.s, `/api/heroes/${heroId}/command`, {});
    assert(cmd.status === 200, `${p.name} take command -> ${cmd.status}`);
    log("B", `${p.name} geared+commanding`, { sword: true, shield: true, militia: 10, archers: 5 });
  }

  // B1: scouts near home for everyone (fast-forwarded), read reports.
  for (const p of players) {
    const target = { x: Math.min(127, p.capital.x + 3), y: p.capital.y };
    const launch = await post(p.s, "/api/scout", target);
    assert(launch.status === 201, `${p.name} scout launch`);
    p.scoutId = launch.body.data.id;
  }
  await prisma.scoutMission.updateMany({ data: { arrivesAt: new Date(Date.now() - 1000) } });
  await new Promise((r) => setTimeout(r, 14000)); // let the 10s sweep resolve
  for (const p of players) {
    const list = await get(p.s, "/api/scout");
    const m = list.body.data.find((x) => x.id === p.scoutId);
    assert(m && m.status === "COMPLETE", `${p.name} report ready`);
    assert(m.result && m.result.exploredTiles > 0, `${p.name} discoveries`);
    log("B", `${p.name} scout report`, { danger: m.result.target.difficulty.band, explored: m.result.exploredTiles, hosts: m.result.armiesSighted.length });
  }
  console.log("QA_SIM_AB_OK");
  await prisma.$disconnect();
}
main().catch(async (e) => { console.error("QA_SIM_AB_FAILED", e); await prisma.$disconnect(); process.exit(1); });
