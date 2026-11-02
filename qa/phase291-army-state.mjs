import { connectPage } from "./cdp.mjs";
const page = await connectPage();
const out = await page.evaluate(`(async()=>{
  const [army, attacks, map] = await Promise.all([
    fetch('/api/army',{credentials:'include'}).then(r=>r.json()),
    fetch('/api/attacks',{credentials:'include'}).then(r=>r.json()),
    fetch('/api/world/regionmap',{credentials:'include'}).then(r=>r.json()),
  ]);
  return {army:army.data, attacks:attacks.data, armies:map.data?.armies, regions:map.data?.regions?.filter(r=>r.mine).map(r=>({regionKey:r.regionKey,capital:r.isCapital,region:r.region}))};
})()`);
console.log(JSON.stringify(out, null, 2));
await page.close();
