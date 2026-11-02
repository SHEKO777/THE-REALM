// QA-only: log in to the isolated QA app if needed and leave the world map
// open in the visible Chrome for the user. Not imported by the app.
import { connectPage, loginIfNeeded } from "./cdp.mjs";

const page = await connectPage();
await loginIfNeeded(page, "phase291browser@example.com", "Phase281!qa");
await new Promise((r) => setTimeout(r, 1500));
const reset = await page.evaluate(`(() => {
  const b = [...document.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === 'Reset zoom');
  if (!b) return 'no reset button';
  b.click();
  return 'reset clicked';
})()`);
await new Promise((r) => setTimeout(r, 800));
console.log("reset:", reset);
const info = await page.evaluate(`(() => {
  const svg = document.querySelector('svg[aria-label="World map"]');
  const text = document.body.innerText;
  return JSON.stringify({
    url: location.href,
    title: document.title,
    hasMap: !!svg,
    mapZoom: window.__mapB ? +window.__mapB.zoom.toFixed(4) : null,
    worldSize: window.__mapB ? window.__mapB.worldSize : null,
    regionCount: window.__mapB && window.__mapB.regions ? Object.keys(window.__mapB.regions).length : null,
    bodyStart: text.split("\\n").filter((l) => l.trim()).slice(0, 30),
  });
})()`);
console.log(info);
await page.screenshot("qa/evidence-phase291/61-game-open.png");
page.close();
