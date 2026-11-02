// QA-only temporary probe: how the map reacts to CDP viewport changes.
import { connectPage, loginIfNeeded } from "./cdp.mjs";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const page = await connectPage();
const snap = async (tag) => {
  const s = JSON.parse(await page.evaluate(`(()=>{
    const mb = window.__mapB || {};
    const mapSvg = document.querySelector('svg[aria-label="World map"]');
    const c = mapSvg ? mapSvg.parentElement.getBoundingClientRect() : null;
    const ov = document.querySelector('[data-testid="unit-motion-overlay"]');
    return JSON.stringify({
      tag: ${JSON.stringify(tag)},
      inner: [innerWidth, innerHeight],
      size: mb.size, zoom: mb.zoom, fitZoom: mb.fitZoom, markerScale: mb.markerScale,
      viewBox: mb.viewBox,
      container: c ? [ +c.width.toFixed(1), +c.height.toFixed(1) ] : null,
      overlayViewBox: ov ? ov.getAttribute('viewBox') : null,
      overlayRect: ov ? [ +ov.getBoundingClientRect().width.toFixed(1), +ov.getBoundingClientRect().height.toFixed(1) ] : null,
      mapRect: mapSvg ? [ +mapSvg.getBoundingClientRect().width.toFixed(1), +mapSvg.getBoundingClientRect().height.toFixed(1) ] : null,
    });
  })()`));
  console.log(JSON.stringify(s));
  return s;
};
try {
  await loginIfNeeded(page, "phase291browser@example.com", "Phase281!qa");
  await page.setViewport(1264, 805);
  await sleep(800);
  await page.evaluate("location.reload()");
  await page.waitFor(`location.pathname==='/map' && !!document.querySelector('svg[aria-label="World map"]')`, 25000);
  await sleep(1500);
  await snap("initial");
  await page.setViewport(1600, 900);
  await sleep(300);
  await page.evaluate("window.dispatchEvent(new Event('resize'))");
  for (let i = 0; i < 4; i++) { await sleep(300); await snap(`wide-${i}`); }
  await page.setViewport(1264, 805);
  await sleep(300);
  await page.evaluate("window.dispatchEvent(new Event('resize'))");
  for (let i = 0; i < 6; i++) { await sleep(300); await snap(`back-${i}`); }
} finally {
  page.close();
}
