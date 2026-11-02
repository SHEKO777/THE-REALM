// QA-only browser probe: viewport/aspect coverage, marker sizes, selection
// panels. Uses the visible CDP Chrome already logged into the isolated QA app.
import { connectPage } from "./cdp.mjs";

const page = await connectPage();
const out = {};

async function measure(label) {
  console.log("measure", label);
  const raw = await page.evaluate(`(() => {
    const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x:+r.x.toFixed(2), y:+r.y.toFixed(2), w:+r.width.toFixed(2), h:+r.height.toFixed(2) }; };
    const svg = document.querySelector('svg[aria-label="World map"]');
    const container = svg ? svg.parentElement : null;
    const mB = window.__mapB || null;
    const ctm = svg ? svg.getScreenCTM() : null;
    const pt = (x, y) => ctm ? ({ x:+(ctm.a*x + ctm.c*y + ctm.e).toFixed(2), y:+(ctm.b*x + ctm.d*y + ctm.f).toFixed(2) }) : null;
    const wb = mB ? mB.worldBounds : null;
    const ws = mB ? mB.worldSize : null;
    const worldRect = wb && ws ? { tl: pt(0, wb.minY), br: pt(ws.w, wb.maxY) } : null;
    const cr = container ? container.getBoundingClientRect() : null;
    const boxes = {};
    for (const sel of ['stationary-army','moving-army','scout-marker']) {
      boxes[sel] = [...document.querySelectorAll('[data-testid="'+sel+'"]')].map(el => ({
        rect: rect(el),
        attrs: Object.fromEntries([...el.attributes].filter(a => a.name.startsWith('data-')).map(a => [a.name, a.value])),
      }));
    }
    return JSON.stringify({
      window: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio },
      container: rect(container),
      viewBox: svg ? svg.getAttribute('viewBox') : null,
      svgScale: ctm ? { a:+ctm.a.toFixed(6), d:+ctm.d.toFixed(6) } : null,
      mapB: mB ? { zoom:+mB.zoom.toFixed(4), fitZoom:+mB.fitZoom.toFixed(4), size: mB.size, viewBox: mB.viewBox, pan: mB.pan, selectedUnit: mB.selectedUnit, armies: mB.armies, marches: mB.marches, scoutStatus: mB.scoutStatus, scoutRegion: mB.scoutRegion } : null,
      worldRect,
      coverage: worldRect && cr ? {
        w: +(((worldRect.br.x-worldRect.tl.x)/cr.width)*100).toFixed(1),
        h: +(((worldRect.br.y-worldRect.tl.y)/cr.height)*100).toFixed(1),
        leftSeaPx: +((worldRect.tl.x-cr.left)).toFixed(1),
        rightSeaPx: +((cr.right-worldRect.br.x)).toFixed(1),
        topSeaPx: +((worldRect.tl.y-cr.top)).toFixed(1),
        bottomSeaPx: +((cr.bottom-worldRect.br.y)).toFixed(1),
      } : null,
      boxes,
    });
  })()`);
  out[label] = JSON.parse(raw);
  return out[label];
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function clickAt(x, y) {
  await page.click(x, y);
  await sleep(450);
}

async function clickButton(aria) {
  const p = await page.evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===${JSON.stringify(aria)});if(!b)return null;const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,disabled:b.disabled};})()`);
  if (!p) throw new Error("button not found: " + aria);
  if (p.disabled) return false;
  await clickAt(p.x, p.y);
  return true;
}

// Fit baseline
const fit = await measure("fit");
await page.screenshot("qa/evidence-phase291/02-fit-1264x805.png");

// selection panel texts
await clickAt(fit.boxes["scout-marker"][0].rect.x + fit.boxes["scout-marker"][0].rect.w / 2, fit.boxes["scout-marker"][0].rect.y + fit.boxes["scout-marker"][0].rect.h / 2 - 6);
out.scoutPanel = (await page.evaluate(`document.body.innerText`)).split("\n").filter((l) => l.trim()).slice(-40);
await page.screenshot("qa/evidence-phase291/03-scout-selected-fit.png");

const st = await measure("afterSelectScout");
await clickAt(st.boxes["stationary-army"][0].rect.x + st.boxes["stationary-army"][0].rect.w / 2, st.boxes["stationary-army"][0].rect.y + st.boxes["stationary-army"][0].rect.h / 2 - 6);
out.armyPanel = (await page.evaluate(`document.body.innerText`)).split("\n").filter((l) => l.trim()).slice(-40);
await page.screenshot("qa/evidence-phase291/04-army-selected-fit.png");

// clear selection by pressing empty sea (top-left of map)
await clickAt(300, 100);

// Zoom ladder: fit -> ~5.3x -> ~12x -> 40x
for (let i = 0; i < 4; i++) await clickButton("Zoom in");
await measure("zoom_4_steps");
await page.screenshot("qa/evidence-phase291/05-zoom-intermediate.png");
for (let i = 0; i < 5; i++) await clickButton("Zoom in");
await measure("zoom_max");
await page.screenshot("qa/evidence-phase291/06-zoom-max.png");
await clickButton("Reset zoom");
await sleep(300);

// Aspect ratios
const matrix = [
  ["wide_1600x900", 1600, 900],
  ["tall_900x1000", 900, 1000],
  ["ultrawide_2200x900", 2200, 900],
  ["square_1000x1000", 1000, 1000],
];
for (const [name, w, h] of matrix) {
  await page.setViewport(w, h);
  await sleep(650);
  await measure(name);
  await page.screenshot(`qa/evidence-phase291/07-${name}.png`);
}
await page.setViewport(1264, 805);
await sleep(650);
await measure("back_to_1264x805");
await page.screenshot("qa/evidence-phase291/08-back-1264.png");

console.log(JSON.stringify(out, null, 2));
await page.close();
