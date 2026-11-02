import { connectPage } from "./cdp.mjs";
const page = await connectPage();
console.log("connected");
const t0 = Date.now();
const raw = await page.evaluate(`JSON.stringify({z:window.__mapB&&window.__mapB.zoom, svg:!!document.querySelector('svg[aria-label="World map"]'), n:document.querySelectorAll('[data-testid]').length})`);
console.log("ms", Date.now()-t0, raw);
await page.close();
