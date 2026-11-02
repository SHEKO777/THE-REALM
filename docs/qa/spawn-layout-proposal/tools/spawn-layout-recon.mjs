// Phase 13 pre-implementation study — spawn layout QA scripts (in-page, read-only).
// Run order: (A) installs window.__spawn (adjacency graph state);
//            (B) installs window.__spawnInfo (+ 32-ray cross-check);
//            (C) installs window.__spawnResult (feasibility scan + chosen clusters);
//            (D) renders the preview PNGs (p13-*.png) via the Phase-12 rasteriser pattern;
//            (E) final assertions; and a one-liner dump of the full 360-value radius array.
// Environment: same harness as Phase 12 (desktop window hidden; canvas rasterisation).

// =====================================================================
// (A) Adjacency graph — parse region rings from the shipped `d` strings,
//     build the exact shared-edge map (2-dp canonical keys), adjacency,
//     connected components (mainland = largest). Installs window.__spawn.
// =====================================================================
export const SCRIPT_A_GRAPH = `(async () => {
  const mod = await import('/src/pages/map/worldB.ts?t=' + Date.now());
  const w = mod.getWorldB();
  const parseRings = d => {
    const parts = d.split('M').slice(1);
    const rings = [];
    for (const p of parts) {
      const nums = p.replace(/Z/g, '').match(/-?[0-9.]+/g);
      if (nums && nums.length >= 6) rings.push(nums.map(Number));
    }
    return rings;
  };
  const regs = w.regions.map(r => {
    const rings = parseRings(r.d);
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const ring of rings) for (let i = 0; i < ring.length; i += 2) {
      const x = ring[i], y = ring[i + 1];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return { id: r.id, idx: parseInt(r.id.slice(7), 10), rings, cx: r.cx, cy: r.cy, x0, y0, x1, y1, nv: rings.reduce((s, rg) => s + rg.length / 2, 0) };
  });
  const ek = (x1, y1, x2, y2) => { const a = x1.toFixed(2) + ',' + y1.toFixed(2), b = x2.toFixed(2) + ',' + y2.toFixed(2); return a < b ? a + '|' + b : b + '|' + a; };
  const edgeMap = new Map();
  for (let ri = 0; ri < regs.length; ri++) {
    const reg = regs[ri];
    const seen = new Set();
    for (const ring of reg.rings) {
      const n = ring.length / 2;
      for (let i = 0; i < n; i++) {
        const k = ek(ring[i*2], ring[i*2+1], ring[((i+1)%n)*2], ring[((i+1)%n)*2+1]);
        if (seen.has(k)) continue; seen.add(k);
        let s = edgeMap.get(k); if (!s) { s = []; edgeMap.set(k, s); } s.push(ri);
      }
    }
  }
  const adj = regs.map(() => new Set());
  for (const [, s] of edgeMap) {
    if (s.length < 2) continue;
    for (let i = 0; i < s.length; i++) for (let j = i + 1; j < s.length; j++) { adj[s[i]].add(s[j]); adj[s[j]].add(s[i]); }
  }
  const comp = new Int32Array(regs.length).fill(-1);
  const compSizes = [];
  for (let i = 0; i < regs.length; i++) {
    if (comp[i] >= 0) continue;
    const nc = compSizes.length;
    const stack = [i]; comp[i] = nc; let size = 0;
    while (stack.length) { const u = stack.pop(); size++; for (const v of adj[u]) if (comp[v] < 0) { comp[v] = nc; stack.push(v); } }
    compSizes.push(size);
  }
  let mainComp = 0;
  for (let i = 1; i < compSizes.length; i++) if (compSizes[i] > compSizes[mainComp]) mainComp = i;
  window.__spawn = { regs, adjArr: adj.map(s => [...s]), comp, mainComp, w: { x: 1928, y: 1146 } };
  return JSON.stringify({ regionCount: regs.length, sharedEdgeKeys: edgeMap.size, components: compSizes.length, mainCompSize: compSizes[mainComp], otherCompSizes: compSizes.filter((_, i) => i !== mainComp).sort((a, b) => b - a) });
})()`;

