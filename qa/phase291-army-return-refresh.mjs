// QA-only reproduction: does an army return survive refresh / resize / pan
// without teleporting? Uses the real UI command and samples the DOM overlay.
import { connectPage } from "./cdp.mjs";

const page = await connectPage();
await page.send("Page.bringToFront");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = { samples: [] };

async function sample(tag) {
  const raw = await page.evaluate(`(async () => {
    const b = window.__mapB || {};
    const st = [...document.querySelectorAll('[data-testid="stationary-army"]')].map(el=>{const r=el.getBoundingClientRect();return {x:+r.x.toFixed(1),y:+r.y.toFixed(1),region:el.getAttribute('data-region-key'),sel:el.getAttribute('data-selected')};});
    const mv = [...document.querySelectorAll('[data-testid="moving-army"]')].map(el=>{const r=el.getBoundingClientRect();return {x:+r.x.toFixed(1),y:+r.y.toFixed(1),region:el.getAttribute('data-region-key'),marching:el.getAttribute('data-marching')};});
    const atk = await (await fetch('/api/attacks',{credentials:'include'})).json();
    const rm = await (await fetch('/api/world/regionmap',{credentials:'include'})).json();
    const armies = rm.data?.armies ?? [];
    return JSON.stringify({t:Date.now(),path:location.pathname,marches:b.marches,armies:b.armies,moving:mv,stationary:st,
      attacks:(atk.data?.attacks??atk.data??[]).map(a=>({s:a.status,k:a.kind,from:a.fromRegion,to:a.toRegion,d:a.departsAt,a:a.arrivesAt})),
      ownArmy:armies.filter(a=>a.mine||a.playerId===b.myPlayerId).map(a=>({id:a.id,region:a.regionKey,strength:a.strength}))});
  })()`);
  const s = JSON.parse(raw); s.tag = tag; out.samples.push(s);
  console.log(tag, JSON.stringify({marches:s.marches,moving:s.moving,stationary:s.stationary,attacks:s.attacks,ownArmy:s.ownArmy}));
}

const army = await page.evaluate(`(()=>{const el=document.querySelector('[data-testid="stationary-army"]');if(!el)return null;const r=el.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height};})()`);
if (!army) throw new Error("no stationary army to select");
await page.click(army.x + army.w / 2, army.y + army.h / 2 - 6);
await sleep(400);
await page.evaluate(`(()=>{const b=[...document.querySelectorAll('main button')].find(b=>/Return to Kingdom/i.test(b.innerText));if(!b)return false;b.click();return true;})()`);
await sleep(1200);
await sample("launched_1.2s");

// Pan while returning: drag the map ~120 px right/down, then back.
await page.evaluate(`(()=>{const el=document.querySelector('svg[aria-label="World map"]').parentElement;const r=el.getBoundingClientRect();return JSON.stringify({x:r.x,y:r.y,w:r.width,h:r.height});})()`).then(async (raw) => {
  const r = JSON.parse(raw);
  const x = r.x + r.w * 0.62, y = r.y + r.h * 0.35;
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  for (let i = 1; i <= 6; i++) {
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x + i * 20, y: y + i * 10, button: "left", buttons: 1 });
    await sleep(30);
  }
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x + 120, y: y + 60, button: "left", clickCount: 1 });
});
await sleep(500);
await sample("afterPan");
await page.evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')==='Reset zoom');if(b){b.click();return true;}return false;})()`);
await sleep(500);

// Resize mid-march and measure.
await page.setViewport(1600, 900);
await sleep(700);
await sample("afterResize1600");
await page.screenshot("qa/evidence-phase291/16-return-resized.png");
await page.setViewport(1264, 805);
await sleep(700);
await sample("afterResizeBack");

// Reload mid-march.
await page.evaluate("location.reload()");
await page.waitFor("!!window.__mapB", 20000);
await page.waitFor("document.querySelector('[data-testid=\\\"moving-army\\\"]') || document.querySelector('[data-testid=\\\"stationary-army\\\"]')", 20000).catch(() => {});
await sleep(900);
await sample("afterReload");
await page.screenshot("qa/evidence-phase291/17-return-after-reload.png");
await sleep(1500);
await sample("afterReload_2.4s");

// Wait for arrival.
await page.waitFor("!document.querySelector('[data-testid=\\\"moving-army\\\"]')", 40000).catch(() => {});
await sleep(1500);
await sample("afterArrival");

const db = await page.evaluate(`(async()=>{const r=await fetch('/api/army',{credentials:'include'});const j=await r.json();return JSON.stringify(j.data??j);})()`);
out.armyApi = JSON.parse(db);

console.log("RESULT " + JSON.stringify(out, null, 2));
await page.close();
