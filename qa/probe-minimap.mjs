// QA-only probe: verify the minimap click -> pan mapping and the drag fallback.
import { connectPage, loginIfNeeded } from "./cdp.mjs";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const page = await connectPage();
try {
  await loginIfNeeded(page, "phase291browser@example.com", "Phase281!qa");
  await page.setViewport(1264, 805);
  await sleep(500);
  await page.evaluate("location.reload()");
  await page.waitFor(`location.pathname==='/map' && !!document.querySelector('[data-testid="scout-marker"]')`, 25000);
  await sleep(1200);
  const clickAria = async (label) =>
    page.evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===${JSON.stringify(label)});if(b&&!b.disabled)b.click();return !!b;})()`);
  for (let i = 0; i < 4; i++) {
    await clickAria("Zoom in");
    await sleep(300);
  }
  const before = JSON.parse(await page.evaluate(`(()=>{
    const el=document.querySelector('[data-testid="scout-marker"]');
    const m=el.getScreenCTM();
    const wrap=document.querySelector('svg[aria-label="World map"]').parentElement;
    const r=wrap.getBoundingClientRect();
    const t=el.getAttribute('transform');
    const tm=/translate\\(([-\\d.eE]+)[ ,]+([-\\d.eE]+)\\)/.exec(t);
    const mm=document.querySelector('svg[aria-label="Minimap"]');
    const ctm=mm.getScreenCTM();
    const pt=mm.createSVGPoint(); pt.x=+tm[1]; pt.y=+tm[2];
    const loc=pt.matrixTransform(ctm);
    const q=mm.getBoundingClientRect();
    return JSON.stringify({
      map: window.__mapB,
      marker: { ctm:{e:m.e,f:m.f}, world:{x:+tm[1],y:+tm[2]} },
      wrap: {x:r.x,y:r.y,w:r.width,h:r.height,cx:r.x+r.width/2,cy:r.y+r.height/2},
      minimap: { ctm:{a:ctm.a,b:ctm.b,c:ctm.c,d:ctm.d,e:ctm.e,f:ctm.f}, rect:{x:q.x,y:q.y,w:q.width,h:q.height}, click:{x:loc.x,y:loc.y} },
    });
  })()`));
  console.log("BEFORE", JSON.stringify(before, null, 2));

  await page.click(before.minimap.click.x, before.minimap.click.y);
  await sleep(500);
  const after = JSON.parse(await page.evaluate(`(()=>{
    const el=document.querySelector('[data-testid="scout-marker"]');
    const m=el.getScreenCTM();
    return JSON.stringify({ map: window.__mapB, anchor:{x:m.e,y:m.f} });
  })()`));
  console.log("AFTER", JSON.stringify(after, null, 2));

  // Try a manual drag at the container centre, exactly like the QA fallback.
  const cx = before.wrap.cx, cy = before.wrap.cy;
  const from = { x: cx, y: cy }, to = { x: cx, y: cy + 180 };
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: from.x, y: from.y, button: "none" });
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: from.x, y: from.y, button: "left", buttons: 1, clickCount: 1 });
  for (let i = 1; i <= 14; i++) {
    const t = i / 14;
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, button: "left", buttons: 1 });
    await sleep(8);
  }
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: to.x, y: to.y, button: "left", buttons: 0, clickCount: 1 });
  await sleep(400);
  const dragged = JSON.parse(await page.evaluate(`(()=>{
    const el=document.querySelector('[data-testid="scout-marker"]');
    const m=el.getScreenCTM();
    return JSON.stringify({ map: window.__mapB, anchor:{x:m.e,y:m.f} });
  })()`));
  console.log("DRAGGED", JSON.stringify(dragged, null, 2));
} finally {
  page.close();
}
