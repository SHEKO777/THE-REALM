import { connectPage } from "./cdp.mjs";
const page = await connectPage();
await page.send("Page.bringToFront");
const raw = await page.evaluate(`(() => {
  const svg=document.querySelector('svg[aria-label="World map"]');
  const fog=svg.querySelector('[data-testid="fog-layer"], [data-testid="fog-silhouette"]');
  const paths=[...svg.querySelectorAll('path[data-region-key]')];
  const bb=(el)=>{try{const b=el.getBBox();return {x:+b.x.toFixed(1),y:+b.y.toFixed(1),w:+b.width.toFixed(1),h:+b.height.toFixed(1)};}catch(e){return null;}};
  const owned=['region-4003','region-4212','region-5872','region-5914','region-7099','region-4662'];
  const anchors={};
  for(const k of owned){const el=svg.querySelector('path[data-region-key="'+k+'"]');anchors[k]=el?bb(el):null;}
  const fogTestIds=[...svg.querySelectorAll('[data-testid]')].map(e=>e.getAttribute('data-testid')).filter((v,i,a)=>a.indexOf(v)===i);
  return JSON.stringify({fog:fog?bb(fog):null, regionLayer:bb(svg.querySelector('path[data-region-key]')?.parentElement), anchors, fogTestIds, world:window.__mapB.worldSize, bounds:window.__mapB.worldBounds});
})()`);
console.log(raw);
await page.close();
