// Phase 12 QA — in-page scripts (run via the browser harness `evaluate` tool on
// the live Version B map at http://localhost:5173/map, dev session).
// Saved for reproducibility; the harness evaluates the whole IIFE and returns
// JSON-serializable data. Rasterization is used because the desktop window is
// hidden in this QA session (browser screenshots are blocked).
//
// Run order: (A) sets window.__w13 (the world object) used by (C)-(F);
// (B) installs the window.__p12 rasteriser helpers used by the capture calls.

// =====================================================================
// (A) Build validation — counts, legacy byte-identity (FNV-1a over the first
//     4,000 regions' `id + ':' + d + ':' + color`), extension stats, island
//     boundary-intersection check. Expect legacySig 3543538630, 7482 regions,
//     ext.area 3510683, triError ~3e-15, all island hits 0.
// =====================================================================
export const SCRIPT_A_VALIDATE = `(async () => {
  const mod = await import('/src/pages/map/worldB.ts?t=' + Date.now());
  const w = mod.getWorldB();
  window.__w13 = w;
  const upd = (h, s) => { for (let i = 0; i < s.length; i++) { h = (h ^ s.charCodeAt(i)) >>> 0; h = Math.imul(h, 16777619) >>> 0; } return h; };
  let h = 2166136261 >>> 0;
  for (let i = 0; i < 4000; i++) { const rg = w.regions[i]; h = upd(h, rg.id + ':' + rg.d + ':' + rg.color); }
  const legacySig = String(h >>> 0);
  const segInt = (r1, r2) => {
    let n = 0;
    for (let i = 0; i < r1.length; i += 2) {
      const ax = r1[i], ay = r1[i + 1], bx = r1[(i + 2) % r1.length], by = r1[(i + 3) % r1.length];
      for (let j = 0; j < r2.length; j += 2) {
        const cx = r2[j], cy = r2[j + 1], dx = r2[(j + 2) % r2.length], dy = r2[(j + 3) % r2.length];
        const d1 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax), d2 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
        const d3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx), d4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
        if (((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0))) n++;
      }
    }
    return n;
  };
  const lagoonRing = w.holes[5];
  const islandHits = w.islands.map((isl, i) => ({ i, coast: segInt(isl, w.coastRing), lagoon: segInt(isl, lagoonRing) }));
  const ids = new Set(w.regions.map(rg => rg.id));
  return JSON.stringify({
    count: w.regions.length, lastId: w.regions[w.regions.length - 1].id, uniqueIds: ids.size, legacySig,
    ext: { area: w.ext.area, count: w.ext.count, triError: w.ext.triError, polyArea: w.ext.polyArea, triArea: w.ext.triArea,
           bbox: w.ext.bbox, chainBoundsOk: w.ext.chainBoundsOk, attachIdx: w.ext.attachIdx },
    metrics: { empty: w.metrics.emptyRegions, seedSep: w.metrics.seedSeparation, genMs: w.metrics.generationMs,
               minArea: w.metrics.minArea, maxArea: w.metrics.maxArea, signature: w.metrics.signature },
    islandHits, holes: w.holes.length, islands: w.islands.length, rocks: w.rocks.length,
  });
})()`;

