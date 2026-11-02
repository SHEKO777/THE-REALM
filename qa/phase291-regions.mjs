import { connectPage } from "./cdp.mjs";
const page = await connectPage();
const raw = await page.evaluate(`(() => {
  const all=[...document.querySelectorAll('[data-region-key]')];
  const sample=all.slice(0,5).map(e=>({tag:e.tagName,id:e.id,attrs:[...e.attributes].map(a=>a.name+'='+a.value).slice(0,6)}));
  const keys=['region-4003','region-4212','region-5872','region-5914','region-7099','region-4662'];
  const out={};
  for(const k of keys){
    const els=all.filter(e=>e.getAttribute('data-region-key')===k);
    out[k]=els.map(e=>{const b=e.getBBox?e.getBBox():null;return {tag:e.tagName,id:e.id,bbox:b&&{x:+b.x.toFixed(1),y:+b.y.toFixed(1),w:+b.width.toFixed(1),h:+b.height.toFixed(1)}};});
  }
  return JSON.stringify({count:all.length,sample,owned:out,ctm:document.querySelector('svg[aria-label="World map"]').getScreenCTM().a});
})()`);
console.log(raw);
await page.close();
