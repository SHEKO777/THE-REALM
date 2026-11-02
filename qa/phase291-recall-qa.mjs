// QA-only real-browser evidence for Phase 29A scout recall destinations.
// Uses the visible CDP Chrome logged into the isolated QA app (:5174 -> :3003,
// the_realm_test). Real missions run on real server clocks (10s/edge, 5s
// survey); every recall click below is a trusted browser click on the panel.
import { writeFileSync, mkdirSync } from "node:fs";
import { connectPage, loginIfNeeded } from "./cdp.mjs";

const OUT = "qa/evidence-phase291";
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = { startedAt: new Date().toISOString(), steps: [], checks: {} };
const save = () => writeFileSync(`${OUT}/recall-qa.json`, JSON.stringify(results, null, 2));
function log(step, data) {
  results.steps.push({ at: new Date().toISOString(), step, data });
  console.log("STEP", step, data ? JSON.stringify(data).slice(0, 500) : "");
  save();
}
function check(name, ok, detail) {
  results.checks[name] = { ok: !!ok, detail };
  console.log(ok ? "PASS" : "FAIL", name, detail ? JSON.stringify(detail).slice(0, 300) : "");
  save();
}

const page = await connectPage();
try {
  await loginIfNeeded(page, "phase291browser@example.com", "Phase281!qa");
  await page.setViewport(1264, 805);
  await sleep(800);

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
  async function scoutState() {
    const j = await api("/api/world/scout");
    return j.data;
  }
  async function waitScout(pred, timeoutMs = 90_000) {
    const start = Date.now();
    let last;
    while (Date.now() - start < timeoutMs) {
      last = await scoutState();
      if (pred(last)) return last;
      await sleep(1000);
    }
    throw new Error("waitScout timeout; last=" + JSON.stringify(last)?.slice(0, 400));
  }
  async function panelHtml() {
    return page.evaluate(`(()=>{const el=document.querySelector('[data-testid="unit-scout-details"]');return el?el.innerText:null})()`);
  }
  async function clickTestId(id) {
    const p = await page.evaluate(`(()=>{const el=document.querySelector('[data-testid="${id}"]');if(!el)return null;const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,disabled:!!el.disabled,w:r.width,h:r.height,text:el.textContent};})()`);
    if (!p) throw new Error("missing testid " + id);
    if (p.disabled) return { ...p, clicked: false };
    await page.click(p.x, p.y);
    return { ...p, clicked: true };
  }
  async function clickScoutMarker() {
    const p = await page.evaluate(`(()=>{const el=document.querySelector('[data-testid="scout-marker"]');if(!el)return null;const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,w:r.width,h:r.height};})()`);
    if (!p) throw new Error("scout marker not visible");
    await page.click(p.x, p.y - 6);
    await sleep(500);
    return p;
  }
  async function markerRect(testid) {
    return page.evaluate(`(()=>{const el=document.querySelector('[data-testid="${testid}"]');if(!el)return null;const r=el.getBoundingClientRect();const attrs={};for(const a of el.attributes) if(a.name.startsWith('data-')||a.name==='transform') attrs[a.name]=a.value;return {x:+r.x.toFixed(2),y:+r.y.toFixed(2),w:+r.width.toFixed(2),h:+r.height.toFixed(2),cx:+(r.x+r.width/2).toFixed(2),cy:+(r.y+r.height/2).toFixed(2),attrs};})()`);
  }
  async function drag(fromX, fromY, toX, toY) {
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: fromX, y: fromY, button: "none" });
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: fromX, y: fromY, button: "left", buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 12; i++) {
      const t = i / 12;
      await page.send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: fromX + (toX - fromX) * t,
        y: fromY + (toY - fromY) * t,
        button: "left",
        buttons: 1,
      });
      await sleep(20);
    }
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: toX, y: toY, button: "left", buttons: 0, clickCount: 1 });
    await sleep(400);
  }
  async function clickAria(label) {
    const p = await page.evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===${JSON.stringify(label)});if(!b)return null;const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,disabled:!!b.disabled};})()`);
    if (!p) throw new Error("missing aria " + label);
    if (!p.disabled) await page.click(p.x, p.y);
    await sleep(220);
    return p;
  }
  async function reloadMap() {
    await page.evaluate("location.reload()");
    await page.waitFor(`location.pathname==='/map' && !!document.querySelector('svg[aria-label="World map"]')`, 25000);
    await sleep(1200);
  }
  async function installRecorder() {
    await page.evaluate(`(()=>{
      if(window.__qaNet) return;
      window.__qaNet=[];
      const orig=window.fetch;
      window.fetch=async (...a)=>{
        const [u,o]=a; const rec={url:String(u),method:(o&&o.method)||'GET',body:o&&o.body||null,at:Date.now()};
        try{const r=await orig(...a);rec.status=r.status;try{rec.json=await r.clone().json()}catch{}window.__qaNet.push(rec);return r;}
        catch(e){rec.error=String(e);window.__qaNet.push(rec);throw e;}
      };
    })()`);
  }

  // -----------------------------------------------------------------------
  // Step 0 — idle scout with NO mission history: previous is unavailable.
  // -----------------------------------------------------------------------
  let s = await scoutState();
  log("0-state", { scout: s.scout, hq: s.hq, recall: s.recall, discovered: s.discoveredRegionKeys.length });
  check("previous-unavailable-at-start", s.recall.previousRegionKey === null && s.recall.canReturnToPrevious === false, s.recall);
  check("camp-available-with-hq", s.recall.canReturnToHq === true, s.recall.hqReason);

  await clickScoutMarker();
  const p0 = await panelHtml();
  await page.screenshot(`${OUT}/20-scout-panel-previous-unavailable.png`);
  check("panel-says-no-previous", !!p0 && /No previous region/i.test(p0), p0?.slice(0, 400));
  const btnPrev0 = await page.evaluate(`(()=>{const el=document.querySelector('[data-testid="unit-return-scout-previous"]');return el?{disabled:!!el.disabled,text:el.textContent,title:el.title}:null})()`);
  const btnCamp0 = await page.evaluate(`(()=>{const el=document.querySelector('[data-testid="unit-return-scout-camp"]');return el?{disabled:!!el.disabled,text:el.textContent,title:el.title}:null})()`);
  check("both-buttons-exist", !!btnPrev0 && !!btnCamp0, { prev: btnPrev0, camp: btnCamp0 });
  check("previous-disabled-camp-enabled", btnPrev0?.disabled === true && btnCamp0?.disabled === false, { prev: btnPrev0, camp: btnCamp0 });

  // No destination must be refused, never default to camp.
  const noDest = await post("/api/world/scout/recall", {});
  check("missing-destination-400-validation", noDest.status === 400 && noDest.body?.error?.code === "VALIDATION", noDest);
  const prevNoHistory = await post("/api/world/scout/recall", { destination: "previous" });
  check("previous-no-history-409", prevNoHistory.status === 409 && prevNoHistory.body?.error?.code === "NO_PREVIOUS_REGION", prevNoHistory);

  // -----------------------------------------------------------------------
  // Step 1 — run a REAL frontier mission from 6254 -> 5265, so the next
  // "previous" is a region the scout actually occupied (not the camp).
  // -----------------------------------------------------------------------
  const before = await scoutState();
  const beforeDiscovered = before.discoveredRegionKeys.length;
  const launch = await post("/api/world/scout/missions", { targetRegionKey: "region-5265" });
  log("1-launch", launch);
  check("launch-real-mission", launch.status === 200 && launch.body?.data?.mission?.status === "MOVING", launch.body?.data?.mission);
  const mission1 = launch.body.data.mission;
  const wait1 = Date.parse(mission1.discoveryEndsAt) + 1500 - Date.now();
  if (wait1 > 0) await sleep(wait1);
  const afterMission = await waitScout((st) => !st.mission && st.scout?.regionKey === "region-5265", 40_000);
  log("1-complete", { scout: afterMission.scout, recall: afterMission.recall, discovered: afterMission.discoveredRegionKeys.length });
  check("real-mission-arrived", afterMission.scout?.regionKey === "region-5265", afterMission.scout);
  check("previous-is-actual-field-region", afterMission.recall.previousRegionKey === "region-6254", afterMission.recall);
  check("previous-not-camp", afterMission.recall.previousRegionKey !== afterMission.hq?.regionKey, {
    previous: afterMission.recall.previousRegionKey,
    camp: afterMission.hq?.regionKey,
  });
  check("both-destinations-offered", afterMission.recall.canReturnToPrevious === true && afterMission.recall.canReturnToHq === true, afterMission.recall);
  check("mission-discovered-exactly-target", afterMission.discoveredRegionKeys.length === beforeDiscovered + 1, {
    before: beforeDiscovered,
    after: afterMission.discoveredRegionKeys.length,
  });

  await reloadMap();
  const panelMarker = await clickScoutMarker();
  const p1 = await panelHtml();
  await page.screenshot(`${OUT}/21-scout-panel-both-destinations.png`);
  check("panel-shows-previous-badge", !!p1 && /Previous · region-6254/.test(p1), p1?.slice(0, 500));
  check("panel-both-buttons-enabled", !!p1 && /Return to Previous Region/.test(p1) && /Return to Scout Camp/.test(p1), null);
  log("1-ui-marker", panelMarker);

  // -----------------------------------------------------------------------
  // Step 2 — center + max zoom so the return is visibly a journey.
  // -----------------------------------------------------------------------
  const svgBox = await page.evaluate(`(()=>{const r=document.querySelector('svg[aria-label="World map"]').getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,cx:r.x+r.width/2,cy:r.y+r.height/2};})()`);
  const mNow = await markerRect("scout-marker");
  await drag(mNow.cx, mNow.cy, svgBox.cx, svgBox.cy);
  for (let i = 0; i < 10; i++) await clickAria("Zoom in");
  await sleep(500);
  const zoomInfo = await page.evaluate(`(()=>{const m=window.__mapB||null;return m?{zoom:m.zoom,fitZoom:m.fitZoom,viewBox:m.viewBox,pan:m.pan}:null})()`);
  log("2-zoom", zoomInfo);
  check("reached-high-zoom", !!zoomInfo && zoomInfo.zoom > 8, zoomInfo);
  const mZoom = await markerRect("scout-marker");
  log("2-marker-at-zoom", mZoom);
  await page.screenshot(`${OUT}/22-scout-at-high-zoom-before-return.png`);

  // Install a fetch recorder for the recall request/response evidence.
  await installRecorder();

  // -----------------------------------------------------------------------
  // Step 3 — trusted click: Return to Previous Region (idle recall).
  // -----------------------------------------------------------------------
  const prevClick = await clickTestId("unit-return-scout-previous");
  check("clicked-return-previous", prevClick.clicked && prevClick.text === "Return to Previous Region", prevClick);
  await page.waitFor(`!!(window.__qaNet||[]).find(r=>r.url.includes('/api/world/scout/recall')&&r.method==='POST')`, 10000);
  await sleep(600);
  const net = await page.evaluate(`(window.__qaNet||[]).filter(r=>r.url.includes('/api/world/scout')&&r.method==='POST')`);
  log("3-network", net);
  const recallNet = net.find((r) => r.url.includes("/api/world/scout/recall"));
  check("request-body-explicit-previous", recallNet?.body === JSON.stringify({ destination: "previous" }), recallNet?.body);
  const ack = recallNet?.json?.data;
  check("ack-destination-previous", ack?.destination === "previous" && ack?.targetRegionKey === "region-6254", ack);
  check("ack-returning-mission", ack?.mission?.status === "RETURNING", ack?.mission);
  check("ack-route-starts-at-field", ack?.mission?.route?.[0] === "region-5265", ack?.mission?.route);
  check("ack-route-ends-at-previous", ack?.mission?.route?.[ack.mission.route.length - 1] === "region-6254", ack?.mission?.route);

  const pReturning = await panelHtml();
  await page.screenshot(`${OUT}/23-scout-returning-to-previous.png`);
  check("panel-returning-to-previous", !!pReturning && /Returning to previous region/i.test(pReturning), pReturning?.slice(0, 500));

  const sample0 = await markerRect("scout-marker");
  await sleep(1200);
  const sample1 = await markerRect("scout-marker");
  await sleep(2500);
  const sample2 = await markerRect("scout-marker");
  log("3-movement", { sample0, sample1, sample2 });
  check(
    "marker-moves-over-time",
    !!sample0 && !!sample2 && Math.hypot(sample2.cx - sample0.cx, sample2.cy - sample0.cy) > 3,
    { d1: sample0 && Math.hypot(sample1.cx - sample0.cx, sample1.cy - sample0.cy), d2: sample0 && Math.hypot(sample2.cx - sample0.cx, sample2.cy - sample0.cy) },
  );

  // Idempotent same destination; different destination is locked.
  const repeat = await post("/api/world/scout/recall", { destination: "previous" });
  check(
    "repeat-previous-idempotent",
    repeat.status === 200 && repeat.body?.data?.recalled === false && repeat.body?.data?.mission?.arrivesAt === ack?.mission?.arrivesAt,
    repeat.body?.data,
  );
  const locked = await post("/api/world/scout/recall", { destination: "hq" });
  check("different-destination-409-locked", locked.status === 409 && locked.body?.error?.code === "SCOUT_RETURN_LOCKED", locked);

  // Persistence across a real page refresh, mid-journey.
  const beforeReload = await scoutState();
  await reloadMap();
  const afterReload = await scoutState();
  check(
    "return-persists-across-refresh",
    afterReload.mission?.id === beforeReload.mission?.id && afterReload.mission?.arrivesAt === beforeReload.mission?.arrivesAt &&
      afterReload.mission?.status === "RETURNING" &&
      afterReload.mission?.targetRegionKey === "region-6254",
    { before: beforeReload.mission?.id, after: afterReload.mission?.id },
  );
  const markerAfterReload = await markerRect("scout-marker");
  await page.screenshot(`${OUT}/24-scout-returning-after-refresh.png`);
  check("marker-visible-after-refresh", !!markerAfterReload, markerAfterReload);

  // Arrival: exactly once, at the previous region, with no new discovery.
  const arriveAt = Date.parse(afterReload.mission.arrivesAt) + 1500;
  if (arriveAt > Date.now()) await sleep(arriveAt - Date.now());
  const done = await waitScout((st) => !st.mission && st.scout?.status === "IDLE", 30_000);
  log("3-arrival", { scout: done.scout, recall: done.recall, discovered: done.discoveredRegionKeys.length });
  check("arrived-at-previous", done.scout?.regionKey === "region-6254", done.scout);
  check("return-granted-no-discovery", done.discoveredRegionKeys.length === afterMission.discoveredRegionKeys.length, {
    before: afterMission.discoveredRegionKeys.length,
    after: done.discoveredRegionKeys.length,
  });
  check("new-previous-is-region-left", done.recall.previousRegionKey === "region-5265", done.recall);

  // -----------------------------------------------------------------------
  // Step 4 — trusted click: Return to Scout Camp from the field.
  // -----------------------------------------------------------------------
  await reloadMap();
  await installRecorder();
  await clickScoutMarker();
  const pCamp = await panelHtml();
  await page.screenshot(`${OUT}/25-scout-idle-after-previous-return.png`);
  check("panel-previous-chain-after-arrival", !!pCamp && /Previous · region-5265/.test(pCamp), pCamp?.slice(0, 400));
  const campClick = await clickTestId("unit-return-scout-camp");
  check("clicked-return-camp", campClick.clicked && campClick.text === "Return to Scout Camp", campClick);
  await page.waitFor(`!!(window.__qaNet||[]).filter(r=>r.url.includes('/api/world/scout/recall')).slice(-1)[0]`, 10000);
  await sleep(500);
  const net2 = await page.evaluate(`(window.__qaNet||[]).filter(r=>r.url.includes('/api/world/scout/recall')&&r.method==='POST')`);
  const campNet = net2[net2.length - 1];
  log("4-network", campNet);
  const campAck = campNet?.json?.data;
  check("camp-request-body", campNet?.body === JSON.stringify({ destination: "hq" }), campNet?.body);
  check("camp-targets-hq", campAck?.destination === "hq" && campAck?.targetRegionKey === "region-4662", campAck);
  check("camp-route-starts-at-field", campAck?.mission?.route?.[0] === "region-6254", campAck?.mission?.route);
  check("camp-route-ends-at-hq", campAck?.mission?.route?.[campAck.mission.route.length - 1] === "region-4662", campAck?.mission?.route);
  const pCampReturning = await panelHtml();
  await page.screenshot(`${OUT}/26-scout-returning-to-camp.png`);
  check("panel-returning-to-camp", !!pCampReturning && /Returning to Scout camp/i.test(pCampReturning), pCampReturning?.slice(0, 400));

  const campArrive = Date.parse(campAck.mission.arrivesAt) + 1500;
  if (campArrive > Date.now()) await sleep(campArrive - Date.now());
  const campDone = await waitScout((st) => !st.mission && st.scout?.status === "IDLE", 40_000);
  log("4-arrival", { scout: campDone.scout, recall: campDone.recall });
  check("arrived-at-camp", campDone.scout?.regionKey === "region-4662", campDone.scout);
  check("at-camp-camp-return-disabled", campDone.recall.canReturnToHq === false, campDone.recall);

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
