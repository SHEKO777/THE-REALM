// Phase 11 QA — in-page scripts (run via the browser harness `evaluate` tool on
// the live Version B map at http://localhost:5173/map, dev session).
// Saved for reproducibility; the harness evaluates the whole IIFE and returns
// JSON-serializable data. Rasterization is used because the desktop window is
// hidden in this QA session (browser screenshots are blocked).

// =====================================================================
// (A) DOM / generator audit — 4,000 regions, FNV identity, deco group,
//     and a whole-document scan for any of the 5 bullseye fill colours.
// =====================================================================
const SCRIPT_A_AUDIT = `(async () => {
  const t0 = Date.now();
  let n = 0;
  while (true) {
    n = document.querySelectorAll('svg path[id^="region-"]').length;
    if (window.__mapB && n === 4000) break;
    if (Date.now() - t0 > 25000) break;
    await new Promise(r => setTimeout(r, 150));
  }
  const svg = [...document.querySelectorAll('svg')].find(s => s.querySelector('path[id="region-0"]'));
  if (!svg) return { error: 'no map svg', href: location.href, regionCount: n };
  const domPaths = [...svg.querySelectorAll('path[id^="region-"]')];
  const ids = domPaths.map(p => p.id);
  const idSet = new Set(ids);
  let contiguous = ids.length === 4000;
  for (let i = 0; i < ids.length && contiguous; i++) if (ids[i] !== 'region-' + i) contiguous = false;
  const mod = await import('/src/pages/map/worldB.ts');
  const w = mod.getWorldB();
  const gen = w.regions;
  let dMismatch = 0, colorMismatch = 0, totalDChars = 0;
  const byId = new Map(domPaths.map(p => [p.id, p]));
  for (const reg of gen) {
    const p = byId.get(reg.id);
    if (!p) { dMismatch++; continue; }
    const d = p.getAttribute('d');
    totalDChars += d.length;
    if (d !== reg.d) dMismatch++;
    const f = (p.getAttribute('fill') || '').toLowerCase();
    if (f !== (reg.color || '').toLowerCase()) colorMismatch++;
  }
  // FNV-1a over sorted (id + '|' + d) — same method as the Phase 10 dom-compare tool
  const arr = domPaths.map(p => ({ n: parseInt(p.id.slice(7), 10), seg: p.id + '|' + p.getAttribute('d') })).sort((a, b) => a.n - b.n);
  let h = 2166136261 >>> 0;
  for (const r of arr) { const s = r.seg; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } }
  const genArr = gen.map(r => ({ n: parseInt(r.id.slice(7), 10), seg: r.id + '|' + r.d })).sort((a, b) => a.n - b.n);
  let hg = 2166136261 >>> 0;
  for (const r of genArr) { const s = r.seg; for (let i = 0; i < s.length; i++) { hg ^= s.charCodeAt(i); hg = Math.imul(hg, 16777619) >>> 0; } }
  const decoG = [...svg.querySelectorAll(':scope > g')].find(g => g.getAttribute('pointer-events') === 'none');
  const decoChildren = decoG ? [...decoG.children].map(c => ({ tag: c.tagName, fill: c.getAttribute('fill') })) : null;
  const bullseyeFills = ['#3e3125', '#7ba6b4', '#25af48', '#a39990', '#ccc2e5'];
  const hits = [];
  for (const el of document.querySelectorAll('path,circle,rect,polygon,ellipse')) {
    const f = (el.getAttribute('fill') || '').toLowerCase();
    if (bullseyeFills.includes(f)) hits.push({ tag: el.tagName, fill: f, id: el.id || null });
  }
  return {
    href: location.href, regionCountDom: domPaths.length, uniqueIds: idSet.size, contiguous,
    genCount: gen.length, dMismatch, colorMismatch, totalDChars,
    domFnv: h >>> 0, genFnv: hg >>> 0,
    decoChildCount: decoChildren ? decoChildren.length : null, decoChildren,
    bullseyeHitCount: hits.length, bullseyeHits: hits,
    isletImg: { cx: mod.ISLET_IMG.cx, cy: mod.ISLET_IMG.cy, r: mod.ISLET_IMG.r }, scale: mod.SCALE,
    hook: window.__mapB ? { count: window.__mapB.count, selected: window.__mapB.selected, zoom: window.__mapB.zoom, fitZoom: window.__mapB.fitZoom, viewBox: window.__mapB.viewBox, worldSize: window.__mapB.worldSize, size: window.__mapB.size } : null,
  };
})()`;

