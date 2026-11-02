// QA-only: measure army/scout marker screen size and world footprint across
// every zoom step in the isolated QA app. Writes JSON + screenshots for the
// before/after comparison. Uses the visible CDP Chrome (no new windows).
import { mkdirSync, writeFileSync } from "node:fs";
import { connectPage, loginIfNeeded } from "./cdp.mjs";

const prefix = process.argv[2] ?? "before";
const OUT = "qa/evidence-marker-zoom";
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const result = { prefix, startedAt: new Date().toISOString(), steps: [], checks: {} };
const save = () => writeFileSync(`${OUT}/${prefix}-zoom.json`, JSON.stringify(result, null, 2));

const page = await connectPage();
try {
  await loginIfNeeded(page, "phase291browser@example.com", "Phase281!qa");
  await sleep(1200);

  async function clickAria(label) {
    const p = await page.evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===${JSON.stringify(label)});if(!b)return null;const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,disabled:!!b.disabled};})()`);
    if (!p) throw new Error("missing aria " + label);
    if (!p.disabled) await page.click(p.x, p.y);
    await sleep(260);
    return p;
  }

  async function measure(label) {
    const raw = await page.evaluate(`(() => {
      const mb = window.__mapB || {};
      const ov = document.querySelector('[data-testid="unit-motion-overlay"]');
      const mapSvg = document.querySelector('svg[aria-label="World map"]');
      const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x:+r.x.toFixed(2), y:+r.y.toFixed(2), w:+r.width.toFixed(2), h:+r.height.toFixed(2), cx:+(r.x+r.width/2).toFixed(2), cy:+(r.y+r.height/2).toFixed(2) }; };
      const ctm = ov ? ov.getScreenCTM() : null;
      const mapScale = ctm ? Math.hypot(ctm.a, ctm.b) : null;
      const vb = (mb.viewBox || '0 0 0 0').split(/\\s+/).map(Number);
      const unitsPerPx = mb.size && mb.size.h > 0 ? vb[3] / mb.size.h : null;
      const container = mapSvg ? mapSvg.parentElement.getBoundingClientRect() : null;
      const marker = (testid) => {
        const el = document.querySelector('[data-testid="' + testid + '"]');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        const m = el.getScreenCTM();
        const t = el.getAttribute('transform') || '';
        const tm = /translate\\(([-\\d.]+)[ ,]+([-\\d.]+)\\)/.exec(t);
        return {
          rect: rect(el),
          anchorScreen: m ? { x:+m.e.toFixed(2), y:+m.f.toFixed(2) } : null,
          world: tm ? { x:+Number(tm[1]).toFixed(3), y:+Number(tm[2]).toFixed(3) } : null,
          regionKey: el.getAttribute('data-region-key'),
          selected: el.getAttribute('data-selected'),
          transform: t,
        };
      };
      const region = (id) => {
        const el = document.getElementById(id);
        if (!el) return null;
        const b = el.getBBox();
        return { worldW:+b.width.toFixed(3), worldH:+b.height.toFixed(3), screenW:+(b.width*mapScale).toFixed(2), screenH:+(b.height*mapScale).toFixed(2) };
      };
      return JSON.stringify({
        at: new Date().toISOString(),
        viewport: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio },
        map: { zoom: mb.zoom, fitZoom: mb.fitZoom, size: mb.size, viewBox: mb.viewBox, pan: mb.pan, selectedUnit: mb.selectedUnit, fogDetail: mb.fogDetail },
        mapScale,
        unitsPerPx,
        container: container ? { x:+container.x.toFixed(2), y:+container.y.toFixed(2), w:+container.width.toFixed(2), h:+container.height.toFixed(2) } : null,
        scout: marker('scout-marker'),
        army: marker('stationary-army'),
        moving: marker('moving-army'),
        selectionRings: document.querySelectorAll('[data-testid="unit-selection-ring"]').length,
        scoutRegionShape: region('region-4720'),
        armyRegionShape: region('region-5731'),
        overlay: !!ov,
      });
    })()`);
    const data = JSON.parse(raw);
    data.label = label;
    result.steps.push(data);
    console.log("MEASURE", label, JSON.stringify({
      zoom: data.map.zoom,
      mapScale: data.mapScale,
      army: data.army && { w: data.army.rect.w, h: data.army.rect.h, worldX: data.army.world?.x, worldY: data.army.world?.y },
      scout: data.scout && { w: data.scout.rect.w, h: data.scout.rect.h, worldX: data.scout.world?.x, worldY: data.scout.world?.y },
    }));
    save();
    return data;
  }

  async function drag(fromX, fromY, toX, toY) {
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: fromX, y: fromY, button: "none" });
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: fromX, y: fromY, button: "left", buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 16; i++) {
      const t = i / 16;
      await page.send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: fromX + (toX - fromX) * t,
        y: fromY + (toY - fromY) * t,
        button: "left",
        buttons: 1,
      });
      await sleep(18);
    }
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: toX, y: toY, button: "left", buttons: 0, clickCount: 1 });
    await sleep(450);
  }

  async function centerOn(testid) {
    const p = await page.evaluate(`(()=>{
      const el=document.querySelector('[data-testid="${testid}"]'); if(!el) return null;
      const m=el.getScreenCTM(); const wrap=document.querySelector('svg[aria-label="World map"]').parentElement; const r=wrap.getBoundingClientRect();
      return {sx:m.e, sy:m.f, cx:r.x+r.width/2, cy:r.y+r.height/2, left:r.x, top:r.y, right:r.right, bottom:r.bottom};
    })()`);
    if (!p) throw new Error("no marker " + testid);
    const dx = p.cx - p.sx;
    const dy = p.cy - p.sy;
    // Keep each drag inside the map viewport; the map clamps pan itself.
    const fromX = p.cx;
    const fromY = p.cy;
    const toX = Math.min(p.right - 8, Math.max(p.left + 8, fromX + dx));
    const toY = Math.min(p.bottom - 8, Math.max(p.top + 8, fromY + dy));
    await drag(fromX, fromY, toX, toY);
    return { dx, dy, toX, toY };
  }

  // Always start from the true fit (min zoom).
  await clickAria("Reset zoom");
  await sleep(600);

  const fit = await measure("fit");
  await page.screenshot(`${OUT}/${prefix}-fit.png`);

  // Walk every zoom step until maximum, recording each one.
  for (let i = 1; i <= 14; i++) {
    const beforeZoom = (await page.evaluate("window.__mapB ? window.__mapB.zoom : null"));
    const btn = await page.evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')==='Zoom in');return b?{disabled:!!b.disabled}:null;})()`);
    if (!btn || btn.disabled) break;
    await clickAria("Zoom in");
    await sleep(320);
    const actual = await page.evaluate("window.__mapB ? window.__mapB.zoom : null");
    if (!(actual > beforeZoom + 1e-6)) break;
    await measure(`step-${i}`);
  }

  await page.screenshot(`${OUT}/${prefix}-max.png`);

  // Verify selection at minimum zoom: scout first, then army.
  await clickAria("Reset zoom");
  await sleep(600);
  const sel = {};
  for (const [name, testid] of [["scout", "scout-marker"], ["army", "stationary-army"]]) {
    const pos = await page.evaluate(`(()=>{const el=document.querySelector('[data-testid="${testid}"]');if(!el)return null;const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    if (!pos) { sel[name] = { clicked: false, reason: "marker missing" }; continue; }
    await page.click(pos.x, pos.y);
    await sleep(500);
    const selected = await page.evaluate("window.__mapB ? window.__mapB.selectedUnit : null");
    const panel = await page.evaluate(`(()=>{const p=document.querySelector('[data-testid="unit-panel"]');return p?{kind:p.getAttribute('data-unit-kind'),id:p.getAttribute('data-unit-id'),text:p.innerText.slice(0,300)}:null;})()`);
    sel[name] = { clicked: true, at: pos, selected, panel };
    await page.screenshot(`${OUT}/${prefix}-select-${name}-fit.png`);
    // Clear via the sea in the bottom-right corner of the map viewport.
    const c = await page.evaluate(`(()=>{const r=document.querySelector('svg[aria-label="World map"]').parentElement.getBoundingClientRect();return {x:r.right-30,y:r.bottom-30};})()`);
    await page.click(c.x, c.y);
    await sleep(300);
  }
  result.checks.selectionAtFit = sel;

  // Max-zoom visual: pan each marker to the viewport centre, then zoom in.
  for (const [name, testid] of [["army", "stationary-army"], ["scout", "scout-marker"]]) {
    await clickAria("Reset zoom");
    await sleep(600);
    const centered = await centerOn(testid);
    for (let i = 0; i < 14; i++) {
      const btn = await page.evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')==='Zoom in');return b?{disabled:!!b.disabled}:null;})()`);
      if (!btn || btn.disabled) break;
      await clickAria("Zoom in");
      await sleep(300);
    }
    const maxState = await measure(`max-centered-${name}`);
    const ring = await page.evaluate(`(()=>{const el=document.querySelector('[data-testid="${testid}"]');if(!el)return null;const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,w:r.width,h:r.height};})()`);
    if (ring) {
      await page.click(ring.x, ring.y);
      await sleep(450);
      const selected = await page.evaluate("window.__mapB ? window.__mapB.selectedUnit : null");
      result.checks[`selectionAtMax-${name}`] = { selected, ring };
      await page.screenshot(`${OUT}/${prefix}-max-${name}-selected.png`);
    }
    result.checks[`centerDelta-${name}`] = {
      requested: centered,
      anchor: name === "army" ? maxState.army?.anchorScreen : maxState.scout?.anchorScreen,
      container: maxState.container,
    };
  }

  result.finishedAt = new Date().toISOString();
  save();
  console.log("RESULT", `${OUT}/${prefix}-zoom.json`, "steps", result.steps.length);
} finally {
  page.close();
}
