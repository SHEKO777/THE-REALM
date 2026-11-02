// QA-only reproduction: army "Return to Kingdom" baseline behavior.
// Selects the QA host, issues the real UI command, then samples the real
// overlay marker + authoritative /api/attacks state over the whole march.
import { connectPage } from "./cdp.mjs";

const page = await connectPage();
await page.send("Page.bringToFront");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = { samples: [] };

const army = await page.evaluate(`(()=>{const el=document.querySelector('[data-testid="stationary-army"]');if(!el)return null;const r=el.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height};})()`);
if (!army) throw new Error("no stationary army");
await page.click(army.x + army.w / 2, army.y + army.h / 2 - 6);
await sleep(500);
const panel = await page.evaluate(`(()=>{const els=[...document.querySelectorAll('main div')].filter(d=>d.innerText&&d.innerText.startsWith('Your army'));const el=els.sort((a,b)=>a.innerText.length-b.innerText.length)[0];return el?el.innerText:null;})()`);
out.panel = panel;
out.buttons = await page.evaluate(`JSON.stringify([...document.querySelectorAll('main button')].map(b=>({text:b.innerText.trim(),disabled:b.disabled})))`);
await page.screenshot("qa/evidence-phase291/10-army-panel-baseline.png");

const clicked = await page.evaluate(`(()=>{const b=[...document.querySelectorAll('main button')].find(b=>/Return to Kingdom/i.test(b.innerText));if(!b)return false;b.click();return true;})()`);
out.clicked = clicked;
if (!clicked) throw new Error("return button not found");

async function sample(tag) {
  const raw = await page.evaluate(`(async () => {
    const b = window.__mapB || {};
    const st = [...document.querySelectorAll('[data-testid="stationary-army"]')].map(el=>{const r=el.getBoundingClientRect();return {x:+r.x.toFixed(1),y:+r.y.toFixed(1),w:+r.width.toFixed(1),h:+r.height.toFixed(1),region:el.getAttribute('data-region-key'),sel:el.getAttribute('data-selected')};});
    const mv = [...document.querySelectorAll('[data-testid="moving-army"]')].map(el=>{const r=el.getBoundingClientRect();return {x:+r.x.toFixed(1),y:+r.y.toFixed(1),w:+r.width.toFixed(1),h:+r.height.toFixed(1),region:el.getAttribute('data-region-key'),kind:el.getAttribute('data-kind'),marching:el.getAttribute('data-marching'),formationW:el.getAttribute('data-formation-width'),formationH:el.getAttribute('data-formation-height')};});
    const res = await fetch('/api/attacks',{credentials:'include'});
    const j = await res.json();
    const attacks = (j.data?.attacks ?? j.data ?? []).map(a=>({id:a.id,kind:a.kind,status:a.status,from:a.fromRegion,to:a.toRegion,path:a.path,departsAt:a.departsAt,arrivesAt:a.arrivesAt,units:a.units}));
    return JSON.stringify({t:Date.now(),marches:b.marches,movingArmies:b.movingArmies,armies:b.armies,selectedUnit:b.selectedUnit,stationary:st,moving:mv,attacks});
  })()`);
  const s = JSON.parse(raw);
  s.tag = tag;
  out.samples.push(s);
  console.log(tag, JSON.stringify({marches:s.marches,moving:s.moving.length,stationary:s.stationary.length,attack:s.attacks.map(a=>({k:a.kind,s:a.status,from:a.from,to:a.to,departs:a.departsAt,arrives:a.arrivesAt,route:a.path}))}));
}

await sample("t0");
await sleep(700);
await sample("t0.7s");
await page.screenshot("qa/evidence-phase291/11-army-return-start.png");
await sleep(2300);
await sample("t3s");
await page.screenshot("qa/evidence-phase291/12-army-return-3s.png");
await sleep(5000);
await sample("t8s");
await page.screenshot("qa/evidence-phase291/13-army-return-8s.png");
await sleep(22000);
await sample("t30s");
await page.screenshot("qa/evidence-phase291/14-army-return-30s.png");
await sleep(6000);
await sample("t36s");
await page.screenshot("qa/evidence-phase291/15-army-return-36s.png");

console.log("RESULT " + JSON.stringify(out, null, 2));
await page.close();
