import { connectPage } from "./cdp.mjs";
const page = await connectPage();
const raw = await page.evaluate(`(() => {
  const keys=['region-4003','region-4212','region-5872','region-5914','region-7099','region-4662','region-6254'];
  const ctm=document.querySelector('svg[aria-label="World map"]').getScreenCTM();
  const out={};
  for(const k of keys){
    const el=document.getElementById(k)||document.querySelector('[data-region-key="'+k+'"]');
    let b=null,s=null;
    if(el&&el.getBBox){b=el.getBBox();s={x:ctm.a*(b.x+b.width/2)+ctm.e,y:ctm.d*(b.y+b.height/2)+ctm.f};}
    out[k]={found:!!el,tag:el&&el.tagName,id:el&&el.id,bbox:b&&{x:+b.x.toFixed(1),y:+b.y.toFixed(1),w:+b.width.toFixed(1),h:+b.height.toFixed(1)},screen:s&&{x:+s.x.toFixed(1),y:+s.y.toFixed(1)}};
  }
  return JSON.stringify(out);
})()`);
console.log(raw);
await page.close();