// =====================================================================
// (B) Region areas/centroids from rings; water-hole identification;
//     32-ray coastline cross-check against the Phase-12 after-table.
//     Installs window.__spawnInfo { info, outline, holesAll }.
// =====================================================================
export const SCRIPT_B_STATS_RAYS = `(async () => {
  const S = window.__spawn;
  const mod = await import('/src/pages/map/worldB.ts?t=' + Date.now());
  const w = mod.getWorldB();
  const regs = S.regs, comp = S.comp, mainComp = S.mainComp;
  function ringArea(r){ let a=0; const n=r.length/2; for (let i=0;i<n;i++){ const j=(i+1)%n; a += r[2*i]*r[2*j+1] - r[2*j]*r[2*i+1]; } return a/2; }
  function ringCent(r){ let a=0,cx=0,cy=0; const n=r.length/2; for (let i=0;i<n;i++){ const j=(i+1)%n; const cr=r[2*i]*r[2*j+1]-r[2*j]*r[2*i+1]; a+=cr; cx+=(r[2*i]+r[2*j])*cr; cy+=(r[2*i+1]+r[2*j+1])*cr; } a/=2; if (Math.abs(a)<1e-9){ let sx=0,sy=0; for(let i=0;i<n;i++){sx+=r[2*i];sy+=r[2*i+1];} return [sx/n,sy/n]; } return [cx/(6*a), cy/(6*a)]; }
  const info = new Array(regs.length);
  for (let i=0;i<regs.length;i++){
    const g = regs[i];
    let outer=g.rings[0], oa=-1;
    for (const ring of g.rings){ const a=Math.abs(ringArea(ring)); if(a>oa){oa=a;outer=ring;} }
    let net=oa; for (const ring of g.rings) if (ring!==outer) net-=Math.abs(ringArea(ring));
    const c = ringCent(outer);
    info[i] = { cx:+c[0].toFixed(2), cy:+c[1].toFixed(2), area:+oa.toFixed(1), net:+net.toFixed(1), nv:g.nv, nr:g.rings.length, x0:g.x0,y0:g.y0,x1:g.x1,y1:g.y1 };
  }
  const outline = w.coastRing;
  const holesAll = (w.holes||[]).slice();
  function pipRing(r,x,y){ let ins=false; const n=r.length/2; for(let i=0;i<n;i++){ const j=(i+1)%n; const yi=r[2*i+1], yj=r[2*j+1]; if ((yi>y)!==(yj>y)){ const xr=(r[2*j]-r[2*i])*(y-yi)/(yj-yi)+r[2*i]; if (x<xr) ins=!ins; } } return ins; }
  function landOK(x,y){ if(!pipRing(outline,x,y)) return false; for(const h of holesAll) if (pipRing(h,x,y)) return false; return true; }
  window.__spawnInfo = { info, outline, holesAll };
  const rays=[]; const C=[1928,1146];
  for (let k=0;k<32;k++){ const b=k*11.25; const rad=b*Math.PI/180; const dx=Math.sin(rad), dy=-Math.cos(rad); let found=-1; for (let r=1800; r>=400; r-=0.5){ if (landOK(C[0]+dx*r, C[1]+dy*r)) { found=r; break; } } rays.push(+found.toFixed(1)); }
  return JSON.stringify({ mainland: comp.filter(v => v === mainComp).length, holes: (w.holes||[]).map(h => h.length/2), rays32: rays, landAtVoidCenter: landOK(1928,1146) });
})()`;

