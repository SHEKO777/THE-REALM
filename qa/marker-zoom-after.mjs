// QA-only post-fix evidence for the army/scout marker zoom-scaling fix.
// Runs in the existing visible CDP Chrome against the isolated QA app
// (:5174 -> :3003, the_realm_test). It measures the real rendered markers at
// every zoom step, then repeats the same measurements for a moving army and a
// returning scout, and checks selection, pan, resize and world attachment.
import { mkdirSync, writeFileSync } from "node:fs";
import { connectPage, loginIfNeeded } from "./cdp.mjs";

const OUT = "qa/evidence-marker-zoom";
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const result = { startedAt: new Date().toISOString(), states: {}, checks: {} };
const save = () => writeFileSync(`${OUT}/after-zoom.json`, JSON.stringify(result, null, 2));
function log(state, data) {
  result.states[state] = data;
  console.log("STATE", state, JSON.stringify({
    zoom: data.map?.zoom,
    markerScale: data.map?.markerScale,
    marker: data.marker?.rect,
    world: data.marker?.world,
  }));
  save();
}
function check(name, ok, detail) {
  result.checks[name] = { ok: !!ok, detail };
  console.log(ok ? "PASS" : "FAIL", name, detail ? JSON.stringify(detail).slice(0, 300) : "");
  save();
}

