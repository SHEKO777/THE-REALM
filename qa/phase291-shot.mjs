import { connectPage } from "./cdp.mjs";
const page = await connectPage();
console.log("connected");
await page.send("Page.bringToFront");
console.log("front");
const p = page.screenshot("qa/evidence-phase291/09-shot-test.png");
const t = new Promise((_,rej)=>setTimeout(()=>rej(new Error("timeout")),10000));
try { console.log("saved", await Promise.race([p,t])); } catch(e){ console.log("ERR", e.message); }
await page.close();