// =====================================================================
// (C) Feasibility scan — per-bearing max centre radius (6-region cluster +
//     30 wu water clearance), best 36 deg rotation, final clusters and all
//     pairwise metrics. Installs window.__spawnResult. Clearance = exact
//     point-segment distance to coastRing + all water rings (early exit).
// =====================================================================
export const SCRIPT_C_FEASIBILITY_SCAN = `(async () => {
  const S = window.__spawn, I = window.__spawnInfo;
  const regs = S.regs, adj = S.adjArr, comp = S.comp, mainComp = S.mainComp;
  const info = I.info, outline = I.outline, holes = I.holesAll;
  const C = [1928, 1146];
  const holeBoxes = holes.map(h => { let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9; for(let j=0;j<h.length;j+=2){const x=h[j],y=h[j+1]; if(x<x0)x0=x; if(x>x1)x1=x; if(y<y0)y0=y; if(y>y1)y1=y;} return { ring:h, x0:x0, y0:y0, x1:x1, y1:y1 }; });
  function pipRing(r,x,y){ let ins=false; const n=r.length/2; for(let i=0;i<n;i++){ const j=(i+1)%n; const yi=r[2*i+1], yj=r[2*j+1]; if ((yi>y)!==(yj>y)){ const xr=(r[2*j]-r[2*i])*(y-yi)/(yj-yi)+r[2*i]; if (x<xr) ins=!ins; } } return ins; }
  function pipRings(rings,x,y){ let ins=false; for (const r of rings){ const n=r.length/2; for(let i=0;i<n;i++){ const j=(i+1)%n; const yi=r[2*i+1], yj=r[2*j+1]; if ((yi>y)!==(yj>y)){ const xr=(r[2*j]-r[2*i])*(y-yi)/(yj-yi)+r[2*i]; if (x<xr) ins=!ins; } } } return ins; }
  function distSeg(px,py,x1,y1,x2,y2){ const dx=x2-x1, dy=y2-y1; let t=((px-x1)*dx+(py-y1)*dy)/(dx*dx+dy*dy); if(t<0)t=0; else if(t>1)t=1; const ex=px-(x1+t*dx), ey=py-(y1+t*dy); return Math.sqrt(ex*ex+ey*ey); }
  function waterDistLE(x,y,lim){ let best=lim; for (const r of [outline]){ const n=r.length/2; for(let i=0;i<n;i++){ const j=(i+1)%n; const d=distSeg(x,y,r[2*i],r[2*i+1],r[2*j],r[2*j+1]); if(d<best){best=d; if(best<lim) return best;} } }
    for (const hb of holeBoxes){ const bx = x<hb.x0? hb.x0-x : (x>hb.x1? x-hb.x1 : 0); const by = y<hb.y0? hb.y0-y : (y>hb.y1? y-hb.y1 : 0); if (bx*bx+by*by>=best*best) continue; const r=hb.ring; const n=r.length/2; for(let i=0;i<n;i++){ const j=(i+1)%n; const d=distSeg(x,y,r[2*i],r[2*i+1],r[2*j],r[2*j+1]); if(d<best){best=d; if(best<lim) return best;} } }
    return best; }
  const CS=90; const grid=new Map();
  for (let i=0;i<regs.length;i++){ const g=info[i]; const gx0=Math.floor(g.x0/CS),gx1=Math.floor(g.x1/CS),gy0=Math.floor(g.y0/CS),gy1=Math.floor(g.y1/CS);
    for (let gx=gx0;gx<=gx1;gx++) for (let gy=gy0;gy<=gy1;gy++){ const k=gx+':'+gy; let a=grid.get(k); if(!a){a=[];grid.set(k,a);} a.push(i); } }
  function seedAt(x,y){ const a=grid.get(Math.floor(x/CS)+':'+Math.floor(y/CS)); if(!a) return -1; for (const i of a){ if (comp[i]!==mainComp) continue; const g=regs[i]; if (x<g.x0||x>g.x1||y<g.y0||y>g.y1) continue; if (pipRings(g.rings,x,y)) return i; } return -1; }
  const MIN_NET=420, MAX_NV=150, MAX_CD=150, CLEAR=30;
  function buildCluster(x,y,seed){
    const arr=[seed]; const inSet=new Set([seed]); const frontier=new Set(); for (const v of adj[seed]) frontier.add(v);
    while (arr.length<6){
      let best=-1,bd=1e18,best2=-1,bd2=1e18;
      for (const v of frontier){ const g=info[v]; const dx=g.cx-x, dy=g.cy-y; const d=dx*dx+dy*dy; const okf=(g.net>=MIN_NET && g.nv<=MAX_NV);
        if (okf){ if (d<bd||(d===bd&&v<best)){bd=d;best=v;} } else { if (d<bd2||(d===bd2&&v<best2)){bd2=d;best2=v;} } }
      const pick = best>=0? best : best2; const pk = best>=0? bd : bd2;
      if (pick<0) return null; if (pk>MAX_CD*MAX_CD) return null;
      arr.push(pick); inSet.add(pick); frontier.delete(pick);
      for (const v of adj[pick]) if (!inSet.has(v)) frontier.add(v);
    }
    return arr;
  }
  function validAt(x,y){
    if (waterDistLE(x,y,CLEAR) < CLEAR) return null;
    if (!pipRing(outline,x,y)) return null;
    for (const hb of holeBoxes){ if (x>=hb.x0&&x<=hb.x1&&y>=hb.y0&&y<=hb.y1){ if (pipRing(hb.ring,x,y)) return null; } }
    const seed=seedAt(x,y); if (seed<0) return null;
    const si=info[seed]; if (si.net<MIN_NET || si.nv>MAX_NV) return null;
    const arr=buildCluster(x,y,seed); if (!arr) return null;
    for (const i of arr) if (comp[i]!==mainComp) return null;
    return { seed:seed, arr:arr };
  }
  const rmax=new Float64Array(360);
  for (let b=0;b<360;b++){
    const rad=b*Math.PI/180; const dx=Math.sin(rad), dy=-Math.cos(rad);
    let found=-1;
    for (let r=1750;r>=1150;r-=5){ if (validAt(C[0]+dx*r, C[1]+dy*r)){ found=r; break; } }
    if (found<0){ rmax[b]=0; continue; }
    let bestR=found;
    for (let r=found+4;r>=found;r--){ if (validAt(C[0]+dx*r, C[1]+dy*r)){ bestR=r; break; } }
    rmax[b]=bestR;
  }
  let bestT=0, bestM=-1;
  for (let t=0;t<36;t++){ let m=1e18; for (let k=0;k<10;k++){ const v=rmax[(t+36*k)%360]; if(v<m) m=v; } if (m>bestM){ bestM=m; bestT=t; } }
  let R=bestM;
  function clustersAt(Rr){ const out=[]; for (let k=0;k<10;k++){ const b=(bestT+36*k)%360; const rad=b*Math.PI/180; const x=C[0]+Math.sin(rad)*Rr, y=C[1]-Math.cos(rad)*Rr; const v=validAt(x,y); if (!v) return null; out.push({ b:b, x:x, y:y, seed:v.seed, arr:v.arr }); } return out; }
  let cl=clustersAt(R); let guard=0;
  while (!cl && guard<80){ R-=1; cl=clustersAt(R); guard++; }
  window.__spawnResult = { t:bestT, R:R, spawns: cl.map((s,ix)=>({ n:ix+1, bearing:s.b, x:+s.x.toFixed(2), y:+s.y.toFixed(2), r:R, seedIdx:s.seed, membersIdx:s.arr })), rmax:Array.from(rmax), C:C };
  return JSON.stringify({ bestT:bestT, R:R, bearings:cl.map(s=>s.b) });
})()`;