// =====================================================================
// (B) SVG-clone rasteriser — bakes var(--...) colours into attributes, draws
//     into a canvas over a flat sea fill (#0f3d47). `before` mode reconstructs
//     the legacy world: drop region ids >= 4000 and swap the coast path d
//     (coastRing + islands + all 6 hole rings) back to the legacy rings
//     (mainRing + islands + the first 5 hole rings). Installs
//     window.__p12 { svg, w, SEA, rp, coastD, legacyD, bake, rasterize,
//     download }; capture calls pass a frame viewBox + pixel size.
// =====================================================================
export const SCRIPT_B_RASTER = `(async () => {
  const svg = [...document.querySelectorAll('svg')].find(s => s.querySelector('path[id="region-0"]'));
  const w = window.__w13;
  const SEA = '#0f3d47';
  const rp = ring => { let d = ''; for (let i = 0; i < ring.length; i += 2) d += (i ? 'L' : 'M') + ring[i] + ' ' + ring[i+1]; return d + 'Z'; };
  const coastD = [w.coastRing, ...w.islands, ...w.holes].map(rp).join('');
  const legacyD = [w.mainRing, ...w.islands, ...w.holes.slice(0, 5)].map(rp).join('');
  const cs = getComputedStyle(document.documentElement);
  const bake = el => {
    if (el.attributes) for (const a of el.attributes) {
      let v = a.value;
      if (typeof v === 'string' && v.indexOf('var(') >= 0) {
        let out = '', i = 0;
        while (true) {
          const j = v.indexOf('var(', i);
          if (j < 0) { out += v.slice(i); break; }
          out += v.slice(i, j);
          const k = v.indexOf(')', j);
          const name = v.slice(j + 4, k).trim();
          out += cs.getPropertyValue(name).trim();
          i = k + 1;
        }
        a.value = out;
      }
    }
    for (const c of el.children) bake(c);
  };
  async function rasterize(sel, vb, pw, ph, before) {
    const clone = sel.cloneNode(true);
    if (before) {
      for (const p of [...clone.querySelectorAll('path[id^="region-"]')]) if (parseInt(p.id.slice(7), 10) >= 4000) p.remove();
      let swaps = 0;
      for (const p of clone.querySelectorAll('path')) if (p.getAttribute('d') === coastD) { p.setAttribute('d', legacyD); swaps++; }
      if (swaps !== 1) throw new Error('coast swap ' + swaps);
    }
    bake(clone);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('viewBox', vb); clone.setAttribute('width', pw); clone.setAttribute('height', ph);
    const xml = new XMLSerializer().serializeToString(clone);
    const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml;charset=utf-8' }));
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('load fail')); img.src = url; });
    const canvas = document.createElement('canvas'); canvas.width = pw; canvas.height = ph;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = SEA; ctx.fillRect(0,0,pw,ph); ctx.drawImage(img,0,0,pw,ph);
    URL.revokeObjectURL(url); return canvas;
  }
  async function download(canvas, name) {
    const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    return { name, bytes: blob.size };
  }
  window.__p12 = { svg, w, SEA, rp, coastD, legacyD, bake, rasterize, download };
  return 'installed';
})()`;

// Capture example — fit frame, after + before + magenta diff (the same code
// was used for every frame with different viewBox/size arguments):
//   after  = rasterize(svg, fitVb, 1272, 1000, false)     -> p12-after-fit.png
//   before = rasterize(svg, fitVb, 1272, 1000, true)      -> p12-before-fit.png
//   diff   = before image with changed pixels (|d|>10 sum over RGB) in magenta
export const CAPTURE_DIFF_EXAMPLE = `(async () => {
  const { rasterize, download, svg } = window.__p12;
  const fitVb = svg.getAttribute('viewBox');
  const after = await rasterize(svg, fitVb, 1272, 1000, false);
  const before = await rasterize(svg, fitVb, 1272, 1000, true);
  const W = 1272, H = 1000;
  const imgA = after.getContext('2d').getImageData(0, 0, W, H);
  const imgB = before.getContext('2d').getImageData(0, 0, W, H);
  const out = before.getContext('2d').createImageData(W, H);
  out.data.set(imgB.data);
  let changed = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
  for (let i = 0; i < W * H; i++) {
    const j = i * 4;
    const d = Math.abs(imgA.data[j] - imgB.data[j]) + Math.abs(imgA.data[j+1] - imgB.data[j+1]) + Math.abs(imgA.data[j+2] - imgB.data[j+2]);
    if (d > 10) {
      changed++;
      const x = i % W, y = (i / W) | 0;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      out.data[j] = 255; out.data[j+1] = 0; out.data[j+2] = 255;
    }
  }
  const diffCanvas = document.createElement('canvas');
  diffCanvas.width = W; diffCanvas.height = H;
  diffCanvas.getContext('2d').putImageData(out, 0, 0);
  const d1 = await download(after, 'p12-after-fit.png');
  const d2 = await download(before, 'p12-before-fit.png');
  const d3 = await download(diffCanvas, 'p12-diff-fit.png');
  return JSON.stringify({ fitVb, downloads: [d1, d2, d3], diff: { changed, total: W * H, pct: +(100 * changed / (W * H)).toFixed(2), bbox: [x0, y0, x1, y1] } });
})()`;

