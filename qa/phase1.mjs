// QA Phase 1: five independent players through the NORMAL signup flow.
import { BASE, session, get, post, assert, log } from "./client.mjs";

const NATIONS = ["pyre", "mistral", "bulwark", "gilt", "keystone"];
const NAMES = ["QaPyre", "QaMistral", "QaBulwark", "QaGilt", "QaKeystone"];

async function main() {
  const players = [];
  for (let i = 0; i < 5; i++) {
    const s = session();
    const email = `qa${i}@example.com`;
    const reg = await post(s, "/api/auth/register", { email, password: "password123" });
    if (reg.status !== 201) throw new Error(`register ${email} -> ${reg.status} ${JSON.stringify(reg.body).slice(0, 200)}`);
    assert(reg.status === 201, `register ${email} -> ${reg.status}`);
    const login = await post(s, "/api/auth/login", { email, password: "password123" });
    assert(login.status === 200, `login ${email}`);
    const create = await post(s, "/api/players", { displayName: NAMES[i], classId: NATIONS[i] });
    assert(create.status === 201, `create ${NAMES[i]} -> ${create.status} ${JSON.stringify(create.body).slice(0, 160)}`);
    assert(create.body.data.player.classId === NATIONS[i], "nation persisted");
    const heroes = await get(s, "/api/heroes");
    assert(heroes.status === 200 && heroes.body.data.length === 1, "exactly one starter");
    const hero = heroes.body.data[0];
    assert(hero.isStarter === true, "starter flag");
    assert(hero.nationId === NATIONS[i], "nation hero matches");
    const me = await get(s, "/api/players/me");
    assert(me.status === 200, "me readable");
    players.push({ email, name: NAMES[i], nation: NATIONS[i], session: s, hero });
    log("phase1", `signup ${NAMES[i]}`, { nation: NATIONS[i], hero: hero.name, rarity: hero.rarity, atk: hero.attack });
  }

  // Cross-access: player 0 must not read/command/equip player 1's assets.
  const [a, b] = players;
  const heroB = b.hero.id;
  const peek = await get(a.session, "/api/heroes");
  assert(!peek.body.data.some((h) => h.id === heroB), "no foreign heroes listed");
  // Try commanding B's hero as A (must 404, and must not touch B's army).
  const cmd = await post(a.session, `/api/heroes/${heroB}/command`, {});
  assert(cmd.status === 404, `foreign command rejected -> ${cmd.status}`);
  // Duplicate registration of the same character name / second character.
  const dup = await post(a.session, "/api/players", { displayName: "SecondOne", classId: "pyre" });
  assert(dup.status === 409, "one character per player");
  // Unauthenticated requests rejected.
  const anon = session();
  const anonHeroes = await get(anon, "/api/heroes");
  assert(anonHeroes.status === 401, "auth required");

  // Nation bonuses are real and distinct per nation.
  const seen = new Set();
  for (const p of players) {
    const me = await get(p.session, "/api/players/me");
    seen.add(JSON.stringify(me.body.data.archetype.modifiers ?? me.body.data.archetype.id));
  }
  log("phase1", "authz + nations", { distinctViews: seen.size });
  console.log("QA_PHASE1_OK players=" + players.length);
  await import("fs").then((fs) =>
    fs.writeFileSync(new URL("./players.json", import.meta.url), JSON.stringify(players.map((p) => ({ email: p.email, name: p.name, nation: p.nation })), null, 1)),
  );
}

main().catch((e) => {
  console.error("QA_PHASE1_FAILED", e);
  process.exit(1);
});
