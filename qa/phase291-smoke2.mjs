import { connectPage } from "./cdp.mjs";
const page = await connectPage();
console.log("connected");
const raw = await page.evaluate(`(() => {
  const rect = (el) => { const r = el.getBoundingClientRect(); return { x:+r.x.toFixed(2), y:+r.y.toFixed(2), w:+r.width.toFixed(2), h:+r.height.toFixed(2) }; };
  const svg = document.querySelector('svg[aria-label="World map"]');
  const mB = window.__mapB || null;
  const ctm = svg.getScreenCTM();
  return JSON.stringify({ z:mB.zoom, c:[ctm.a,ctm.d], r:rect(svg.parentElement) });
})()`);
console.log("raw", raw);
await page.close();
