// QA-only probe for the army/scout marker zoom-scaling investigation.
// Uses the visible CDP Chrome already logged into the isolated QA app.
import { connectPage, loginIfNeeded } from "./cdp.mjs";

const page = await connectPage();
await loginIfNeeded(page, "phase291browser@example.com", "Phase281!qa");
await new Promise((r) => setTimeout(r, 1200));

async function clickAria(label) {
  const p = await page.evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===${JSON.stringify(label)});if(!b)return null;const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,disabled:!!b.disabled};})()`);
  if (!p) throw new Error("missing aria " + label);
  if (!p.disabled) await page.click(p.x, p.y);
  await new Promise((r) => setTimeout(r, 300));
  return p;
}

await clickAria("Reset zoom");
await new Promise((r) => setTimeout(r, 700));

const info = await page.evaluate(`(() => {
  const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x:+r.x.toFixed(2), y:+r.y.toFixed(2), w:+r.width.toFixed(2), h:+r.height.toFixed(2) }; };
  const mb = window.__mapB || {};
  const scout = document.querySelector('[data-testid="scout-marker"]');
  return JSON.stringify({
    url: location.href,
    viewport: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio },
    map: { zoom: mb.zoom, fitZoom: mb.fitZoom, viewBox: mb.viewBox, size: mb.size, selectedUnit: mb.selectedUnit },
    scout: scout ? rect(scout) : null,
    scoutRegion: scout ? scout.getAttribute('data-region-key') : null,
    army: rect(document.querySelector('[data-testid="stationary-army"]')),
    moving: rect(document.querySelector('[data-testid="moving-army"]')),
    overlay: !!document.querySelector('[data-testid="unit-motion-overlay"]'),
    mapSvg: !!document.querySelector('svg[aria-label="World map"]'),
    bodyStart: document.body.innerText.split('\\n').filter((l) => l.trim()).slice(0, 20),
  });
})()`);
console.log(info);
const api = await page.evaluate(`fetch('/api/world/scout',{credentials:'include'}).then(r=>r.json()).then(j=>JSON.stringify(j.data))`);
console.log("SCOUT_API", api);
await page.screenshot("qa/evidence-marker-zoom/00-probe-fit.png");
page.close();