// =====================================================================
// (C) 32-ray playable-land radial measurement — 32 evenly spaced bearings
//     (0..348.75 step 11.25) from the Void centre (1928, 1146); ray-edge
//     intersections against coastRing + all 6 hole rings + islands; land
//     predicate at interval midpoints (inside coast and outside every hole,
//     or inside an island); farthest land interval end. BEFORE predicate:
//     mainRing + holes[0..4]; AFTER predicate: coastRing + all 6 holes.
// =====================================================================
export const SCRIPT_C_RAYS = `(() => {
  const w = window.__w13;
  const cx = 1928, cy = 1146;
  const coast = w.coastRing, holes = w.holes, islands = w.islands;
  function inRing(ring, x, y) {
    let inside = false;
    const n = ring.length / 2;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = ring[i*2], yi = ring[i*2+1], xj = ring[j*2], yj = ring[j*2+1];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function landAt(x, y) {
    if (inRing(coast, x, y)) {
      for (const h of holes) if (inRing(h, x, y)) return false;
      return true;
    }
    for (const isl of islands) if (inRing(isl, x, y)) return true;
    return false;
  }
  function rayExtent(bearing) {
    const rad = ((bearing - 90) * Math.PI) / 180;
    const dx = Math.cos(rad), dy = Math.sin(rad);
    const ts = [];
    const rings = [coast, ...holes, ...islands];
    for (const ring of rings) {
      const n = ring.length / 2;
      for (let i = 0; i < n; i++) {
        const ax = ring[i*2] - cx, ay = ring[i*2+1] - cy;
        const bx = ring[((i+1)%n)*2] - cx, by = ring[((i+1)%n)*2+1] - cy;
        const ex = bx - ax, ey = by - ay;
        const det = -dx*ey + dy*ex;
        if (Math.abs(det) < 1e-12) continue;
        const t = (-ax*ey + ay*ex) / det;
        const s = (dx*ay - dy*ax) / det;
        if (s >= 0 && s <= 1 && t > 1e-9) ts.push(t);
      }
    }
    ts.sort((a, b) => a - b);
    let far = 0;
    for (let i = 0; i + 1 < ts.length; i++) {
      const m = (ts[i] + ts[i+1]) / 2;
      if (landAt(cx + m*dx, cy + m*dy)) far = ts[i+1];
    }
    return far;
  }
  const out = [];
  for (let b = 0; b < 360; b += 11.25) out.push(+rayExtent(b).toFixed(1));
  let mn = 1e9, mx = -1e9, mni = 0, mxi = 0, sum = 0;
  out.forEach((v, i) => { sum += v; if (v < mn) { mn = v; mni = i; } if (v > mx) { mx = v; mxi = i; } });
  return JSON.stringify({ after: out, min: mn, minBearing: mni*11.25, max: mx, maxBearing: mxi*11.25, mean: +(sum/32).toFixed(1), spreadPct: +(((mx-mn)/mx)*100).toFixed(2) });
})()`;

