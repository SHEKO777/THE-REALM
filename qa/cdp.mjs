// QA-only Chrome DevTools Protocol helper for the Phase 29 (recall/pathing/
// zoom/viewport) browser evidence. Talks to a locally started visible Chrome
// with --remote-debugging-port=9223. Never imported by the app.
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const PORT = Number(process.env.QA_CDP_PORT ?? 9223);

async function jsonList() {
  const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  if (!r.ok) throw new Error(`CDP list ${r.status}`);
  return r.json();
}

export async function connectPage(match = "localhost:5174") {
  const list = await jsonList();
  const target = list.find((t) => t.type === "page" && t.url.includes(match));
  if (!target) throw new Error(`no page matching ${match}; have ${list.map((t) => t.url).join(", ")}`);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(typeof ev.data === "string" ? ev.data : ev.data.toString());
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`${msg.error.message} (${JSON.stringify(msg.error.data ?? "")})`));
      else resolve(msg.result);
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const mid = ++id;
      pending.set(mid, { resolve, reject });
      ws.send(JSON.stringify({ id: mid, method, params }));
    });
  await send("Runtime.enable");
  await send("Page.enable");
  const evaluate = async (script) => {
    const r = await send("Runtime.evaluate", {
      expression: script,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + " " + (r.exceptionDetails.exception?.description ?? ""));
    return r.result?.value;
  };
  const waitFor = async (script, timeoutMs = 20000, intervalMs = 250) => {
    const start = Date.now();
    let last;
    while (Date.now() - start < timeoutMs) {
      try {
        last = await evaluate(script);
        if (last) return last;
      } catch (e) {
        last = String(e);
      }
      await new Promise((r) => setTimeout(r, intervalMs));
    }
    throw new Error(`waitFor timed out: ${script}; last=${JSON.stringify(last)}`);
  };
  const screenshot = async (rel) => {
    await send("Page.bringToFront");
    const r = await send("Page.captureScreenshot", { format: "png", fromSurface: true, captureBeyondViewport: false });
    const out = path.resolve(rel);
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, Buffer.from(r.data, "base64"));
    return out;
  };
  const setViewport = async (width, height, dsf = 1) => {
    await send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: dsf,
      mobile: false,
    });
  };
  const click = async (x, y) => {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none" });
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  };
  const close = () => ws.close();
  return { ws, send, evaluate, waitFor, screenshot, setViewport, click, close, target };
}

export async function loginIfNeeded(page, email, password) {
  const url = await page.evaluate("location.pathname");
  if (url === "/login") {
    await page.evaluate(`(()=>{
      const set=(el,v)=>{const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;s.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));};
      set(document.querySelector('input[type=email]'), ${JSON.stringify(email)});
      set(document.querySelector('input[type=password]'), ${JSON.stringify(password)});
      document.querySelector('form').requestSubmit();
      return 'submitted';
    })()`);
    await page.waitFor(`location.pathname !== '/login'`, 20000);
  }
  if ((await page.evaluate("location.pathname")) !== "/map") {
    await page.evaluate("location.assign('/map')");
    await page.waitFor(`location.pathname === '/map'`, 20000);
  }
  await page.waitFor(`!!document.querySelector('[data-testid="map-viewport"], svg[aria-label="World map"]')`, 20000);
}