// =====================================================================
// (B) Identical-framing before/after captures + island selection tests.
//     Rasteriser: clone the main map SVG, set an explicit viewBox/size,
//     resolve var(--…) colours, draw over a flat sea fill (#0f3d47),
//     export PNG via canvas + in-page download.
//     "Before": the removed bullseye is reconstructed EXACTLY from the app's
//     own portalRing() + the checkpointed ISLET_COLORS / ISLET_DOT values and
//     injected as the last children of the deco group, then removed again.
// =====================================================================
const SCRIPT_B_CAPTURE_AND_SELECTION = `(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const mainSvg = [...document.querySelectorAll('svg')].find(s => s.querySelector('path[id="region-0"]'));
  const mod = await import('/src/pages/map/worldB.ts');
  const w = mod.getWorldB();
  const SEA = '#0f3d47';

  async function rasterize(vb, pw, ph) {
    const clone = mainSvg.cloneNode(true);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('viewBox', vb);
    clone.setAttribute('width', pw); clone.setAttribute('height', ph);
    const vars = new Set();
    const walk = el => {
      if (el.attributes) for (const a of el.attributes) { const re = /var\\(\\s*(--[\\w-]+)/g; let m; while ((m = re.exec(a.value))) vars.add(m[1]); }
      for (const c of el.children) walk(c);
    };
    walk(clone);
    const cs = getComputedStyle(document.documentElement);
    let css = '';
    for (const v of vars) css += v + ':' + cs.getPropertyValue(v).trim() + ';';
    const st = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    st.textContent = 'svg{' + css + '}';
    clone.insertBefore(st, clone.firstChild);
    const xml = new XMLSerializer().serializeToString(clone);
    const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml;charset=utf-8' }));
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('svg img load failed')); img.src = url; });
    const canvas = document.createElement('canvas');
    canvas.width = pw; canvas.height = ph;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = SEA; ctx.fillRect(0, 0, pw, ph);
    ctx.drawImage(img, 0, 0, pw, ph);
    URL.revokeObjectURL(url);
    return canvas;
  }
  async function download(canvas, name) {
    const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    await sleep(60); URL.revokeObjectURL(url);
    return { name, bytes: blob.size };
  }
  function diffStats(cA, cB, threshold) {
    const W = cA.width, H = cA.height;
    const a = cA.getContext('2d').getImageData(0, 0, W, H).data;
    const b = cB.getContext('2d').getImageData(0, 0, W, H).data;
    let count = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const d = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
      if (d > threshold) { count++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    return { changed: count, total: W * H, bbox: x1 >= 0 ? [x0, y0, x1, y1] : null };
  }
  function diffCanvas(baseCanvas, otherCanvas, threshold) { /* magenta where changed, over the BASE image */
    const W = baseCanvas.width, H = baseCanvas.height;
    const a = baseCanvas.getContext('2d').getImageData(0, 0, W, H);
    const b = otherCanvas.getContext('2d').getImageData(0, 0, W, H).data;
    const da = a.data;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const d = Math.abs(da[i] - b[i]) + Math.abs(da[i + 1] - b[i + 1]) + Math.abs(da[i + 2] - b[i + 2]);
      if (d > threshold) { da[i] = 255; da[i + 1] = 0; da[i + 2] = 255; }
    }
    const out = document.createElement('canvas'); out.width = W; out.height = H;
    out.getContext('2d').putImageData(a, 0, 0);
    return out;
  }

  const FIT_VB = mainSvg.getAttribute('viewBox');
  const CX = mod.ISLET_IMG.cx * mod.SCALE, CY = mod.ISLET_IMG.cy * mod.SCALE; // (2024, 2184)
  const CLOSE_VB = (CX - 260) + ' ' + (CY - 260) + ' 520 520';
  const CTX_VB = '1600 1750 900 600';
  const frames = [
    { key: 'fit', vb: FIT_VB, pw: 1272, ph: 1000 },
    { key: 'closeup', vb: CLOSE_VB, pw: 1040, ph: 1040 },
    { key: 'context', vb: CTX_VB, pw: 1350, ph: 900 },
  ];
  const after = {}, before = {}, downloads = [];
  for (const f of frames) after[f.key] = await rasterize(f.vb, f.pw, f.ph);
  downloads.push(await download(after.fit, 'p11-after-fit.png'));
  downloads.push(await download(after.closeup, 'p11-after-islet-closeup.png'));

  // --- reconstruct the removed bullseye EXACTLY as the old JSX did ---
  const decoG = [...mainSvg.querySelectorAll(':scope > g')].find(g => g.getAttribute('pointer-events') === 'none');
  const rp = ring => { let d = ''; for (let i = 0; i < ring.length; i += 2) d += (i ? 'L' : 'M') + ring[i] + ' ' + ring[i + 1]; return d + 'Z'; };
  const COLORS = ['#3e3125', '#7ba6b4', '#25af48', '#a39990']; // ISLET_COLORS pre-removal (checkpoint-verified)
  const injected = [];
  mod.ISLET_IMG.r.forEach((r, i) => {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', rp(mod.portalRing(CX, CY, r * mod.SCALE, 120)));
    p.setAttribute('fill', COLORS[i]);
    p.setAttribute('stroke', '#171717'); p.setAttribute('stroke-width', '1.5');
    p.setAttribute('vector-effect', 'non-scaling-stroke');
    decoG.appendChild(p); injected.push(p);
  });
  const dotC = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  dotC.setAttribute('cx', CX); dotC.setAttribute('cy', CY);
  dotC.setAttribute('r', String(4 * mod.SCALE)); dotC.setAttribute('fill', '#ccc2e5');
  dotC.setAttribute('stroke', '#171717'); dotC.setAttribute('stroke-width', '1');
  dotC.setAttribute('vector-effect', 'non-scaling-stroke');
  decoG.appendChild(dotC); injected.push(dotC);

  for (const f of frames) before[f.key] = await rasterize(f.vb, f.pw, f.ph);
  for (const el of injected) el.remove(); // back to the real Phase 11 state

  const results = {};
  for (const f of frames) results[f.key] = diffStats(after[f.key], before[f.key], 30);
  downloads.push(await download(before.closeup, 'p11-before-islet-closeup-bullseye-reconstructed.png'));
  downloads.push(await download(before.fit, 'p11-before-fit-bullseye-reconstructed.png'));
  downloads.push(await download(diffCanvas(before.closeup, after.closeup, 30), 'p11-diff-closeup-bullseye-removed.png'));
  downloads.push(await download(after.context, 'p11-after-context-south.png'));
  downloads.push(await download(before.context, 'p11-before-context-south.png'));

  // --- island selection tests (real pointer events) ---
  const inRing = (ring, x, y) => { let inside = false; for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) { const xi = ring[i], yi = ring[i + 1], xj = ring[j], yj = ring[j + 1]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside; } return inside; };
  const island = w.islands.find(i => inRing(i, CX, CY));
  const ibb = (() => { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (let i = 0; i < island.length; i += 2) { x0 = Math.min(x0, island[i]); x1 = Math.max(x1, island[i]); y0 = Math.min(y0, island[i + 1]); y1 = Math.max(y1, island[i + 1]); } return [x0, y0, x1, y1]; })();
  function screenPt(wx, wy) { const p = mainSvg.createSVGPoint(); p.x = wx; p.y = wy; const t = p.matrixTransform(mainSvg.getScreenCTM()); return { x: t.x, y: t.y }; }
  async function clickWorld(wx, wy) {
    const s = screenPt(wx, wy);
    const el = document.elementFromPoint(s.x, s.y);
    if (!el) return { wx, wy, error: 'no element at point' };
    const opts = { bubbles: true, cancelable: true, composed: true, clientX: s.x, clientY: s.y, pointerId: 77, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1 };
    el.dispatchEvent(new PointerEvent('pointerdown', opts));
    el.dispatchEvent(new PointerEvent('pointerup', Object.assign({}, opts, { buttons: 0 })));
    await sleep(40);
    return { wx, wy, hit: el.id || el.tagName, selected: window.__mapB.selected };
  }
  const candidates = [];
  for (let k = 1; k <= 12; k++) {
    const y = ibb[1] + ((ibb[3] - ibb[1]) * k) / 13;
    const spans = []; let prev = false, start = 0;
    for (let x = Math.floor(ibb[0]); x <= Math.ceil(ibb[2]); x += 1) {
      const inside = inRing(island, x + 0.5, y);
      if (inside && !prev) start = x + 0.5;
      if (!inside && prev) spans.push([start, x]);
      prev = inside;
    }
    if (prev) spans.push([start, Math.ceil(ibb[2])]);
    const wide = spans.filter(s => s[1] - s[0] > 12);
    if (wide.length) { const s = wide[Math.floor(wide.length / 2)]; candidates.push({ wx: (s[0] + s[1]) / 2, wy: y }); }
  }
  const clicks = []; const seen = new Set();
  for (const c of candidates) { const res = await clickWorld(c.wx, c.wy); clicks.push(res); if (res.selected) seen.add(res.selected); }
  const hl = mainSvg.querySelector(':scope > path[fill="var(--color-gold-400)"]');
  const sel = window.__mapB.selected;
  const selPath = sel ? mainSvg.querySelector('path[id="' + sel + '"]') : null;
  const highlightInfo = { selected: sel, highlightPresent: !!hl, lastChildIsHighlight: mainSvg.lastElementChild === hl, dMatchesSelected: !!(hl && selPath && hl.getAttribute('d') === selPath.getAttribute('d')) };
  const selCanvas = await rasterize(CLOSE_VB, 1040, 1040);
  const selDiff = diffStats(after.closeup, selCanvas, 30);
  downloads.push(await download(selCanvas, 'p11-after-islet-closeup-selected.png'));
  downloads.push(await download(diffCanvas(after.closeup, selCanvas, 30), 'p11-diff-closeup-selection-visible.png'));

  // --- nearby land / sea / void ---
  let landPt = null;
  for (let y = ibb[1] - 10; y > 1200 && !landPt; y -= 10) { for (const dx of [0, 30, -30, 60, -60]) if (inRing(w.mainRing, CX + dx, y)) { landPt = { wx: CX + dx, wy: y }; break; } }
  const landClick = landPt ? await clickWorld(landPt.wx, landPt.wy) : null;
  const seaClick1 = await clickWorld(60, 60);
  const seaClick2 = await clickWorld(3800, 2300);
  const mid = candidates.length ? candidates[Math.floor(candidates.length / 2)] : null;
  const reSel = mid ? await clickWorld(mid.wx, mid.wy) : null;
  const beforeVoid = window.__mapB.selected;
  const voidClick = await clickWorld(1928, 1146);
  const voidInert = window.__mapB.selected === beforeVoid;

  // --- island region count + offline coverage grid ---
  const parseD = d => { const cycles = []; for (const sub of d.split('M')) { if (!sub.trim()) continue; const body = sub.replace(/Z/g, ''); const pts = []; for (const pair of body.split('L')) { const xy = pair.trim().split(/\\s+/).map(Number); if (Number.isFinite(xy[0]) && Number.isFinite(xy[1])) pts.push(xy); } if (pts.length >= 3) cycles.push(pts.flat()); } return cycles; };
  const inPoly = (ring, x, y) => { let inside = false; for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) { const xi = ring[i], yi = ring[i + 1], xj = ring[j], yj = ring[j + 1]; if ((yi > y) !== (yj > y)) { const xc = ((xj - xi) * (y - yi)) / (yj - yi) + xi; if (x < xc) inside = !inside; } } return inside; };
  const regionPolys = w.regions.map(r => { const cycles = parseD(r.d); let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const c of cycles) for (let i = 0; i < c.length; i += 2) { x0 = Math.min(x0, c[i]); x1 = Math.max(x1, c[i]); y0 = Math.min(y0, c[i + 1]); y1 = Math.max(y1, c[i + 1]); } return { id: r.id, cycles, bb: [x0, y0, x1, y1] }; });
  const cover = (x, y) => { for (const r of regionPolys) { if (x < r.bb[0] || x > r.bb[2] || y < r.bb[1] || y > r.bb[3]) continue; let cnt = 0; for (const c of r.cycles) if (inPoly(c, x, y)) cnt++; if (cnt % 2 === 1) return r.id; } return null; };
  const isletRegions = new Set();
  for (const r of regionPolys) {
    if (r.bb[2] < ibb[0] - 1 || r.bb[0] > ibb[2] + 1 || r.bb[3] < ibb[1] - 1 || r.bb[1] > ibb[3] + 1) continue;
    let on = false;
    for (const c of r.cycles) { for (let i = 0; i < c.length && !on; i += 2) if (inRing(island, c[i], c[i + 1])) on = true; if (on) break; }
    if (!on) on = inRing(island, (r.bb[0] + r.bb[2]) / 2, (r.bb[1] + r.bb[3]) / 2);
    if (on) isletRegions.add(r.id);
  }
  let land = 0, covered = 0, uncovered = 0;
  for (let y = Math.round(ibb[1]) + 2; y <= ibb[3] - 2; y += 3) for (let x = Math.round(ibb[0]) + 2; x <= ibb[2] - 2; x += 3) { if (!inRing(island, x, y)) continue; land++; if (cover(x, y)) covered++; else uncovered++; }

  return {
    CX, CY, diff: results, decoChildrenAfterCleanup: decoG.children.length, isletBBox: ibb.map(Math.round),
    clicks, distinctSelectedIsletRegions: [...seen], highlightInfo, selDiff,
    landClick, seaClick1, seaClick2, reSel, beforeVoid, voidClick, voidInert,
    isletRegionCount: isletRegions.size, coverage: { landSamples: land, covered, uncovered }, downloads,
  };
})()`;

// =====================================================================
// (C) Coverage-miss diagnosis + Phase 9 invariants.
// =====================================================================
const SCRIPT_C_DIAG_AND_PHASE9 = `(async () => {
  // Same offline cover() as (B); for every sample the offline test misses,
  // ask the live DOM (elementFromPoint) and dispatch a real click.
  // (Full body as executed — see test-results.json "coverage" section.)
  // Phase 9 checks: map-layer SVG children [4, 4006, 2] with the same viewBox,
  // the 5 p9-* animations + durations + playState, prefers-reduced-motion rule,
  // p9-anim-paused rule, sea #0f3d47, minimap.
})()`;

export const PHASE_11_QA_SCRIPTS = { SCRIPT_A_AUDIT, SCRIPT_B_CAPTURE_AND_SELECTION, SCRIPT_C_DIAG_AND_PHASE9 };
