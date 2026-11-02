// QA-only baseline probe for the recall/pathing/marker/viewport task.
// Connects to the visible CDP Chrome (port 9223) already logged into the
// isolated QA app (:5174) and dumps real geometry/state. Never imported by app.
import { connectPage } from "./cdp.mjs";

const page = await connectPage();

const expr = `(() => {
  const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x:+r.x.toFixed(2), y:+r.y.toFixed(2), w:+r.width.toFixed(2), h:+r.height.toFixed(2) }; };
  const svg = document.querySelector('svg[aria-label="World map"]');
  const container = svg ? svg.parentElement : null;
  const mB = window.__mapB || null;
  const ctm = svg ? svg.getScreenCTM() : null;
  const pt = (x, y) => ctm ? ({ x:+(ctm.a*x + ctm.c*y + ctm.e).toFixed(2), y:+(ctm.b*x + ctm.d*y + ctm.f).toFixed(2) }) : null;
  const wb = mB ? mB.worldBounds : null;
  const ws = mB ? mB.worldSize : null;
  const worldRect = wb && ws ? { tl: pt(0, wb.minY), br: pt(ws.w, wb.maxY) } : null;
  const boxes = {};
  for (const sel of ['stationary-army','moving-army','scout-marker']) {
    boxes[sel] = [...document.querySelectorAll('[data-testid="'+sel+'"]')].map(el => ({
      rect: rect(el),
      attrs: Object.fromEntries([...el.attributes].filter(a => a.name.startsWith('data-')).map(a => [a.name, a.value])),
    }));
  }
  const ctmScale = ctm ? { a: ctm.a, d: ctm.d } : null;
  return JSON.stringify({
    at: new Date().toISOString(),
    window: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio },
    scroll: { w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight },
    container: rect(container),
    svg: rect(svg),
    viewBox: svg ? svg.getAttribute('viewBox') : null,
    preserveAspectRatio: svg ? svg.getAttribute('preserveAspectRatio') : null,
    ctmScale,
    mapB: mB ? { zoom: mB.zoom, fitZoom: mB.fitZoom, size: mB.size, viewBox: mB.viewBox, pan: mB.pan, count: mB.count, discovered: mB.discovered, fogDetail: mB.fogDetail, armies: mB.armies, marches: mB.marches, scoutStatus: mB.scoutStatus, scoutRegion: mB.scoutRegion, scoutMission: mB.scoutMission, selectedUnit: mB.selectedUnit } : null,
    worldRect,
    worldCoverageOfContainer: worldRect && container ? {
      wFrac: +(((worldRect.br.x - worldRect.tl.x) / container.getBoundingClientRect().width).toFixed(3)),
      hFrac: +(((worldRect.br.y - worldRect.tl.y) / container.getBoundingClientRect().height).toFixed(3)),
    } : null,
    boxes,
    panels: [...document.querySelectorAll('main [class*="absolute"]')].slice(0, 30).map(el => ({ cls: String(el.className).slice(0,90), rect: rect(el), text: (el.innerText||'').slice(0,30).replace(/\\n/g,' | ') })),
  });
})()`;

const raw = await page.evaluate(expr);
console.log(raw);
try {
  await Promise.race([
    page.screenshot("qa/evidence-phase291/01-baseline-fit.png"),
    new Promise((_, reject) => setTimeout(() => reject(new Error("screenshot timeout")), 15000)),
  ]);
  console.log("screenshot saved");
} catch (e) {
  console.error("screenshot failed:", e.message);
}
await page.close();