const page = await connectPage();
try {
  await loginIfNeeded(page, "phase291browser@example.com", "Phase281!qa");
  // Keep the tab foregrounded/focused for the whole run: the unit overlay
  // advances on requestAnimationFrame, and a background/occluded tab throttles
  // it, which would make the frozen-clock samples look like moving worlds.
  await page.send("Page.bringToFront").catch(() => {});
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
  await page.setViewport(1264, 805);
  await sleep(800);
  await page.evaluate("window.dispatchEvent(new Event('resize'))");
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
    // Invoke the real button handler directly. Coordinate clicks can land on a
    // panel that covers the map controls after a unit is selected; the handler
    // is the same one a user click reaches.
    const p = await page.evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===${JSON.stringify(label)});if(!b)return null;const r=b.getBoundingClientRect();if(!b.disabled)b.click();return {x:r.x+r.width/2,y:r.y+r.height/2,disabled:!!b.disabled};})()`);
    if (!p) throw new Error("missing aria " + label);
    await sleep(260);
    return p;
  }
  async function forceFrames(count = 2, timeoutMs = 2500) {
    // A real user resize/paint produces frames; the overlay clock and every
    // transition only advance on requestAnimationFrame. Force a few frames
    // and fail soft so a throttled tab is reported rather than hanging.
    try {
      await page.send("Runtime.evaluate", {
        expression: `new Promise((resolve) => { let n = ${count}; const f = () => { if (--n <= 0) resolve(1); else requestAnimationFrame(f); }; requestAnimationFrame(f); })`,
        awaitPromise: true,
        returnByValue: true,
        timeout: timeoutMs,
      });
      return true;
    } catch {
      return false;
    }
  }
  async function mapSnapshot() {
    const raw = await page.evaluate(`(() => {
      const mb = window.__mapB || {};
      const mapSvg = document.querySelector('svg[aria-label="World map"]');
      const c = mapSvg ? mapSvg.parentElement.getBoundingClientRect() : null;
      const ov = document.querySelector('[data-testid="unit-motion-overlay"]');
      return JSON.stringify({
        zoom: mb.zoom, fitZoom: mb.fitZoom, markerScale: mb.markerScale,
        size: mb.size, viewBox: mb.viewBox,
        container: c ? { w: +c.width.toFixed(2), h: +c.height.toFixed(2) } : null,
        overlayViewBox: ov ? ov.getAttribute('viewBox') : null,
        mapViewBox: mapSvg ? mapSvg.getAttribute('viewBox') : null,
      });
    })()`);
    return JSON.parse(raw);
  }
  function mapConsistent(s) {
    if (!s.size || !s.container || !s.viewBox) return false;
    return (
      Math.abs(s.size.w - s.container.w) < 0.75 &&
      Math.abs(s.size.h - s.container.h) < 0.75 &&
      s.overlayViewBox === s.viewBox &&
      s.mapViewBox === s.viewBox
    );
  }
  async function waitMapSettled(label, timeoutMs = 9000) {
    // CDP viewport emulation changes the layout box but this Chrome build does
    // not reliably emit window.resize. The app's fit/viewBox state follows the
    // real resize event, so the QA resize helper dispatches one; here we wait
    // until the committed state, the map SVG and the motion overlay all agree
    // and two consecutive samples are identical.
    const start = Date.now();
    let prev = null;
    let stable = 0;
    let last = null;
    let nudges = 0;
    while (Date.now() - start < timeoutMs) {
      const s = await mapSnapshot();
      last = s;
      const consistent = mapConsistent(s);
      const key = `${s.zoom}|${s.fitZoom}|${s.size?.w}x${s.size?.h}|${s.viewBox}`;
      if (consistent && key === prev) {
        stable += 1;
        if (stable >= 2) return s;
      } else {
        stable = 0;
      }
      prev = key;
      if (!consistent && nudges < 2) {
        nudges += 1;
        await page.evaluate("window.dispatchEvent(new Event('resize'))");
        await sleep(260);
      } else {
        await sleep(140);
      }
    }
    throw new Error(`map did not settle (${label}): ${JSON.stringify(last)}`);
  }
  async function syncViewport(width, height) {
    await page.setViewport(width, height);
    await sleep(120);
    await page.evaluate("window.dispatchEvent(new Event('resize'))");
    await waitMapSettled(`viewport ${width}x${height}`);
  }
  async function settleMarker(selector, label) {
    await waitMapSettled(label);
    let prev = null;
    let stable = 0;
    let last = null;
    for (let i = 0; i < 24; i++) {
      const m = await measure(selector);
      last = m;
      if (!m.marker) {
        prev = null;
        stable = 0;
      } else {
        const key = `${m.marker.rect.x},${m.marker.rect.y},${m.marker.rect.w},${m.marker.rect.h},${m.marker.world?.x},${m.marker.world?.y},${m.marker.anchorScreen?.x},${m.marker.anchorScreen?.y}`;
        if (key === prev) {
          stable += 1;
          if (stable >= 2) return m;
        } else {
          stable = 0;
        }
        prev = key;
      }
      await sleep(150);
    }
    throw new Error(`marker did not settle (${label}): ${JSON.stringify(last?.marker?.rect)}`);
  }
  async function zoomOutAll() {
    for (let i = 0; i < 20; i++) {
      const p = await page.evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')==='Zoom out');return b?{disabled:!!b.disabled}:null;})()`);
      if (!p || p.disabled) break;
      await clickAria("Zoom out");
    }
    await clickAria("Reset zoom");
    await waitMapSettled("zoom-out-all");
  }
  async function zoomInAll() {
    for (let i = 0; i < 20; i++) {
      const p = await page.evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')==='Zoom in');return b?{disabled:!!b.disabled}:null;})()`);
      if (!p || p.disabled) break;
      await clickAria("Zoom in");
    }
    await waitMapSettled("zoom-in-all");
  }
  async function drag(fromX, fromY, toX, toY) {
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: fromX, y: fromY, button: "none" });
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: fromX, y: fromY, button: "left", buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 14; i++) {
      const t = i / 14;
      await page.send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: fromX + (toX - fromX) * t,
        y: fromY + (toY - fromY) * t,
        button: "left",
        buttons: 1,
      });
      await sleep(8);
    }
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: toX, y: toY, button: "left", buttons: 0, clickCount: 1 });
    await sleep(220);
  }
  async function centerMarker(selector) {
    // Use the app's own minimap navigation: one pointerdown on the minimap at
    // the marker's world point sets the pan centre exactly. Dragging the map
    // at ZOOM_MAX needs dozens of viewport-width drags because the visible
    // world span is only ~48 units and the marker can be ~1500 units away.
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
        // Near a world edge clampPan makes exact centring impossible; being
        // on-screen is what the pan/resize checks actually need.
        return {
          ok:true, method:'minimap', world:info.world,
          centered: Math.abs(check.dx) < 4 && Math.abs(check.dy) < 4,
          dx:+check.dx.toFixed(2), dy:+check.dy.toFixed(2),
        };
      }
    }
    let last = null;
    // Bounded fallback: only used if the minimap click left the marker
    // off-screen (for example if the minimap is hidden by a future layout
    // change). Never spend dozens of drags chasing a clamp-limited centre.
    for (let i = 0; i < 8; i++) {
      const p = await page.evaluate(`(()=>{
        const el=document.querySelector(${JSON.stringify(selector)}); if(!el) return null;
        const m=el.getScreenCTM(); if(!m) return null;
        const wrap=document.querySelector('svg[aria-label="World map"]').parentElement; const r=wrap.getBoundingClientRect();
        const er=el.getBoundingClientRect();
        return {
          sx:m.e, sy:m.f, left:r.x, top:r.y, right:r.right, bottom:r.bottom,
          cx:r.x+r.width/2, cy:r.y+r.height/2, w:r.width, h:r.height,
          onScreen: er.right>r.left && er.left<r.right && er.bottom>r.top && er.top<r.bottom,
        };
      })()`);
      if (!p) return { ok: false, reason: "marker missing" };
      const dx = p.cx - p.sx;
      const dy = p.cy - p.sy;
      last = { dx, dy, p };
      if (p.onScreen) return { ok: true, iterations: i, centered: Math.abs(dx) < 4 && Math.abs(dy) < 4, dx, dy };
      const maxX = p.w * 0.45;
      const maxY = p.h * 0.45;
      const ddx = Math.max(-maxX, Math.min(maxX, dx));
      const ddy = Math.max(-maxY, Math.min(maxY, dy));
      await drag(p.cx, p.cy, p.cx + ddx, p.cy + ddy);
    }
    return { ok: false, reason: "not centered", last };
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
    // The motion overlay stores a wall-clock snapshot and refreshes it on a
    // layout effect/RAF tick, not on the Date.now override alone. Nudge the
    // map, force frames (a background tab throttles rAF and would leave the
    // overlay on its pre-freeze snapshot), then require three consecutive
    // identical world positions before the zoom walk.
    await clickAria("Zoom in");
    await clickAria("Reset zoom");
    await forceFrames(3);
    await sleep(220);
    let prev = null;
    let stable = 0;
    for (let i = 0; i < 24; i++) {
      await sleep(150);
      const m = await measure(selector);
      if (!m.marker) return null;
      const key = `${m.marker.world.x},${m.marker.world.y}`;
      if (key === prev) {
        stable += 1;
        if (stable >= 2) return m;
      } else {
        stable = 0;
      }
      prev = key;
    }
    return null;
  }
  async function unfreezeClock() {
    await page.evaluate(`(()=>{ if(window.__qaRealNow){ Date.now = window.__qaRealNow; delete window.__qaRealNow; delete window.__qaFrozenNow; } })()`);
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
      const region = (id) => {
        const node = document.getElementById(id);
        if (!node) return null;
        const b = node.getBBox();
        return { worldW:+b.width.toFixed(3), worldH:+b.height.toFixed(3), screenW:+(b.width*mapScale).toFixed(2), screenH:+(b.height*mapScale).toFixed(2) };
      };
      return JSON.stringify({
        at: new Date().toISOString(),
        viewport: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio },
        map: { zoom: mb.zoom, fitZoom: mb.fitZoom, markerScale: mb.markerScale, size: mb.size, viewBox: mb.viewBox, pan: mb.pan, selectedUnit: mb.selectedUnit },
        mapScale, unitsPerPx,
        container: container ? { x:+container.x.toFixed(2), y:+container.y.toFixed(2), w:+container.width.toFixed(2), h:+container.height.toFixed(2) } : null,
        marker,
        selectionRings: document.querySelectorAll('[data-testid="unit-selection-ring"]').length,
        scoutRegionShape: region('region-4720'),
        armyRegionShape: region('region-5731'),
        overlay: !!ov,
      });
    })()`);
    return JSON.parse(raw);
  }
  function onScreen(m) {
    return !!(
      m.marker &&
      m.container &&
      m.marker.rect.x + m.marker.rect.w > m.container.x &&
      m.marker.rect.x < m.container.x + m.container.w &&
      m.marker.rect.y + m.marker.rect.h > m.container.y &&
      m.marker.rect.y < m.container.y + m.container.h
    );
  }
  async function walkZooms(selector, statePrefix, shotPrefix) {
    const steps = [];
    await zoomOutAll();
    steps.push({ label: "fit", ...(await settleMarker(selector, `${statePrefix}-fit`)) });
    await page.screenshot(`${OUT}/${shotPrefix}-fit.png`);
    for (let i = 1; i <= 14; i++) {
      const beforeZoom = await page.evaluate("window.__mapB ? window.__mapB.zoom : null");
      const btn = await page.evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')==='Zoom in');return b?{disabled:!!b.disabled}:null;})()`);
      if (!btn || btn.disabled) break;
      await clickAria("Zoom in");
      const actual = await page.evaluate("window.__mapB ? window.__mapB.zoom : null");
      if (!(actual > beforeZoom + 1e-6)) break;
      const m = await settleMarker(selector, `${statePrefix}-step-${i}`);
      steps.push({ label: `step-${i}`, ...m });
      if (i === 4 || i === 7) await page.screenshot(`${OUT}/${shotPrefix}-step-${i}.png`);
    }
    const max = steps[steps.length - 1];
    log(`${statePrefix}-zoom`, { lastLabel: max.label, steps: steps.length, rows: steps });
    return steps;
  }
  async function selectAtFit(selector, expected) {
    await zoomOutAll();
    await forceFrames(1);
    const pos = await page.evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,w:r.width,h:r.height};})()`);
    if (!pos) return { clicked: false, reason: "marker missing" };
    await page.click(pos.x, pos.y);
    await sleep(500);
    const selected = await page.evaluate("window.__mapB ? window.__mapB.selectedUnit : null");
    const panel = await page.evaluate(`(()=>{const p=document.querySelector('[data-testid="unit-panel"]');return p?{kind:p.getAttribute('data-unit-kind'),id:p.getAttribute('data-unit-id'),mode:p.getAttribute('data-unit-mode')}:null;})()`);
    check(`select-${expected}`, selected === expected, { selected, expected, at: pos, panel });
    return { clicked: true, at: pos, selected, panel };
  }

  // -------------------------------------------------------------------
  // A. Stationary army + idle scout (same conditions as the baseline).
  // -------------------------------------------------------------------
  const scoutState0 = (await api("/api/world/scout")).data;
  const map0 = (await api("/api/world/regionmap")).data;
  const army0 = (map0?.armies ?? []).find((a) => a.playerId === map0?.myPlayerId) ?? null;
  check("fixture-idle-scout", scoutState0?.scout?.status === "IDLE", scoutState0?.scout);
  check("fixture-stationary-army", !!army0 && army0.regionKey === "region-5731", army0);

  const armySteps = await walkZooms('[data-testid="stationary-army"][data-mine="1"]', "stationary", "after");
  // Max-zoom visual: go to max first, then pan the marker to the centre.
  await zoomOutAll();
  await zoomInAll();
  const centered = await centerMarker('[data-testid="stationary-army"][data-mine="1"]');
  await forceFrames(1);
  const armyMax = await settleMarker('[data-testid="stationary-army"][data-mine="1"]', "stationary-max-centered");
  log("stationary-max-centered", armyMax);
  check("stationary-visible-at-max", onScreen(armyMax), { centered, rect: armyMax.marker?.rect, container: armyMax.container });
  await page.screenshot(`${OUT}/after-max.png`);
  const armyMaxSel = await selectAtFit('[data-testid="stationary-army"][data-mine="1"]', `stationary:${army0?.id}`);

  // -------------------------------------------------------------------
  // D. Pan / resize / repeated zoom on the stationary army. Run before the
  // return march is ordered so a timed mission cannot expire mid-check; this
  // is the same marker measured in section A.
  // -------------------------------------------------------------------
  const STATIONARY = '[data-testid="stationary-army"][data-mine="1"]';
  await zoomOutAll();
  for (let i = 0; i < 4; i++) await clickAria("Zoom in");
  await waitMapSettled("pan-zoom-in");
  const beforePan = await settleMarker(STATIONARY, "pan-before");
  const box = beforePan.container;
  await drag(box.x + box.w * 0.45, box.y + box.h * 0.5, box.x + box.w * 0.45 - 95, box.y + box.h * 0.5 + 40);
  await forceFrames(1);
  const afterPan = await settleMarker(STATIONARY, "pan-after");
  check("pan-keeps-world-fixed", JSON.stringify(beforePan.marker.world) === JSON.stringify(afterPan.marker.world), { before: beforePan.marker.world, after: afterPan.marker.world });
  check("pan-moves-screen-with-map", Math.hypot(afterPan.marker.anchorScreen.x - beforePan.marker.anchorScreen.x, afterPan.marker.anchorScreen.y - beforePan.marker.anchorScreen.y) > 40, {
    dx: afterPan.marker.anchorScreen.x - beforePan.marker.anchorScreen.x,
    dy: afterPan.marker.anchorScreen.y - beforePan.marker.anchorScreen.y,
  });
  await page.screenshot(`${OUT}/after-pan.png`);

  // Bring the marker on-screen before resizing so the resize check proves
  // attachment rather than an arbitrary off-screen pan state. Exact centring
  // can be blocked by clampPan near the world edge; on-screen is sufficient.
  const centeredBeforeResize = await centerMarker(STATIONARY);
  await forceFrames(1);
  const beforeResize = await settleMarker(STATIONARY, "resize-before");
  await syncViewport(1600, 900);
  const afterResize = await settleMarker(STATIONARY, "resize-after");
  // Stationary army markers carry a deliberate screen-constant crown-clearing
  // offset, so a viewport resize changes the raw marker transform even though
  // the underlying region anchor does not move. Compare the derived anchor.
  const regionAnchor = (m) => {
    const offX = m.unitsPerPx * 32 * m.map.markerScale;
    const offY = m.unitsPerPx * 12 * m.map.markerScale;
    return { x: +(m.marker.world.x - offX).toFixed(3), y: +(m.marker.world.y - offY).toFixed(3) };
  };
  const beforeResizeAnchor = regionAnchor(beforeResize);
  const afterResizeAnchor = regionAnchor(afterResize);
  const resizeAnchorStable =
    Math.abs(beforeResizeAnchor.x - afterResizeAnchor.x) < 0.005 &&
    Math.abs(beforeResizeAnchor.y - afterResizeAnchor.y) < 0.005;
  check("resize-keeps-world-fixed", resizeAnchorStable, {
    beforeWorld: beforeResize.marker.world,
    afterWorld: afterResize.marker.world,
    beforeAnchor: beforeResizeAnchor,
    afterAnchor: afterResizeAnchor,
  });
  check("resize-keeps-marker-visible", onScreen(afterResize), { centered: centeredBeforeResize, rect: afterResize.marker?.rect, viewport: afterResize.viewport });
  await page.screenshot(`${OUT}/after-resize.png`);
  await syncViewport(1264, 805);

  // Repeated full zoom-in/zoom-out must return to the fit size exactly.
  await zoomOutAll();
  const fitBefore = await settleMarker(STATIONARY, "repeated-fit-before");
  await zoomInAll();
  await zoomOutAll();
  const fitAfter = await settleMarker(STATIONARY, "repeated-fit-after");
  check("repeated-zoom-returns-to-fit", fitBefore.marker.rect.w === fitAfter.marker.rect.w && fitBefore.marker.rect.h === fitAfter.marker.rect.h, {
    before: fitBefore.marker.rect,
    after: fitAfter.marker.rect,
  });

  const scoutSteps = await walkZooms('[data-testid="scout-marker"]', "idle-scout", "after-scout");
  await zoomOutAll();
  await zoomInAll();
  const scoutCentered = await centerMarker('[data-testid="scout-marker"]');
  await forceFrames(1);
  const scoutMax = await settleMarker('[data-testid="scout-marker"]', "idle-scout-max-centered");
  log("idle-scout-max-centered", scoutMax);
  check("scout-visible-at-max", onScreen(scoutMax), { centered: scoutCentered, rect: scoutMax.marker?.rect, container: scoutMax.container });
  await page.screenshot(`${OUT}/after-scout-max.png`);
  const scoutMaxSel = await selectAtFit('[data-testid="scout-marker"]', "scout");

  // World attachment: at every step the idle scout's world anchor must be the
  // exact same region anchor, and the projected screen point must match.
  const scoutWorlds = new Set(scoutSteps.map((s) => `${s.marker?.world?.x},${s.marker?.world?.y}`));
  check("idle-scout-world-anchor-fixed", scoutWorlds.size === 1, [...scoutWorlds]);
  const projected = scoutSteps.map((s) => {
    const vb = s.map.viewBox.split(/\s+/).map(Number);
    const sx = s.container.x + ((s.marker.world.x - vb[0]) / vb[2]) * s.container.w;
    const sy = s.container.y + ((s.marker.world.y - vb[1]) / vb[3]) * s.container.h;
    return { label: s.label, dx: +(s.marker.anchorScreen.x - sx).toFixed(2), dy: +(s.marker.anchorScreen.y - sy).toFixed(2) };
  });
  check("idle-scout-screen-projection", projected.every((p) => Math.abs(p.dx) < 1.5 && Math.abs(p.dy) < 1.5), projected);

  // Stationary army: subtract the deliberate crown-clearing offset. The
  // derived region anchor must stay fixed across every zoom step.
  const armyAnchors = armySteps.map((s) => {
    const offX = s.unitsPerPx * 32 * s.map.markerScale;
    const offY = s.unitsPerPx * 12 * s.map.markerScale;
    return { label: s.label, x: +(s.marker.world.x - offX).toFixed(3), y: +(s.marker.world.y - offY).toFixed(3) };
  });
  const anchorSpread = {
    x: +(Math.max(...armyAnchors.map((a) => a.x)) - Math.min(...armyAnchors.map((a) => a.x))).toFixed(3),
    y: +(Math.max(...armyAnchors.map((a) => a.y)) - Math.min(...armyAnchors.map((a) => a.y))).toFixed(3),
  };
  check("stationary-region-anchor-fixed", anchorSpread.x < 0.01 && anchorSpread.y < 0.01, { spread: anchorSpread, anchors: armyAnchors });

  // -------------------------------------------------------------------
  // B. Moving army: order the real return march, reload, freeze the clock.
  // -------------------------------------------------------------------
  const ret = await post("/api/attacks/return", { armyId: army0?.id });
  const retAck = ret.body?.data;
  check("army-return-accepted", ret.status === 200 && !!retAck?.attackId, ret);
  const marchId = retAck?.attackId ?? null;
  const marchEndsAt = retAck?.arrivesAt ? Date.parse(retAck.arrivesAt) : null;
  const marchSeconds = marchEndsAt ? Math.round((marchEndsAt - Date.now()) / 1000) : null;
  check("army-return-has-real-route", Array.isArray(retAck?.path) && retAck.path.length >= 2 && marchSeconds > 20, { path: retAck?.path, marchSeconds });

  await page.evaluate("location.reload()");
  await page.waitFor(`location.pathname==='/map' && !!document.querySelector('[data-testid="moving-army"][data-outgoing="1"]')`, 25000);
  await sleep(1000);
  await freezeClock();
  const movingSettled = await settleFrozenMarker('[data-testid="moving-army"][data-outgoing="1"]');
  check("moving-clock-settled", !!movingSettled, movingSettled?.marker?.world);
  const movingSteps = await walkZooms('[data-testid="moving-army"][data-outgoing="1"]', "moving", "after-moving");
  await zoomOutAll();
  await zoomInAll();
  const movingCentered = await centerMarker('[data-testid="moving-army"][data-outgoing="1"]');
  await forceFrames(1);
  const movingMax = await settleMarker('[data-testid="moving-army"][data-outgoing="1"]', "moving-max-centered");
  log("moving-max-centered", movingMax);
  check("moving-visible-at-max", onScreen(movingMax), { centered: movingCentered, rect: movingMax.marker?.rect, container: movingMax.container });
  await page.screenshot(`${OUT}/after-moving-max.png`);
  const movingSel = await selectAtFit('[data-testid="moving-army"][data-outgoing="1"]', `marching:${marchId}`);
  const movingWorlds = new Set(movingSteps.map((s) => `${s.marker?.world?.x},${s.marker?.world?.y}`));
  check("moving-world-frozen-stable", movingWorlds.size === 1, [...movingWorlds]);
  await page.screenshot(`${OUT}/after-moving-selected.png`);
  await unfreezeClock();

  // -------------------------------------------------------------------
  // C. Returning scout: launch a real frontier mission, then recall to camp.
  // -------------------------------------------------------------------
  await page.evaluate("location.reload()");
  await page.waitFor(`location.pathname==='/map' && !!document.querySelector('svg[aria-label="World map"]')`, 25000);
  await sleep(1200);
  const scoutBefore = (await api("/api/world/scout")).data;
  const candidates = [...(scoutBefore?.candidates ?? [])].sort((a, b) => b.steps - a.steps);
  check("scout-has-far-candidate", candidates.length > 0, candidates[0]);
  let launch = null;
  let mission = null;
  for (const candidate of candidates) {
    const attempt = await post("/api/world/scout/missions", { targetRegionKey: candidate.targetRegionKey });
    if (attempt.status === 200 && attempt.body?.data?.mission?.status === "MOVING") {
      launch = { ...attempt, candidate };
      mission = attempt.body.data.mission;
      break;
    }
  }
  check("scout-launch-accepted", !!mission, launch ?? { reason: "no candidate accepted" });
  await sleep(800);
  const cancel = await post(`/api/world/scout/missions/${encodeURIComponent(mission?.id ?? "")}/cancel`, { destination: "hq" });
  const returnMission = cancel.body?.data?.mission;
  const returnSeconds = returnMission?.arrivesAt ? Math.round((Date.parse(returnMission.arrivesAt) - Date.now()) / 1000) : null;
  check("scout-recall-returning", cancel.status === 200 && returnMission?.status === "RETURNING" && returnSeconds > 20, { status: cancel.status, returnSeconds, mission: returnMission?.status, error: cancel.body?.error });

  await page.evaluate("location.reload()");
  await page.waitFor(
    `location.pathname==='/map' && !!document.querySelector('[data-testid="scout-marker"][data-status="RETURNING"]')`,
    25000,
  );
  await sleep(1200);
  await freezeClock();
  const returningSettled = await settleFrozenMarker('[data-testid="scout-marker"][data-status="RETURNING"]');
  check("returning-clock-settled", !!returningSettled, returningSettled?.marker?.world);
  const returningSteps = await walkZooms('[data-testid="scout-marker"][data-status="RETURNING"]', "returning", "after-returning");
  await zoomOutAll();
  await zoomInAll();
  const returningCentered = await centerMarker('[data-testid="scout-marker"][data-status="RETURNING"]');
  await forceFrames(1);
  const returningMax = await settleMarker('[data-testid="scout-marker"][data-status="RETURNING"]', "returning-max-centered");
  log("returning-max-centered", returningMax);
  check("returning-visible-at-max", onScreen(returningMax), { centered: returningCentered, rect: returningMax.marker?.rect, container: returningMax.container });
  await page.screenshot(`${OUT}/after-returning-max.png`);
  const returningSel = await selectAtFit('[data-testid="scout-marker"][data-status="RETURNING"]', "scout");
  const returningWorlds = new Set(returningSteps.map((s) => `${s.marker?.world?.x},${s.marker?.world?.y}`));
  check("returning-world-frozen-stable", returningWorlds.size === 1, [...returningWorlds]);
  await page.screenshot(`${OUT}/after-returning-selected.png`);

  // -------------------------------------------------------------------
  // E. Monotonic visual size (all states). Steps run fit -> max, so the
  // zoom-out requirement is checked on the reversed sequence: going from
  // max back to fit, the marker must never grow.
  // -------------------------------------------------------------------
  const maxBounds = {
    stationary: { w: 26, h: 36 }, // baseline max 24.42 x 33.86
    "idle-scout": { w: 31, h: 41 }, // baseline max 29.29 x 38.50
    moving: { w: 31, h: 40 }, // marching formation, same path as before
    returning: { w: 40, h: 44 }, // walking silhouette/spyglass can extend ~39 px at max
  };
  for (const [name, steps] of [["stationary", armySteps], ["idle-scout", scoutSteps], ["moving", movingSteps], ["returning", returningSteps]]) {
    const rows = steps.map((s) => ({ label: s.label, zoom: s.map.zoom, scale: s.map.markerScale, w: s.marker?.rect.w, h: s.marker?.rect.h }));
    const zoomInMonotonic = rows.every((r, i) => i === 0 || (r.w >= rows[i - 1].w - 0.02 && r.h >= rows[i - 1].h - 0.02));
    const outRows = [...rows].reverse();
    const zoomOutNonIncreasing = outRows.every((r, i) => i === 0 || (r.w <= outRows[i - 1].w + 0.02 && r.h <= outRows[i - 1].h + 0.02));
    const fits = rows[0];
    const maxRow = rows[rows.length - 1];
    const ratio = fits && maxRow ? { w: +(fits.w / maxRow.w).toFixed(3), h: +(fits.h / maxRow.h).toFixed(3) } : null;
    check(`size-monotonic-zoom-in-${name}`, zoomInMonotonic, rows);
    check(`size-non-increasing-on-zoom-out-${name}`, zoomOutNonIncreasing, outRows);
    check(`fit-shrinks-to-42-percent-${name}`, !!ratio && Math.abs(ratio.w - 0.42) < 0.03 && Math.abs(ratio.h - 0.42) < 0.03, { fit: fits, max: maxRow, ratio });
    const limit = maxBounds[name];
    check(`max-not-oversized-${name}`, maxRow.w <= limit.w && maxRow.h <= limit.h, { max: maxRow, limit });
  }

  result.finishedAt = new Date().toISOString();
  save();
  console.log("DONE", `${OUT}/after-zoom.json`);
} finally {
  try {
    await page.evaluate("(()=>{ if(window.__qaRealNow){ Date.now = window.__qaRealNow; } })()");
  } catch {}
  page.close();
}
