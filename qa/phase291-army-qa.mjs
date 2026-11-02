// QA-only real-browser evidence for Phase 29A army return continuity.
// The host starts stationary in the field (fixture). We zoom to max, order the
// real "Return to Kingdom" march with a trusted click, then sample the moving
// marker against the stationary slot at launch, during pan/resize/reload, and
// at arrival. Real server clock: one edge = 30s.
import { writeFileSync, mkdirSync } from "node:fs";
import { connectPage, loginIfNeeded } from "./cdp.mjs";

const OUT = "qa/evidence-phase291";
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = { startedAt: new Date().toISOString(), steps: [], checks: {} };
const save = () => writeFileSync(`${OUT}/army-qa.json`, JSON.stringify(results, null, 2));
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
  await loginIfNeeded(page, "phase291browser@example.com", "Phase281!qa");
  await page.setViewport(1264, 805);
  await page.evaluate("location.reload()");
  await page.waitFor(`location.pathname==='/map' && !!document.querySelector('[data-testid="stationary-army"][data-mine="1"]')`, 25000);
  await sleep(1200);

  async function api(path) {
    return page.evaluate(`fetch(${JSON.stringify(path)},{credentials:'include'}).then(r=>r.json())`);
  }
  async function attacks() {
    return (await api("/api/attacks")).data;
  }
  async function markerInfo(selector) {
    return page.evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)return null;const r=el.getBoundingClientRect();const tr=el.getAttribute('transform')||'';const m=tr.match(/translate\\(([-0-9.eE]+)[ ,]+([-0-9.eE]+)\\)/);const attrs={};for(const a of el.attributes)if(a.name.startsWith('data-'))attrs[a.name]=a.value;return {rect:{x:+r.x.toFixed(2),y:+r.y.toFixed(2),w:+r.width.toFixed(2),h:+r.height.toFixed(2),cx:+(r.x+r.width/2).toFixed(2),cy:+(r.y+r.height/2).toFixed(2)},world:m?{x:+m[1],y:+m[2]}:null,attrs};})()`);
  }
  async function mapState() {
    return page.evaluate(`(()=>{const m=window.__mapB||null;const svg=document.querySelector('svg[aria-label="World map"]');const ctm=svg?svg.getScreenCTM():null;return {zoom:m?.zoom,fitZoom:m?.fitZoom,viewBox:m?.viewBox,pan:m?.pan,selectedUnit:m?.selectedUnit,marches:m?.marches,armies:m?.armies,scale:ctm?ctm.a:null};})()`);
  }
  async function clickTestId(id) {
    const p = await page.evaluate(`(()=>{const el=document.querySelector('[data-testid="${id}"]');if(!el)return null;const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,disabled:!!el.disabled,text:el.textContent};})()`);
    if (!p) throw new Error("missing " + id);
    if (p.disabled) return { ...p, clicked: false };
    await page.click(p.x, p.y);
    return { ...p, clicked: true };
  }
  async function clickMarker(selector) {
    const p = await markerInfo(selector);
    if (!p) throw new Error("marker missing " + selector);
    await page.click(p.rect.cx, p.rect.cy - 6);
    await sleep(500);
    return p;
  }
  async function drag(fromX, fromY, toX, toY) {
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: fromX, y: fromY, button: "none" });
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: fromX, y: fromY, button: "left", buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 10; i++) {
      const t = i / 10;
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: fromX + (toX - fromX) * t, y: fromY + (toY - fromY) * t, button: "left", buttons: 1 });
      await sleep(20);
    }
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: toX, y: toY, button: "left", buttons: 0, clickCount: 1 });
    await sleep(400);
  }
  async function clickAria(label) {
    const p = await page.evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===${JSON.stringify(label)});if(!b)return null;const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,disabled:!!b.disabled};})()`);
    if (!p) throw new Error("missing aria " + label);
    if (!p.disabled) await page.click(p.x, p.y);
    await sleep(180);
  }
  async function installRecorder() {
    await page.evaluate(`(()=>{
      if(window.__qaNet) return;
      window.__qaNet=[];
      const orig=window.fetch;
      window.fetch=async (...a)=>{
        const [u,o]=a;const rec={url:String(u),method:(o&&o.method)||'GET',body:o&&o.body||null,at:Date.now()};
        try{const r=await orig(...a);rec.status=r.status;try{rec.json=await r.clone().json()}catch{}window.__qaNet.push(rec);return r;}
        catch(e){rec.error=String(e);window.__qaNet.push(rec);throw e;}
      };
    })()`);
  }

  // Baseline: host standing in the field region.
  const startArmy = await markerInfo('[data-testid="stationary-army"][data-mine="1"]');
  const startMap = await mapState();
  log("0-start", { marker: startArmy, map: startMap });
  check("stationary-army-in-field", startArmy?.attrs?.["data-region-key"] === "region-4003", startArmy?.attrs);
  check("army-strength-5", startArmy?.attrs?.["data-strength"] === "5", startArmy?.attrs);

  const attacksBefore = await attacks();
  const moveRowsBefore = attacksBefore.filter((a) => a.kind === "MOVE" && a.fromRegion === "region-4003" && a.toRegion === "region-4662").length;
  log("0-attacks", { total: attacksBefore.length, moveRowsBefore });

  // Select the host at fit, then center + max zoom for visible continuity.
  await clickMarker('[data-testid="stationary-army"][data-mine="1"]');
  const panelText = await page.evaluate(`(()=>{const el=document.querySelector('[data-testid="unit-army-details"]');return el?el.innerText:document.body.innerText.split('\\n').slice(-25).join('\\n')})()`);
  log("0-panel", panelText);
  check("panel-offers-return", /Return to Kingdom/.test(panelText ?? ""), panelText?.slice(0, 300));
  await page.screenshot(`${OUT}/30-army-selected-in-field.png`);

  const svgBox = await page.evaluate(`(()=>{const r=document.querySelector('svg[aria-label="World map"]').getBoundingClientRect();return {cx:r.x+r.width/2,cy:r.y+r.height/2};})()`);
  let mi = await markerInfo('[data-testid="stationary-army"][data-mine="1"]');
  await drag(mi.rect.cx, mi.rect.cy, svgBox.cx, svgBox.cy);
  for (let i = 0; i < 10; i++) await clickAria("Zoom in");
  await sleep(500);
  await clickMarker('[data-testid="stationary-army"][data-mine="1"]');
  const zoomMap = await mapState();
  const stationary = await markerInfo('[data-testid="stationary-army"][data-mine="1"]');
  log("1-zoom", { map: zoomMap, stationary });
  check("zoomed-high", zoomMap.zoom > 8, zoomMap.zoom);
  check("stationary-visible-at-zoom", !!stationary, stationary?.attrs);
  const stationaryRect = stationary.rect;
  await page.screenshot(`${OUT}/31-army-at-max-zoom-before-return.png`);

  // Trusted click on the real return command.
  await installRecorder();
  const clickAt = Date.now();
  const click = await clickTestId("unit-return-army");
  check("clicked-return-army", click.clicked && click.text === "Return to Kingdom", click);
  await page.waitFor(`!!document.querySelector('[data-testid="moving-army"][data-outgoing="1"]')`, 8000);
  const appearedAt = Date.now();

  // Sample the moving marker and the last known stationary slot over the
  // handoff window. The old implementation jumped ~34px on the first frame.
  const samples = [];
  for (let i = 0; i < 22; i++) {
    const mv = await markerInfo('[data-testid="moving-army"][data-outgoing="1"]');
    if (mv) samples.push({ t: Date.now() - clickAt, rect: mv.rect, world: mv.world, attrs: mv.attrs });
    await sleep(55);
  }
  const first = samples[0];
  const last = samples[samples.length - 1];
  const steps = samples.slice(1).map((s, i) => Math.hypot(s.rect.cx - samples[i].rect.cx, s.rect.cy - samples[i].rect.cy));
  const maxStep = steps.length ? Math.max(...steps) : null;
  const dStart = first ? Math.hypot(first.rect.cx - stationaryRect.cx, first.rect.cy - stationaryRect.cy) : null;
  const dEnd = last ? Math.hypot(last.rect.cx - stationaryRect.cx, last.rect.cy - stationaryRect.cy) : null;
  log("2-launch-samples", { appearedMs: appearedAt - clickAt, first, last, maxStep, dStart, dEnd, sampleCount: samples.length });
  check("moving-marker-appears", !!first, { appearedMs: appearedAt - clickAt });
  // The very first rendered frame is blended from the stationary slot; any
  // residual gap is only the elapsed fraction of the 700 ms handoff.
  check("launch-no-instant-teleport", dStart !== null && dStart < 20, { dStart, appearedMs: appearedAt - clickAt });
  // Frame-to-frame the figure glides (<=6px), it never snaps 34px.
  check("launch-frame-continuity", maxStep !== null && maxStep < 8, { maxStep, steps });
  // After the handoff the offset is removed: the marker sits on the raw route
  // anchor, ~34px from the old stationary slot.
  check("handoff-offset-removed", dEnd !== null && dEnd > 20, { dEnd });
  await page.screenshot(`${OUT}/32-army-return-launched.png`);

  const events = await page.evaluate(`(window.__qaNet||[]).filter(r=>r.url.includes('/api/attacks')&&r.method==='POST')`);
  log("2-network", events);
  const launchNet = events.find((r) => r.url === "/api/attacks/return");
  const ack = launchNet?.json?.data;
  const marchId = ack?.attackId;
  check("server-confirmed-march", launchNet?.status === 200 && !!marchId && ack?.status === "LAUNCHED", ack);
  const marchRoute = ack?.path ?? [];

  const active = (await attacks()).find((a) => a.id === marchId);
  log("2-march-row", active);
  check("march-is-real-move", active?.kind === "MOVE" && active?.status === "MARCHING" && active?.fromRegion === "region-4003" && active?.toRegion === "region-4662", active);
  check("march-route-valid-shape", Array.isArray(marchRoute) && marchRoute[0] === "region-4003" && marchRoute[marchRoute.length - 1] === "region-4662", marchRoute);
  check("march-not-teleported", !!ack?.departsAt && !!ack?.arrivesAt && Date.parse(ack.arrivesAt) > Date.parse(ack.departsAt), { departsAt: ack?.departsAt, arrivesAt: ack?.arrivesAt });

  // Pan while marching: unit stays on its real world position.
  const beforePan = await markerInfo('[data-testid="moving-army"][data-outgoing="1"]');
  const vbBefore = (await mapState()).viewBox;
  await drag(svgBox.cx + 120, svgBox.cy + 80, svgBox.cx + 20, svgBox.cy + 10);
  const afterPan = await markerInfo('[data-testid="moving-army"][data-outgoing="1"]');
  const vbAfter = (await mapState()).viewBox;
  log("3-pan", { beforePan, afterPan, vbBefore, vbAfter });
  check("march-persists-across-pan", afterPan?.attrs?.["data-march-id"] === marchId, { id: afterPan?.attrs?.["data-march-id"] });
  check("pan-actually-changed-view", vbBefore !== vbAfter, { vbBefore, vbAfter });
  check("marker-follows-world-not-screen", !!afterPan && Math.hypot(afterPan.rect.cx - beforePan.rect.cx, afterPan.rect.cy - beforePan.rect.cy) > 30, {
    dx: afterPan && beforePan ? afterPan.rect.cx - beforePan.rect.cx : null,
  });
  await page.screenshot(`${OUT}/33-army-marching-after-pan.png`);

  // Resize while marching.
  await page.setViewport(1600, 900);
  await sleep(700);
  const afterResize = await markerInfo('[data-testid="moving-army"][data-outgoing="1"]');
  const resizeMap = await mapState();
  log("4-resize", { afterResize, map: resizeMap });
  check("march-persists-across-resize", afterResize?.attrs?.["data-march-id"] === marchId, { id: afterResize?.attrs?.["data-march-id"] });
  check("marker-position-updated-on-resize", !!afterResize, afterResize?.rect);
  await page.screenshot(`${OUT}/34-army-marching-resized-1600x900.png`);

  // Reload mid-march: same persisted march/arrival, still mid-route.
  await page.evaluate("location.reload()");
  await page.waitFor(`location.pathname==='/map' && !!document.querySelector('[data-testid="moving-army"][data-outgoing="1"]')`, 25000);
  await sleep(1200);
  const afterReload = await markerInfo('[data-testid="moving-army"][data-outgoing="1"]');
  const reloadActive = (await attacks()).find((a) => a.id === marchId);
  log("5-reload", { afterReload, reloadActive });
  check("march-persists-across-reload", afterReload?.attrs?.["data-march-id"] === marchId && reloadActive?.status === "MARCHING", {
    id: afterReload?.attrs?.["data-march-id"],
    status: reloadActive?.status,
  });
  check("reload-keeps-arrival-time", reloadActive?.arrivesAt === active?.arrivesAt, { before: active?.arrivesAt, after: reloadActive?.arrivesAt });
  await page.screenshot(`${OUT}/35-army-marching-after-reload.png`);

  // Sample near arrival to prove the marker lands in the destination's
  // stationary slot (the same screen-space offset is blended back in).
  const arrivalAt = Date.parse(active.arrivesAt);
  const preArrivalWait = arrivalAt - 900 - Date.now();
  if (preArrivalWait > 0) await sleep(preArrivalWait);
  const preArrival = [];
  for (let i = 0; i < 20; i++) {
    const mv = await markerInfo('[data-testid="moving-army"][data-outgoing="1"]');
    if (mv) preArrival.push({ t: Date.now() - arrivalAt, rect: mv.rect });
    await sleep(60);
  }
  const lastMoving = preArrival[preArrival.length - 1];
  log("6-arrival-approach", { preArrival, lastMoving });

  await page.waitFor(`!document.querySelector('[data-testid="moving-army"][data-outgoing="1"]')`, 20000);
  await sleep(900);
  const arrived = await markerInfo('[data-testid="stationary-army"][data-mine="1"]');
  const arrivedMap = await mapState();
  const attacksAfter = await attacks();
  const resolved = attacksAfter.find((a) => a.id === marchId);
  const moveRowsAfter = attacksAfter.filter((a) => a.kind === "MOVE" && a.fromRegion === "region-4003" && a.toRegion === "region-4662").length;
  const armyDetail = (await api("/api/army")).data;
  log("6-arrival", { arrived, map: arrivedMap, resolved, moveRowsAfter, moveRowsBefore, units: armyDetail.units });
  check("arrived-stationary-at-capital", arrived?.attrs?.["data-region-key"] === "region-4662" && arrived?.attrs?.["data-strength"] === "5", arrived?.attrs);
  check("exactly-one-new-move-row", moveRowsAfter === moveRowsBefore + 1, { before: moveRowsBefore, after: moveRowsAfter });
  check("march-resolved-once", resolved?.status === "RESOLVED" && !!resolved?.resolvedAt, { status: resolved?.status, resolvedAt: resolved?.resolvedAt });
  check("composition-preserved", armyDetail.units?.length === 1 && armyDetail.units[0].type === "militia" && armyDetail.units[0].count === 5, armyDetail.units);
  if (lastMoving && arrived) {
    const dArrival = Math.hypot(lastMoving.rect.cx - arrived.rect.cx, lastMoving.rect.cy - arrived.rect.cy);
    log("6-arrival-continuity", { dArrival });
    check("arrival-no-teleport", dArrival < 22, { dArrival });
  }
  await page.setViewport(1264, 805);
  await sleep(500);
  await page.screenshot(`${OUT}/36-army-arrived-capital.png`);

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