// =====================================================================
// (D) Preview render — Phase-12 rasteriser pattern: clone the live map SVG,
//     bake CSS variables into attributes, append the spawn overlay built from
//     the reserved regions' own `d` path data, rasterise over the sea fill,
//     draw centre dots/labels, download PNGs (p13-*.png).
// =====================================================================
export const SCRIPT_D_PREVIEW_RENDER = `(async () => {
  const S = window.__spawn, I = window.__spawnInfo, RES = window.__spawnResult;
  const regs = S.regs;
  function vertsOf(sp){ const o=[]; for (const i of sp.membersIdx){ for (const ring of regs[i].rings){ const n=ring.length/2; for (let q=0;q<n;q++) o.push([ring[2*q], ring[2*q+1]]); } } return o; }
  const svg = [...document.querySelectorAll('svg')].find(s => s.querySelector('path[id="region-0"]'));
  const SEA = '#0f3d47';
  const rp = ring => { let d = ''; for (let i = 0; i < ring.length; i += 2) d += (i ? 'L' : 'M') + ring[i] + ' ' + ring[i+1]; return d + 'Z'; };
  const cs = getComputedStyle(document.documentElement);
  const bake = el => {
    if (el.attributes) for (const a of el.attributes) {
      let v = a.value;
      if (typeof v === 'string' && v.indexOf('var(') >= 0) {
        let o = '', i = 0;
        while (true) { const j = v.indexOf('var(', i); if (j < 0) { o += v.slice(i); break; } o += v.slice(i, j);
          const k = v.indexOf(')', j); const name = v.slice(j + 4, k).trim(); o += cs.getPropertyValue(name).trim(); i = k + 1; }
        a.value = o;
      }
    }
    for (const c of el.children) bake(c);
  };
  const dOfSpawn = sp => sp.membersIdx.map(i => regs[i].rings.map(rp).join('')).join('');
  function addOverlay(clone){
    const NS = 'http://www.w3.org/2000/svg';
    const g = document.createElementNS(NS, 'g'); g.setAttribute('id', 'spawnLayer');
    const circ = document.createElementNS(NS, 'circle');
    circ.setAttribute('cx', '1928'); circ.setAttribute('cy', '1146'); circ.setAttribute('r', String(RES.R));
    circ.setAttribute('fill', 'none'); circ.setAttribute('stroke', '#8fc9ff'); circ.setAttribute('stroke-opacity', '0.55');
    circ.setAttribute('stroke-width', '1.6'); circ.setAttribute('stroke-dasharray', '10 9'); circ.setAttribute('vector-effect', 'non-scaling-stroke');
    g.appendChild(circ);
    for (const sp of RES.spawns){
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', dOfSpawn(sp)); p.setAttribute('fill', '#2f8cff'); p.setAttribute('fill-opacity', '0.08');
      p.setAttribute('fill-rule', 'evenodd'); p.setAttribute('stroke', '#2f8cff'); p.setAttribute('stroke-width', '3');
      p.setAttribute('stroke-linejoin', 'round'); p.setAttribute('vector-effect', 'non-scaling-stroke');
      g.appendChild(p);
    }
    clone.appendChild(g);
  }
  async function rasterize(vb, pw, ph){
    const clone = svg.cloneNode(true);
    bake(clone); addOverlay(clone);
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
  function vbParts(vb){ const a = vb.split(/[ ,]+/).map(Number); return { x:a[0], y:a[1], w:a[2], h:a[3] }; }
  function annotate(canvas, vb, withLabels){
    const P = vbParts(vb); const ctx = canvas.getContext('2d');
    const px = (x,y) => [ (x-P.x)/P.w*canvas.width, (y-P.y)/P.h*canvas.height ];
    for (const sp of RES.spawns){
      const [ax, ay] = px(sp.x, sp.y);
      ctx.beginPath(); ctx.arc(ax, ay, 5, 0, Math.PI*2); ctx.fillStyle = '#2f8cff'; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = '#ffffff'; ctx.stroke();
      if (withLabels){ ctx.font = 'bold 15px system-ui, sans-serif'; ctx.lineWidth = 3; ctx.strokeStyle = '#062a52';
        ctx.strokeText('S' + sp.n, ax + 9, ay + 5); ctx.fillStyle = '#ffffff'; ctx.fillText('S' + sp.n, ax + 9, ay + 5); }
    }
    return canvas;
  }
  async function download(canvas, name){ const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
    return { name: name, bytes: blob.size }; }
  const fitVb = svg.getAttribute('viewBox');
  const downloads = [];
  const fit = annotate(await rasterize(fitVb, 1590, 1250), fitVb, true);
  downloads.push(await download(fit, 'p13-spawns-fit.png'));
  const frames = [
    ['p13-spawn-S3-east-tip.png', 3555, 1287, 600],
    ['p13-spawn-S5-south.png',   2297, 2746, 600],
    ['p13-spawn-S8-west.png',     292, 1003, 600],
    ['p13-spawn-S10-north.png',  1560, -420, 600]
  ];
  for (const f of frames){
    const cw = 1200, ch = Math.round(1200 * (f[3] * 0.786) / f[3]);
    const vb = (f[1] - f[3]/2) + ' ' + (f[2] - (f[3]*0.786)/2) + ' ' + f[3] + ' ' + (f[3]*0.786);
    const c = annotate(await rasterize(vb, cw, ch), vb, true);
    downloads.push(await download(c, f[0]));
  }
  return JSON.stringify({ fitVb, downloads });
})()`;

