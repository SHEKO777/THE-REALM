import { connectPage, loginIfNeeded } from "./cdp.mjs";

const page = await connectPage();
await loginIfNeeded(page, "phase291browser@example.com", "Phase281!qa");
console.log(await page.evaluate("JSON.stringify({url:location.href, title:document.title, viewport:[innerWidth,innerHeight], hasMap:!!document.querySelector('svg[aria-label=\"World map\"]')})"));
await page.screenshot("qa/evidence-phase291/00-map-loaded.png");
await page.close();
