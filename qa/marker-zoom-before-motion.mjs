// QA-only pre-fix baseline for moving armies and returning scouts.
// Runs against the pre-change runtime files restored from the pre checkpoint,
// using the existing visible CDP Chrome and the isolated QA fixture. Measures
// the real rendered marker at every zoom step; no assertions, just evidence.
import { mkdirSync, writeFileSync } from "node:fs";
import { connectPage, loginIfNeeded } from "./cdp.mjs";

const OUT = "qa/evidence-marker-zoom";
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const result = { startedAt: new Date().toISOString(), states: {} };
const save = () => writeFileSync(`${OUT}/before-motion-zoom.json`, JSON.stringify(result, null, 2));
function log(state, data) {
  result.states[state] = data;
  console.log("STATE", state, JSON.stringify({
    zoom: data.map?.zoom,
    marker: data.marker?.rect,
    world: data.marker?.world,
  }));
  save();
}

const page = await connectPage();
try {
  await loginIfNeeded(page, "phase291browser@example.com", "Phase281!qa");
  await page.setViewport(1264, 805);
  await sleep(800);
  await page.evaluate("location.reload()");
  await page.waitFor(`location.pathname==='/map' && !!document.querySelector('svg[aria-label="World map"]')`, 25000);
  await sleep(1500);

  async function api(path) {
    return page.evaluate(`fetch(${JSON.stringify(path)},{credentials:'include'}).then(r=>r.json())`);
  }
  async function post(path, body) {
    return page.evaluate(`(async()=>{
      const c = await fetch('/api/auth/csrf',{credentials:'include'}).then(r=>r.json());
      const r = await fetch(${JSON.stringify(path)},{method:'POST',credentials:'include',headers:{'content-type':'application/json','x-csrf-token':c.data.csrfToken},body:JSON.stringify(${JSON.stringify(body)})});
      let b=null; try{b=await r.json()}catch{}
      return {status:r.status, body:b};
    })()`);
  }
  async function clickAria(label) {
    const p = await page.evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===${JSON.stringify(label)});if(!b)return null;const r=b.getBoundingClientRect();if(!b.disabled)b.click();return {x:r.x+r.width/2,y:r.y+r.height/2,disabled:!!b.disabled};})()`);
    if (!p) throw new Error("missing aria " + label);
    await sleep(260);
    return p;
  }
  async function zoomOutAll() {
    for (let i = 0; i < 20; i++) {
      const p = await page.evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')==='Zoom out');return b?{disabled:!!b.disabled}:null;})()`);
      if (!p || p.disabled) break;
      await clickAria("Zoom out");
    }
    await clickAria("Reset zoom");
    await sleep(500);
  }
  async function zoomInAll() {
    for (let i = 0; i < 20; i++) {
      const p = await page.evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')==='Zoom in');return b?{disabled:!!b.disabled}:null;})()`);
      if (!p || p.disabled) break;
      await clickAria("Zoom in");
    }
    await sleep(400);
  }
  async function freezeClock() {
    await page.evaluate(`(()=>{
      if (window.__qaFrozenNow) return;
      window.__qaRealNow = Date.now;
      window.__qaFrozenNow = Date.now();
      Date.now = () => window.__qaFrozenNow;
    })()`);
  }
  async function settleFrozenMarker(selector) {
    await clickAria("Zoom in");
    await clickAria("Reset zoom");
    await sleep(350);
    let prev = null;
    for (let i = 0; i < 12; i++) {
      await sleep(120);
      const m = await measure(selector);
      if (!m.marker) return null;
      const key = `${m.marker.world.x},${m.marker.world.y}`;
      if (key === prev) return m;
      prev = key;
    }
    return null;
  }
  async function measure(selector) {
    const raw = await page.evaluate(`(() => {
      const mb = window.__mapB || {};
      const el = document.querySelector(${JSON.stringify(selector)});
      const mapSvg = document.querySelector('svg[aria-label="World map"]');
      const ov = document.querySelector('[data-testid="unit-motion-overlay"]');
      const rect = (node) => { if (!node) return null; const r = node.getBoundingClientRect(); return { x:+r.x.toFixed(2), y:+r.y.toFixed(2), w:+r.width.toFixed(2), h:+r.height.toFixed(2), cx:+(r.x+r.width/2).toFixed(2), cy:+(r.y+r.height/2).toFixed(2) }; };
      const ctm = ov ? ov.getScreenCTM() : null;
      const mapScale = ctm ? Math.hypot(ctm.a, ctm.b) : null;
      const vb = (mb.viewBox || '0 0 0 0').split(/\\s+/).map(Number);
      const unitsPerPx = mb.size && mb.size.h > 0 ? vb[3] / mb.size.h : null;
      const container = mapSvg ? mapSvg.parentElement.getBoundingClientRect() : null;
      let marker = null;
      if (el) {
        const r = el.getBoundingClientRect();
        const m = el.getScreenCTM();
        const t = el.getAttribute('transform') || '';
        const tm = /translate\\(([-\\d.eE]+)[ ,]+([-\\d.eE]+)\\)/.exec(t);
        marker = {
          rect: rect(el),
          anchorScreen: m ? { x:+m.e.toFixed(2), y:+m.f.toFixed(2) } : null,
          world: tm ? { x:+Number(tm[1]).toFixed(3), y:+Number(tm[2]).toFixed(3) } : null,
          regionKey: el.getAttribute('data-region-key'),
          selected: el.getAttribute('data-selected'),
          marching: el.getAttribute('data-marching'),
          status: el.getAttribute('data-status'),
          moving: el.getAttribute('data-moving'),
          transform: t,
        };
      }
      return JSON.stringify({
        at: new Date().toISOString(),
        viewport: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio },
        map: { zoom: mb.zoom, fitZoom: mb.fitZoom, size: mb.size, viewBox: mb.viewBox, pan: mb.pan, selectedUnit: mb.selectedUnit },
        mapScale, unitsPerPx,
        container: container ? { x:+container.x.toFixed(2), y:+container.y.toFixed(2), w:+container.width.toFixed(2), h:+container.height.toFixed(2) } : null,
        marker,
      });
    })()`);
    return JSON.parse(raw);
  }
  async function centerMarker(selector) {
    const info = await page.evaluate(`(()=>{
      const el=document.querySelector(${JSON.stringify(selector)}); if(!el) return {ok:false,reason:'marker missing'};
      const t=el.getAttribute('transform')||'';
      const tm=/translate\\(([-\\d.eE]+)[ ,]+([-\\d.eE]+)\\)/.exec(t);
      if(!tm) return {ok:false,reason:'no translate'};
      const mm=document.querySelector('svg[aria-label="Minimap"]'); if(!mm) return {ok:false,reason:'no minimap'};
      const ctm=mm.getScreenCTM(); if(!ctm) return {ok:false,reason:'no minimap ctm'};
      const pt=mm.createSVGPoint(); pt.x=+tm[1]; pt.y=+tm[2];
      const loc=pt.matrixTransform(ctm);
      return {ok:true,x:+loc.x.toFixed(2),y:+loc.y.toFixed(2),world:{x:+tm[1],y:+tm[2]}};
    })()`);
    if (info?.ok) {
      await page.click(info.x, info.y);
      await sleep(400);
      const check = await page.evaluate(`(()=>{
        const el=document.querySelector(${JSON.stringify(selector)}); if(!el) return null;
        const m=el.getScreenCTM(); if(!m) return null;
        const wrap=document.querySelector('svg[aria-label="World map"]').parentElement; const r=wrap.getBoundingClientRect();
        const er=el.getBoundingClientRect();
        return {
          dx:r.x+r.width/2-m.e, dy:r.y+r.height/2-m.f,
          onScreen: er.right>r.left && er.left<r.right && er.bottom>r.top && er.top<r.bottom,
        };
      })()`);
      if (check?.onScreen) {
        return { ok:true, method:'minimap', world:info.world, dx:+check.dx.toFixed(2), dy:+check.dy.toFixed(2) };
      }
    }
    return { ok:false, reason:"not on screen" };
  }
  async function walkZooms(selector, statePrefix, shotPrefix) {
    const steps = [];
    await zoomOutAll();
    steps.push({ label: "fit", ...(await measure(selector)) });
    await page.screenshot(`${OUT}/${shotPrefix}-fit.png`);
    for (let i = 1; i <= 14; i++) {
      const beforeZoom = await page.evaluate("window.__mapB ? window.__mapB.zoom : null");
      const btn = await page.evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')==='Zoom in');return b?{disabled:!!b.disabled}:null;})()`);
      if (!btn || btn.disabled) break;
      await clickAria("Zoom in");
      const actual = await page.evaluate("window.__mapB ? window.__mapB.zoom : null");
      if (!(actual > beforeZoom + 1e-6)) break;
      const m = await measure(selector);
      steps.push({ label: `step-${i}`, ...m });
      if (i === 4 || i === 7) await page.screenshot(`${OUT}/${shotPrefix}-step-${i}.png`);
    }
    const max = steps[steps.length - 1];
    log(`${statePrefix}-zoom`, { lastLabel: max.label, steps: steps.length, rows: steps });
    return steps;
  }

  // A. Stationary army + idle scout at the same viewport as the after run.
  const map0 = (await api("/api/world/regionmap")).data;
  const army0 = (map0?.armies ?? []).find((a) => a.playerId === map0?.myPlayerId) ?? null;
  console.log("FIXTURE", JSON.stringify({ army: army0?.regionKey, id: army0?.id }));
  const armySteps = await walkZooms('[data-testid="stationary-army"][data-mine="1"]', "stationary", "before-motion");
  await zoomOutAll();
  await zoomInAll();
  await centerMarker('[data-testid="stationary-army"][data-mine="1"]');
  await sleep(350);
  log("stationary-max-centered", await measure('[data-testid="stationary-army"][data-mine="1"]'));
  await page.screenshot(`${OUT}/before-motion-max-army.png`);

  const scoutSteps = await walkZooms('[data-testid="scout-marker"]', "idle-scout", "before-motion-scout");
  await zoomOutAll();
  await zoomInAll();
  await centerMarker('[data-testid="scout-marker"]');
  await sleep(350);
  log("idle-scout-max-centered", await measure('[data-testid="scout-marker"]'));
  await page.screenshot(`${OUT}/before-motion-max-scout.png`);

  // B. Moving army: order the real return march.
  const ret = await post("/api/attacks/return", { armyId: army0?.id });
  console.log("RETURN", JSON.stringify({ status: ret.status, data: ret.body?.data }));
  await page.evaluate("location.reload()");
  await page.waitFor(`location.pathname==='/map' && !!document.querySelector('[data-testid="moving-army"][data-outgoing="1"]')`, 25000);
  await sleep(1000);
  await freezeClock();
  await settleFrozenMarker('[data-testid="moving-army"][data-outgoing="1"]');
  const movingSteps = await walkZooms('[data-testid="moving-army"][data-outgoing="1"]', "moving", "before-moving");
  await zoomOutAll();
  await zoomInAll();
  await centerMarker('[data-testid="moving-army"][data-outgoing="1"]');
  await sleep(350);
  log("moving-max-centered", await measure('[data-testid="moving-army"][data-outgoing="1"]'));
  await page.screenshot(`${OUT}/before-moving-max.png`);

  // C. Returning scout: launch a frontier mission, then recall to camp.
  await page.evaluate("location.reload()");
  await page.waitFor(`location.pathname==='/map' && !!document.querySelector('svg[aria-label="World map"]')`, 25000);
  await sleep(1200);
  const scoutBefore = (await api("/api/world/scout")).data;
  const candidates = [...(scoutBefore?.candidates ?? [])].sort((a, b) => b.steps - a.steps);
  let mission = null;
  for (const candidate of candidates) {
    const attempt = await post("/api/world/scout/missions", { targetRegionKey: candidate.targetRegionKey });
    if (attempt.status === 200 && attempt.body?.data?.mission?.status === "MOVING") {
      mission = attempt.body.data.mission;
      break;
    }
  }
  console.log("SCOUT", JSON.stringify({ mission: mission?.id, target: mission?.targetRegionKey }));
  await sleep(800);
  const cancel = await post(`/api/world/scout/missions/${encodeURIComponent(mission?.id ?? "")}/cancel`, { destination: "hq" });
  console.log("RECALL", JSON.stringify({ status: cancel.status, mission: cancel.body?.data?.mission?.status }));
  await page.evaluate("location.reload()");
  await page.waitFor(
    `location.pathname==='/map' && !!document.querySelector('[data-testid="scout-marker"][data-status="RETURNING"]')`,
    25000,
  );
  await sleep(1200);
  await freezeClock();
  await settleFrozenMarker('[data-testid="scout-marker"][data-status="RETURNING"]');
  const returningSteps = await walkZooms('[data-testid="scout-marker"][data-status="RETURNING"]', "returning", "before-returning");
  await zoomOutAll();
  await zoomInAll();
  await centerMarker('[data-testid="scout-marker"][data-status="RETURNING"]');
  await sleep(350);
  log("returning-max-centered", await measure('[data-testid="scout-marker"][data-status="RETURNING"]'));
  await page.screenshot(`${OUT}/before-returning-max.png`);

  result.counts = { stationary: armySteps.length, scout: scoutSteps.length, moving: movingSteps.length, returning: returningSteps.length };
  result.finishedAt = new Date().toISOString();
  save();
  console.log("DONE", `${OUT}/before-motion-zoom.json`);
} finally {
  try {
    await page.evaluate("(()=>{ if(window.__qaRealNow){ Date.now = window.__qaRealNow; } })()");
  } catch {}
  page.close();
}
