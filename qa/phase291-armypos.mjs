import { connectPage } from "./cdp.mjs";
const page = await connectPage();
await page.send("Page.bringToFront");
const panel = await page.evaluate(`(() => {
  const armies=[...document.querySelectorAll('[data-testid="stationary-army"]')];
  const el=armies[0]; const r=el&&el.getBoundingClientRect();
  return JSON.stringify({army: r&&{x:r.x,y:r.y,w:r.width,h:r.height}});
})()`);
console.log(panel);