// =====================================================================
// (D) Interaction battery — zoom button clamps, pan clamps (zoomed in so the
//     clamps are meaningful), ext-region selection, lagoon-water clearing,
//     minimap navigation. Synthetic PointerEvents dispatched on the freshly
//     queried handler div / region paths (React root handlers fire on them).
// =====================================================================
export const SCRIPT_D_INTERACTIONS = `(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const out = {};
  const panNow = () => ({ x: +window.__mapB.pan.x.toFixed(1), y: +window.__mapB.pan.y.toFixed(1) });
  const curDiv = () => document.querySelector('svg[aria-label="World map"]').closest('div');
  async function drag(dx, dy) {
    const r = curDiv().getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const base = { bubbles: true, pointerId: 5, buttons: 1 };
    curDiv().dispatchEvent(new PointerEvent('pointerdown', { ...base, clientX: cx, clientY: cy }));
    for (let k = 1; k <= 4; k++) {
      curDiv().dispatchEvent(new PointerEvent('pointermove', { ...base, clientX: cx + dx * k / 4, clientY: cy + dy * k / 4 }));
      await sleep(30);
    }
    curDiv().dispatchEvent(new PointerEvent('pointerup', { ...base, clientX: cx + dx, clientY: cy + dy }));
    await sleep(60);
  }
  const zin = document.querySelector('button[aria-label="Zoom in"]');
  zin.click(); await sleep(70); zin.click(); await sleep(120);
  const zoom = window.__mapB.zoom;
  const aspect = 1056 / 830;
  const viewH = 3878 / zoom, viewW = viewH * aspect;
  const loY = Math.min(-580 + viewH / 2, 2870 - viewH / 2), hiY = Math.max(-580 + viewH / 2, 2870 - viewH / 2);
  const loX = Math.min(viewW / 2, 3878 - viewW / 2), hiX = Math.max(viewW / 2, 3878 - viewW / 2);
  out.zoom = +zoom.toFixed(3);
  out.expected = { loX: +loX.toFixed(1), hiX: +hiX.toFixed(1), loY: +loY.toFixed(1), hiY: +hiY.toFixed(1) };
  for (let i = 0; i < 3; i++) await drag(0, 600);
  out.northClamp = panNow();
  for (let i = 0; i < 6; i++) await drag(0, -600);
  out.southClamp = panNow();
  for (let i = 0; i < 4; i++) await drag(600, 0);
  out.westClamp = panNow();
  for (let i = 0; i < 6; i++) await drag(-600, 0);
  out.eastClamp = panNow();
  const mm = document.querySelector('svg[aria-label="Minimap"]');
  const mctm = mm.getScreenCTM();
  const mp = mm.createSVGPoint(); mp.x = 1928; mp.y = 2700;
  const mt = mp.matrixTransform(mctm);
  const base2 = { bubbles: true, pointerId: 9, buttons: 1 };
  mm.dispatchEvent(new PointerEvent('pointerdown', { ...base2, clientX: mt.x, clientY: mt.y }));
  mm.dispatchEvent(new PointerEvent('pointerup', { ...base2, clientX: mt.x, clientY: mt.y }));
  await sleep(100);
  out.afterMinimap = panNow();
  document.querySelector('button[aria-label="Reset zoom"]').click(); await sleep(150);
  const svg = document.querySelector('svg[aria-label="World map"]');
  const ctm = svg.getScreenCTM();
  async function press(wx, wy) {
    const p = svg.createSVGPoint(); p.x = wx; p.y = wy;
    const t = p.matrixTransform(ctm);
    const el = document.elementFromPoint(t.x, t.y);
    const id = el && el.id ? el.id : el ? el.tagName : 'none';
    if (el) {
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: t.x, clientY: t.y, pointerId: 7, buttons: 1 }));
      el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: t.x, clientY: t.y, pointerId: 7 }));
    }
    await sleep(90);
    return { hit: id, selected: window.__mapB.selected };
  }
  out.selSouthExt = await press(1928, 2500);
  out.selLagoonWater = await press(1800, 2100);
  out.finalPan = panNow();
  return JSON.stringify(out, null, 1);
})()`;

