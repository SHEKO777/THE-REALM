// QA-only real-browser evidence for Phase 29B viewport fitting and marker size.
// Uses the visible CDP Chrome and the isolated QA app (:5174 -> :3003,
// the_realm_test). Verifies that the sea fills the live viewBox at wide/tall
// aspect ratios, that resize-while-zoomed keeps a correct viewBox, and that
// army/scout markers stay screen-constant and selectable at min..max zoom.
import { writeFileSync, mkdirSync } from "node:fs";
import { connectPage, loginIfNeeded } from "./cdp.mjs";

const OUT = "qa/evidence-phase291";
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = { startedAt: new Date().toISOString(), steps: [], checks: {} };
const save = () => writeFileSync(`${OUT}/viewport-qa.json`, JSON.stringify(results, null, 2));
function log(step, data) {
  results.steps.push({ at: new Date().toISOString(), step, data });
  console.log("STEP", step, data ? JSON.stringify(data).slice(0, 600) : "");
  save();
}
function check(name, ok, detail) {
  results.checks[name] = { ok: !!ok, detail };
  console.log(ok ? "PASS" : "FAIL", name, detail ? JSON.stringify(detail).slice(0, 400) : "");
  save();
}

const page = await connectPage();
try {
  // Fresh login for the rebuilt QA fixture (the old session user was deleted
  // during the isolated test-DB reseed).
  await page.send("Network.clearBrowserCookies");
  await page.evaluate("location.assign('/login')");
  await page.waitFor("location.pathname === '/login' && !!document.querySelector('input[type=email]')", 20000);
  await loginIfNeeded(page, "phase291browser@example.com", "Phase281!qa");
  await page.setViewport(1264, 805);
  await sleep(1200);

  async function reloadMap() {
    await page.evaluate("location.reload()");
    await page.waitFor(`location.pathname === '/map' && !!document.querySelector('svg[aria-label="World map"]')`, 25000);
    await sleep(1400);
  }
  async function api(path) {
    return page.evaluate(`fetch(${JSON.stringify(path)},{credentials:'include'}).then(r=>r.json())`);
  }
  async function measure() {
    return page.evaluate(`(() => {
      const svg = document.querySelector('svg[aria-label="World map"]');
      const container = svg ? svg.parentElement : null;
      const sea = document.querySelector('#b-sea-depth')?.ownerSVGElement ?? null;
      const seaBase = sea ? [...sea.children].find((el) => el.tagName.toLowerCase() === 'rect') : null;
      const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x:+r.x.toFixed(2), y:+r.y.toFixed(2), w:+r.width.toFixed(2), h:+r.height.toFixed(2), right:+r.right.toFixed(2), bottom:+r.bottom.toFixed(2) }; };
      const parseVb = (el) => { if (!el) return null; const p = (el.getAttribute('viewBox') || '').trim().split(/[ ,]+/).map(Number); return p.length === 4 && p.every(Number.isFinite) ? { x:p[0], y:p[1], w:p[2], h:p[3] } : null; };
      const mB = window.__mapB || null;
      const ctm = svg ? svg.getScreenCTM() : null;
      const pt = (x, y) => ctm ? ({ x:+(ctm.a*x + ctm.c*y + ctm.e).toFixed(2), y:+(ctm.b*x + ctm.d*y + ctm.f).toFixed(2) }) : null;
      const wb = mB?.worldBounds, ws = mB?.worldSize;
      const worldRect = wb && ws ? { tl: pt(0, wb.minY), br: pt(ws.w, wb.maxY) } : null;
      const cr = rect(container), mr = rect(svg), sr = rect(sea), sbr = rect(seaBase);
      const vb = parseVb(svg), seaVb = parseVb(sea);
      const edge = (x, y) => {
        const el = document.elementFromPoint(x, y);
        if (!el) return null;
        const owner = el.ownerSVGElement || (el.tagName.toLowerCase() === 'svg' ? el : null);
        return { tag: el.tagName.toLowerCase(), id: el.id || null, svgLabel: owner ? owner.getAttribute('aria-label') : null, fill: el.getAttribute('fill') };
      };
      const box = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        const attrs = {};
        for (const a of el.attributes) if (a.name.startsWith('data-') || a.name === 'transform') attrs[a.name] = a.value;
        const title = el.querySelector(':scope > title')?.textContent ?? null;
        const tr = el.getAttribute('transform') || '';
        const open = tr.indexOf('translate(');
        const close = open >= 0 ? tr.indexOf(')', open) : -1;
        const nums = open >= 0 && close > open ? tr.slice(open + 10, close).trim().split(/[ ,]+/).map(Number).filter(Number.isFinite) : [];
        const anchor = nums.length >= 2 && ctm ? pt(nums[0], nums[1]) : null;
        return { x:+r.x.toFixed(2), y:+r.y.toFixed(2), w:+r.width.toFixed(2), h:+r.height.toFixed(2), cx:+(r.x+r.width/2).toFixed(2), cy:+(r.y+r.height/2).toFixed(2), anchor, attrs, title };
      };
      const worldW = worldRect ? +(worldRect.br.x - worldRect.tl.x).toFixed(2) : null;
      const worldH = worldRect ? +(worldRect.br.y - worldRect.tl.y).toFixed(2) : null;
      return {
        window: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio },
        container: cr,
        mapSvg: mr,
        seaSvg: sr,
        seaBase: sbr,
        seaBaseFill: seaBase ? seaBase.getAttribute('fill') : null,
        viewBox: vb,
        seaViewBox: seaVb,
        mapB: mB ? { zoom:mB.zoom, fitZoom:mB.fitZoom, viewBox:mB.viewBox, pan:mB.pan, selectedUnit:mB.selectedUnit, armies:mB.armies?.length ?? null, marches:mB.marches?.length ?? null, scoutStatus:mB.scoutStatus, scoutRegion:mB.scoutRegion } : null,
        worldRect,
        worldScreen: { w: worldW, h: worldH },
        worldAspect: worldW && worldH ? +(worldW/worldH).toFixed(5) : null,
        coverage: cr && worldRect ? { wPct:+(((worldRect.br.x-worldRect.tl.x)/cr.w)*100).toFixed(1), hPct:+(((worldRect.br.y-worldRect.tl.y)/cr.h)*100).toFixed(1), leftPx:+(worldRect.tl.x-cr.x).toFixed(1), rightPx:+(cr.right-worldRect.br.x).toFixed(1), topPx:+(worldRect.tl.y-cr.y).toFixed(1), bottomPx:+(cr.bottom-worldRect.br.y).toFixed(1) } : null,
        aspect: cr ? +(cr.w/cr.h).toFixed(5) : null,
        vbAspect: vb ? +(vb.w/vb.h).toFixed(5) : null,
        edgeLeft: cr ? edge(cr.x + 2, cr.y + cr.h/2) : null,
        edgeRight: cr ? edge(cr.right - 2, cr.y + cr.h/2) : null,
        boxes: {
          army: box('[data-testid="stationary-army"][data-mine="1"]'),
          moving: box('[data-testid="moving-army"][data-outgoing="1"]'),
          scout: box('[data-testid="scout-marker"]'),
          rings: [...document.querySelectorAll('[data-testid="unit-selection-ring"]')].map((el) => { const r = el.getBoundingClientRect(); return { x:+r.x.toFixed(2), y:+r.y.toFixed(2), w:+r.width.toFixed(2), h:+r.height.toFixed(2) }; }),
        },
      };
    })()`);
  }
  const near = (a, b, tol = 0.8) => Math.abs(a - b) <= tol;
  function assessViewport(label, m) {
    const checks = {};
    const cr = m.container, mr = m.mapSvg, sr = m.seaSvg, sbr = m.seaBase;
    checks.containerFinite = !!cr && cr.w > 0 && cr.h > 0;
    checks.mapFillsContainer = !!cr && !!mr && near(mr.x, cr.x) && near(mr.y, cr.y) && near(mr.w, cr.w) && near(mr.h, cr.h);
    checks.seaSvgFillsContainer = !!cr && !!sr && near(sr.x, cr.x) && near(sr.y, cr.y) && near(sr.w, cr.w) && near(sr.h, cr.h);
    checks.seaBaseFillsContainer = !!cr && !!sbr && near(sbr.x, cr.x) && near(sbr.y, cr.y) && near(sbr.w, cr.w) && near(sbr.h, cr.h);
    checks.viewBoxAspectMatches = !!cr && m.vbAspect !== null && Math.abs(m.aspect - m.vbAspect) < 0.002;
    checks.seaViewBoxMatchesMap = !!m.seaViewBox && !!m.viewBox && near(m.seaViewBox.w, m.viewBox.w, 0.01) && near(m.seaViewBox.h, m.viewBox.h, 0.01);
    checks.worldUndistorted = m.worldAspect !== null && Math.abs(m.worldAspect - 3878 / 3450) < 0.002;
    // Edge "sea" itself is proven by the sea base rect's full-container box and
    // by screenshot pixel sampling. elementFromPoint cannot be used: the
    // transparent map SVG sits above the sea layer and intercepts the query.
    results.viewports = results.viewports || {};
    results.viewports[label] = { measure: m, checks };
    for (const [k, v] of Object.entries(checks)) check(`viewport-${label}-${k}`, v, { aspect: m.aspect, vbAspect: m.vbAspect, coverage: m.coverage, seaBase: m.seaBase, edgeLeft: m.edgeLeft, edgeRight: m.edgeRight });
  }
  async function clickAria(label, times = 1) {
    for (let i = 0; i < times; i++) {
      const p = await page.evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===${JSON.stringify(label)});if(!b)return null;const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,disabled:!!b.disabled};})()`);
      if (!p) throw new Error("missing aria " + label);
      if (!p.disabled) await page.click(p.x, p.y);
      await sleep(170);
    }
  }
  async function clickAt(x, y) {
    await page.click(x, y);
    await sleep(450);
  }
  async function drag(fromX, fromY, toX, toY) {
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: fromX, y: fromY, button: "none" });
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: fromX, y: fromY, button: "left", buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 12; i++) {
      const t = i / 12;
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: fromX + (toX - fromX) * t, y: fromY + (toY - fromY) * t, button: "left", buttons: 1 });
      await sleep(18);
    }
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: toX, y: toY, button: "left", buttons: 0, clickCount: 1 });
    await sleep(450);
  }
  async function clickTS(id) {
    const p = await page.evaluate(`(()=>{const el=document.querySelector('[data-testid="${id}"]');if(!el)return null;const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,disabled:!!el.disabled,text:el.textContent};})()`);
    if (!p) throw new Error("missing testid " + id);
    if (!p.disabled) await page.click(p.x, p.y);
    await sleep(600);
    return p;
  }
  const boxSummary = (b) => b ? { w: b.w, h: b.h, cx: b.cx, cy: b.cy, anchor: b.anchor, title: b.title, selected: b.attrs?.["data-selected"], status: b.attrs?.["data-status"], hit: b.attrs?.["data-hit-radius-px"], tier: b.attrs?.["data-tier-label"], soldiers: b.attrs?.["data-soldiers"] } : null;

  // -----------------------------------------------------------------------
  // Marker sizes at every zoom level (fit is the enforced minimum zoom).
  // -----------------------------------------------------------------------
  await reloadMap();
  const fit0 = await measure();
  log("markers-fit", { zoom: fit0.mapB?.zoom, fitZoom: fit0.mapB?.fitZoom, army: boxSummary(fit0.boxes.army), scout: boxSummary(fit0.boxes.scout) });
  check("fit-is-min-zoom", fit0.mapB?.zoom === fit0.mapB?.fitZoom, fit0.mapB);
  check("fit-army-screen-size", !!fit0.boxes.army && Math.abs(fit0.boxes.army.w - 24.42) < 1.2 && Math.abs(fit0.boxes.army.h - 33.86) < 1.2, boxSummary(fit0.boxes.army));
  check("fit-scout-screen-size", !!fit0.boxes.scout && Math.abs(fit0.boxes.scout.w - 29.29) < 1.2 && Math.abs(fit0.boxes.scout.h - 38.5) < 1.2, boxSummary(fit0.boxes.scout));
  check("army-hit-radius-24", fit0.boxes.army?.attrs?.["data-hit-radius-px"] === "24", fit0.boxes.army?.attrs);
  check("scout-hit-radius-24", fit0.boxes.scout?.attrs?.["data-hit-radius-px"] === "24", fit0.boxes.scout?.attrs);
  check("army-label-present", /Your Band/i.test(fit0.boxes.army?.title ?? ""), fit0.boxes.army?.title);
  check("scout-label-present", /Frontier scout/i.test(fit0.boxes.scout?.title ?? ""), fit0.boxes.scout?.title);
  await page.screenshot(`${OUT}/40-viewport-fit-1264x805.png`);

  // Zoom-out must clamp at fit (the minimum zoom).
  await clickAria("Zoom out", 8);
  const minZoom = await measure();
  check("zoom-out-clamped-at-fit", Math.abs((minZoom.mapB?.zoom ?? 0) - (minZoom.mapB?.fitZoom ?? -1)) < 0.001, { zoom: minZoom.mapB?.zoom, fit: minZoom.mapB?.fitZoom });

  // Selection at low zoom: figure, ring and hit area. Click the actual anchor
  // (not the bbox centre) because the scout and host overlap at fit.
  await clickAt(fit0.boxes.scout.anchor.x, fit0.boxes.scout.anchor.y);
  const selScout = await measure();
  log("markers-selected-scout", { selectedUnit: selScout.mapB?.selectedUnit, scout: boxSummary(selScout.boxes.scout), rings: selScout.boxes.rings });
  check("scout-selectable-at-fit", selScout.mapB?.selectedUnit === "scout", selScout.mapB?.selectedUnit);
  check("scout-selection-ring-visible", selScout.boxes.rings.length >= 1, selScout.boxes.rings);
  check("selected-scout-bounded", !!selScout.boxes.scout && selScout.boxes.scout.w < 45 && selScout.boxes.scout.h < 60, boxSummary(selScout.boxes.scout));
  await page.screenshot(`${OUT}/41-scout-selected-fit.png`);

  // Clear selection on the right-hand sea, then hit the host 12 px below its
  // anchor (inside its 24 px hit radius, outside the scout's).
  await clickAt(fit0.container.right - 10, fit0.container.y + fit0.container.h / 2);
  await clickAt(fit0.boxes.army.anchor.x, fit0.boxes.army.anchor.y + 12);
  const selArmy = await measure();
  log("markers-selected-army", { selectedUnit: selArmy.mapB?.selectedUnit, army: boxSummary(selArmy.boxes.army), rings: selArmy.boxes.rings });
  check("army-selectable-at-fit", String(selArmy.mapB?.selectedUnit ?? "").startsWith("stationary:"), { selectedUnit: selArmy.mapB?.selectedUnit, panel: /Your army/i.test(await page.evaluate(`document.querySelector('[data-testid="unit-army-details"]')?.innerText ?? ''`)) });
  check("army-selection-ring-visible", selArmy.boxes.rings.length >= 1, selArmy.boxes.rings);
  await page.screenshot(`${OUT}/42-army-selected-fit.png`);

  // Click 20 px left of the scout anchor: outside the figure, inside the
  // documented 24 CSS-px hit radius, and outside the overlapping host's radius.
  await clickAt(fit0.container.right - 10, fit0.container.y + fit0.container.h / 2);
  await clickAt(fit0.boxes.scout.anchor.x - 20, fit0.boxes.scout.anchor.y);
  const hitScout = await measure();
  check("scout-hit-area-20px-at-fit", hitScout.mapB?.selectedUnit === "scout", { selectedUnit: hitScout.mapB?.selectedUnit, dx: -20 });

  // Intermediate (4 clicks) and high (8 clicks) zoom.
  await reloadMap();
  await clickAria("Zoom in", 4);
  const zMid = await measure();
  log("markers-intermediate", { zoom: zMid.mapB?.zoom, scale: zMid.mapSvg?.w, army: boxSummary(zMid.boxes.army), scout: boxSummary(zMid.boxes.scout) });
  check("intermediate-zoom-reached", (zMid.mapB?.zoom ?? 0) > (zMid.mapB?.fitZoom ?? 0) * 3, zMid.mapB?.zoom);
  check("intermediate-army-screen-constant", !!zMid.boxes.army && Math.abs(zMid.boxes.army.w - fit0.boxes.army.w) < 1 && Math.abs(zMid.boxes.army.h - fit0.boxes.army.h) < 1, { fit: boxSummary(fit0.boxes.army), mid: boxSummary(zMid.boxes.army) });
  check("intermediate-scout-screen-constant", !!zMid.boxes.scout && Math.abs(zMid.boxes.scout.w - fit0.boxes.scout.w) < 1 && Math.abs(zMid.boxes.scout.h - fit0.boxes.scout.h) < 1, { fit: boxSummary(fit0.boxes.scout), mid: boxSummary(zMid.boxes.scout) });
  await page.screenshot(`${OUT}/43-zoom-intermediate.png`);

  await clickAria("Zoom in", 4);
  const zHigh = await measure();
  log("markers-high", { zoom: zHigh.mapB?.zoom, army: boxSummary(zHigh.boxes.army), scout: boxSummary(zHigh.boxes.scout) });
  check("high-zoom-reached", (zHigh.mapB?.zoom ?? 0) > (zHigh.mapB?.fitZoom ?? 0) * 8, zHigh.mapB?.zoom);
  check("high-army-screen-constant", !!zHigh.boxes.army && Math.abs(zHigh.boxes.army.w - fit0.boxes.army.w) < 1 && Math.abs(zHigh.boxes.army.h - fit0.boxes.army.h) < 1, { fit: boxSummary(fit0.boxes.army), high: boxSummary(zHigh.boxes.army) });
  check("high-scout-screen-constant", !!zHigh.boxes.scout && Math.abs(zHigh.boxes.scout.w - fit0.boxes.scout.w) < 1 && Math.abs(zHigh.boxes.scout.h - fit0.boxes.scout.h) < 1, { fit: boxSummary(fit0.boxes.scout), high: boxSummary(zHigh.boxes.scout) });
  await page.screenshot(`${OUT}/44-zoom-high.png`);

  // Max zoom, centered on the scout so the screenshot is meaningful.
  await reloadMap();
  let mFit = await measure();
  const cr0 = mFit.container;
  if (mFit.boxes.scout) {
    await drag(mFit.boxes.scout.cx, mFit.boxes.scout.cy - 6, cr0.x + cr0.w / 2, cr0.y + cr0.h / 2);
    await sleep(400);
  }
  await clickAria("Zoom in", 12);
  const zMax = await measure();
  log("markers-max", { zoom: zMax.mapB?.zoom, army: boxSummary(zMax.boxes.army), scout: boxSummary(zMax.boxes.scout) });
  check("max-zoom-reached", (zMax.mapB?.zoom ?? 0) >= 39.9, zMax.mapB?.zoom);
  check("max-army-screen-constant", !!zMax.boxes.army && Math.abs(zMax.boxes.army.w - fit0.boxes.army.w) < 1.2 && Math.abs(zMax.boxes.army.h - fit0.boxes.army.h) < 1.2, { fit: boxSummary(fit0.boxes.army), max: boxSummary(zMax.boxes.army) });
  check("max-scout-screen-constant", !!zMax.boxes.scout && Math.abs(zMax.boxes.scout.w - fit0.boxes.scout.w) < 1.2 && Math.abs(zMax.boxes.scout.h - fit0.boxes.scout.h) < 1.2, { fit: boxSummary(fit0.boxes.scout), max: boxSummary(zMax.boxes.scout) });
  check("marker-bounded-at-max", !!zMax.boxes.scout && zMax.boxes.scout.w < 45 && zMax.boxes.scout.h < 60, boxSummary(zMax.boxes.scout));
  await page.screenshot(`${OUT}/45-zoom-max-centered-scout.png`);

  // -----------------------------------------------------------------------
  // Moving army: measure the real march marker after a trusted return order.
  // -----------------------------------------------------------------------
  await reloadMap();
  const armyStart = await measure();
  await clickAt(armyStart.boxes.army.anchor.x, armyStart.boxes.army.anchor.y + 12);
  const panelArmy = await page.evaluate(`(()=>{const el=document.querySelector('[data-testid="unit-army-details"]');return el?el.innerText:null})()`);
  check("moving-step-panel-ready", /Return to Kingdom/i.test(panelArmy ?? ""), panelArmy?.slice(0, 200));
  await clickTS("unit-return-army");
  await page.waitFor(`!!document.querySelector('[data-testid="moving-army"][data-outgoing="1"]')`, 8000);
  await sleep(150);
  const movFit = await measure();
  log("markers-moving-fit", { zoom: movFit.mapB?.zoom, moving: boxSummary(movFit.boxes.moving) });
  check("moving-marker-visible", !!movFit.boxes.moving, boxSummary(movFit.boxes.moving));
  check("moving-marker-bounded-at-fit", !!movFit.boxes.moving && movFit.boxes.moving.w < 60 && movFit.boxes.moving.h < 70, boxSummary(movFit.boxes.moving));
  check("moving-hit-radius-26", movFit.boxes.moving?.attrs?.["data-hit-radius-px"] === "26", movFit.boxes.moving?.attrs);
  await page.screenshot(`${OUT}/46-moving-army-fit.png`);

  // Center the marching marker and zoom in while it is still en route.
  if (movFit.boxes.moving) {
    const crM = movFit.container;
    await drag(movFit.boxes.moving.cx, movFit.boxes.moving.cy - 6, crM.x + crM.w / 2, crM.y + crM.h / 2);
    await clickAria("Zoom in", 6);
    const movHigh = await measure();
    log("markers-moving-high", { zoom: movHigh.mapB?.zoom, moving: boxSummary(movHigh.boxes.moving) });
    check("moving-marker-bounded-at-high", !!movHigh.boxes.moving && movHigh.boxes.moving.w < 60 && movHigh.boxes.moving.h < 70, boxSummary(movHigh.boxes.moving));
    await page.screenshot(`${OUT}/47-moving-army-high-zoom.png`);
  }

  // -----------------------------------------------------------------------
  // Viewport fit across sizes/aspect ratios.
  // -----------------------------------------------------------------------
  await reloadMap();
  const sizes = [
    ["min-1024x700", 1024, 700],
    ["fit-1264x805", 1264, 805],
    ["square-1000x1000", 1000, 1000],
    ["tall-900x1000", 900, 1000],
    ["wide-1600x900", 1600, 900],
    ["ultrawide-2200x900", 2200, 900],
    ["verywide-2560x1080", 2560, 1080],
  ];
  for (const [label, w, h] of sizes) {
    await page.setViewport(w, h);
    await sleep(900);
    const m = await measure();
    log(`viewport-${label}`, { container: m.container, viewBox: m.viewBox, coverage: m.coverage, edges: { left: m.edgeLeft, right: m.edgeRight } });
    assessViewport(label, m);
    await page.screenshot(`${OUT}/50-${label}.png`);
  }

  // -----------------------------------------------------------------------
  // Resize while zoomed: viewBox/aspect must follow, zoom/pan must survive.
  // -----------------------------------------------------------------------
  await page.setViewport(1264, 805);
  await sleep(700);
  await reloadMap();
  const rz0 = await measure();
  if (rz0.boxes.scout) {
    await drag(rz0.boxes.scout.cx, rz0.boxes.scout.cy - 6, rz0.container.x + rz0.container.w / 2, rz0.container.y + rz0.container.h / 2);
  }
  await clickAria("Zoom in", 6);
  const rzBefore = await measure();
  log("resize-zoomed-before", { zoom: rzBefore.mapB?.zoom, viewBox: rzBefore.viewBox, scout: boxSummary(rzBefore.boxes.scout) });
  check("resize-setup-zoomed", (rzBefore.mapB?.zoom ?? 0) > (rzBefore.mapB?.fitZoom ?? 0) * 3, rzBefore.mapB?.zoom);
  await page.screenshot(`${OUT}/51-resize-zoomed-1264x805.png`);

  await page.setViewport(2200, 900);
  await sleep(900);
  const rzWide = await measure();
  log("resize-zoomed-wide", { zoom: rzWide.mapB?.zoom, viewBox: rzWide.viewBox, scout: boxSummary(rzWide.boxes.scout), edges: { left: rzWide.edgeLeft, right: rzWide.edgeRight } });
  assessViewport("resize-zoomed-2200x900", rzWide);
  check("resize-wide-preserves-zoom", Math.abs((rzWide.mapB?.zoom ?? 0) - (rzBefore.mapB?.zoom ?? -1)) < 0.02, { before: rzBefore.mapB?.zoom, after: rzWide.mapB?.zoom });
  check("resize-wide-viewbox-aspect", rzWide.vbAspect !== null && Math.abs(rzWide.aspect - rzWide.vbAspect) < 0.002, { aspect: rzWide.aspect, vbAspect: rzWide.vbAspect });
  check("resize-wide-scout-still-visible", !!rzWide.boxes.scout && rzWide.boxes.scout.cx > rzWide.container.x && rzWide.boxes.scout.cx < rzWide.container.right && rzWide.boxes.scout.cy > rzWide.container.y && rzWide.boxes.scout.cy < rzWide.container.bottom, boxSummary(rzWide.boxes.scout));
  await page.screenshot(`${OUT}/52-resize-zoomed-2200x900.png`);

  await page.setViewport(900, 1000);
  await sleep(900);
  const rzTall = await measure();
  log("resize-zoomed-tall", { zoom: rzTall.mapB?.zoom, viewBox: rzTall.viewBox, scout: boxSummary(rzTall.boxes.scout), edges: { left: rzTall.edgeLeft, right: rzTall.edgeRight } });
  assessViewport("resize-zoomed-900x1000", rzTall);
  check("resize-tall-preserves-zoom", Math.abs((rzTall.mapB?.zoom ?? 0) - (rzBefore.mapB?.zoom ?? -1)) < 0.02, { before: rzBefore.mapB?.zoom, after: rzTall.mapB?.zoom });
  check("resize-tall-viewbox-aspect", rzTall.vbAspect !== null && Math.abs(rzTall.aspect - rzTall.vbAspect) < 0.002, { aspect: rzTall.aspect, vbAspect: rzTall.vbAspect });
  await page.screenshot(`${OUT}/53-resize-zoomed-900x1000.png`);

  await page.setViewport(1264, 805);
  await sleep(700);
  const rzBack = await measure();
  log("resize-zoomed-back", { zoom: rzBack.mapB?.zoom, viewBox: rzBack.viewBox });
  check("resize-back-preserves-zoom", Math.abs((rzBack.mapB?.zoom ?? 0) - (rzBefore.mapB?.zoom ?? -1)) < 0.02, { before: rzBefore.mapB?.zoom, after: rzBack.mapB?.zoom });

  results.finishedAt = new Date().toISOString();
  results.ok = Object.values(results.checks).every((c) => c.ok);
  save();
  console.log("DONE", results.ok ? "ALL PASS" : "FAILURES", JSON.stringify(results.checks, null, 2));
} catch (e) {
  results.error = String(e?.stack ?? e);
  results.finishedAt = new Date().toISOString();
  save();
  console.error("ERROR", e);
  process.exitCode = 1;
} finally {
  await page.close();
}
