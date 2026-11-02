// Compare the generator's region geometry against what the live DOM renders.
const modPath = process.argv[2];
const { getWorldB } = await import(modPath);
const w = getWorldB();
const arr = w.regions.map((r) => ({ n: parseInt(r.id.slice(7), 10), id: r.id, d: r.d })).sort((a, b) => a.n - b.n);
let h = 2166136261 >>> 0;
const mix = (s) => { for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } };
for (const r of arr) mix(r.id + '|' + r.d);
const seqOk = arr.every((r, i) => r.n === i);
console.log(JSON.stringify({
  genCount: arr.length,
  uniqueIds: new Set(arr.map((r) => r.id)).size,
  contiguousIds0toN: seqOk,
  fnvHash: h >>> 0,
  totalDChars: arr.reduce((s, r) => s + r.d.length, 0),
  sampleD: arr.slice(0, 2).map((r) => r.d.slice(0, 60)),
}, null, 1));