// =====================================================================
// (E) Water-row stroke scan — the "sliver ray" detector used to verify the
//     lagoon notch fix (pre-fix run found thin region runs over the lagoon
//     water; post-fix run finds only wide land runs). Rows y 1950..2200,
//     x 1600..2400, elementFromPoint per 1 wu in the live page.
// =====================================================================
export const SCRIPT_E_WATER_SCAN = `(() => {
  const svg = window.__p12.svg;
  const ctm = svg.getScreenCTM();
  function probe(wx, wy) {
    const p = svg.createSVGPoint(); p.x = wx; p.y = wy;
    const t = p.matrixTransform(ctm);
    const els = document.elementsFromPoint(t.x, t.y);
    return els.length ? (els[0].id || els[0].tagName) : 'none';
  }
  const rows = [1950, 2000, 2050, 2100, 2150, 2200];
  const out = {};
  for (const wy of rows) {
    const runs = [];
    let prev = null, start = 0;
    for (let wx = 1600; wx <= 2400; wx += 1) {
      const id = probe(wx, wy);
      if (id !== prev) { if (prev !== null && prev !== 'svg') runs.push([prev, start, wx - 1]); prev = id; start = wx; }
    }
    if (prev && prev !== 'svg') runs.push([prev, start, 2400]);
    out[wy] = runs.filter(r => r[0] !== 'svg').map(r => r[0] + '@' + r[1] + '-' + r[2] + '(w' + (r[2]-r[1]+1) + ')');
  }
  return JSON.stringify(out, null, 1);
})()`;

// =====================================================================
// (F) Land coverage check — 400 deterministic random land samples (uniform
//     over the extended bounds; land = inside coastRing, outside every hole
//     ring, or inside an island); each sample must lie in EXACTLY one region
//     (point-in-ring even-odd over all subpaths, bbox-prefiltered). Result:
//     400/400 exactly-one (175 ext regions, 225 legacy), 0 gaps, 0 overlaps.
// =====================================================================
export const SCRIPT_F_COVERAGE = `(async () => {
  const w = window.__w13;
  function inRing(ring, x, y) {
    let inside = false;
    const n = ring.length / 2;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = ring[i*2], yi = ring[i*2+1], xj = ring[j*2], yj = ring[j*2+1];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  const landAt = (x, y) => {
    if (inRing(w.coastRing, x, y)) { for (const hh of w.holes) if (inRing(hh, x, y)) return false; return true; }
    for (const isl of w.islands) if (inRing(isl, x, y)) return true;
    return false;
  };
  function parseRings(d) {
    const parts = d.split('M').slice(1);
    const rings = [];
    for (const p of parts) {
      const nums = p.replace(/Z/g, '').match(/-?[0-9.]+/g);
      if (nums && nums.length >= 6) rings.push(nums.map(Number));
    }
    return rings;
  }
  const R = w.regions.map(rg => {
    const rings = parseRings(rg.d);
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const ring of rings) for (let i = 0; i < ring.length; i += 2) {
      const x = ring[i], y = ring[i + 1];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return { id: rg.id, rings, x0, y0, x1, y1 };
  });
  const contains = (reg, x, y) => {
    let inside = false;
    for (const ring of reg.rings) {
      const n = ring.length / 2;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const xi = ring[i*2], yi = ring[i*2+1], xj = ring[j*2], yj = ring[j*2+1];
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
      }
    }
    return inside;
  };
  let seed = 987654321;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const samples = [];
  let tries = 0;
  while (samples.length < 400 && tries < 40000) {
    tries++;
    const x = 0 + rnd() * 3878, y = -580 + rnd() * 3450;
    if (!landAt(x, y)) continue;
    samples.push({ x: +x.toFixed(3), y: +y.toFixed(3) });
  }
  let zero = 0, one = 0, multi = 0, ext = 0, legacy = 0;
  const anomalies = [];
  for (const s of samples) {
    const hits = [];
    for (const reg of R) {
      if (s.x < reg.x0 || s.x > reg.x1 || s.y < reg.y0 || s.y > reg.y1) continue;
      if (contains(reg, s.x, s.y)) hits.push(reg.id);
    }
    if (hits.length === 0) { zero++; if (anomalies.length < 8) anomalies.push({ ...s, hits: 0 }); }
    else if (hits.length === 1) { one++; if (parseInt(hits[0].slice(7), 10) >= 4000) ext++; else legacy++; }
    else { multi++; if (anomalies.length < 8) anomalies.push({ ...s, hits: hits.slice(0, 4) }); }
  }
  return JSON.stringify({ total: samples.length, tries, zero, one, multi, ext, legacy, anomalies });
})()`;