// =====================================================================
// (E) Final assertions — BFS connectivity 6/6 per cluster, all centroids on
//     land, centre on land, exact radius. Then the full radius-array dump:
//       JSON.stringify(Array.from(window.__spawnResult.rmax))
// =====================================================================
export const SCRIPT_E_ASSERT = `(() => {
  const S = window.__spawn, I = window.__spawnInfo, RES = window.__spawnResult;
  function pipRing(r,x,y){ let ins=false; const n=r.length/2; for(let i=0;i<n;i++){ const j=(i+1)%n; const yi=r[2*i+1], yj=r[2*j+1]; if ((yi>y)!==(yj>y)){ const xr=(r[2*j]-r[2*i])*(y-yi)/(yj-yi)+r[2*i]; if (x<xr) ins=!ins; } } return ins; }
  function landOK(x,y){ if(!pipRing(I.outline,x,y)) return false; for(const h of I.holesAll) if (pipRing(h,x,y)) return false; return true; }
  const out = [];
  for (const sp of RES.spawns){
    const r = Math.hypot(sp.x-1928, sp.y-1146);
    const adjM = new Map(sp.membersIdx.map(i => [i, []]));
    for (const e of sp.edges){ const ia = parseInt(e[0].slice(7),10), ib = parseInt(e[1].slice(7),10); adjM.get(ia).push(ib); adjM.get(ib).push(ia); }
    const seen = new Set([sp.seedIdx]); const st = [sp.seedIdx];
    while (st.length){ const u = st.pop(); for (const v of adjM.get(u)) if (!seen.has(v)) { seen.add(v); st.push(v); } }
    let centOnLand = 0;
    for (const i of sp.membersIdx){ const g = I.info[i]; if (landOK(g.cx, g.cy)) centOnLand++; }
    out.push({ n: sp.n, radius:+r.toFixed(3), bfsReach: seen.size, of: sp.membersIdx.length, centroidsOnLand: centOnLand, centerOnLand: landOK(sp.x, sp.y) });
  }
  return JSON.stringify(out);
})()`;
