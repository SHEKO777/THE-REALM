// QA-only fixture state probe for the marker zoom QA run.
import { connectPage, loginIfNeeded } from "./cdp.mjs";

const page = await connectPage();
await loginIfNeeded(page, "phase291browser@example.com", "Phase281!qa");
await new Promise((r) => setTimeout(r, 800));
const out = await page.evaluate(`(async()=>{
  const [s,m,a] = await Promise.all([
    fetch('/api/world/scout',{credentials:'include'}).then(r=>r.json()),
    fetch('/api/world/regionmap',{credentials:'include'}).then(r=>r.json()),
    fetch('/api/attacks',{credentials:'include'}).then(r=>r.json()),
  ]);
  return JSON.stringify({
    url: location.href,
    scout: s.data?.scout,
    mission: s.data?.mission ? {id:s.data.mission.id,status:s.data.mission.status,targetRegionKey:s.data.mission.targetRegionKey,departsAt:s.data.mission.departsAt,arrivesAt:s.data.mission.arrivesAt} : null,
    candidates: (s.data?.candidates||[]).map(c=>({targetRegionKey:c.targetRegionKey,steps:c.steps})),
    armies: m.data?.armies,
    myPlayerId: m.data?.myPlayerId,
    attacks: (a.data||[]).map(x=>({id:x.id,status:x.status,toRegion:x.toRegion,arrivesAt:x.arrivesAt})),
  });
})()`);
console.log(out);
await page.close();
