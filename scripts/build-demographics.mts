// Builds data/tracts.json: census tracts with ACS 2019-2023 figures and, in NYC, 2024 presidential vote.
// Usage: npx tsx scripts/build-demographics.mts <dir with acsdt .dat files, tracts_*.geojson, ed_*.geojson, ed_pres.csv>
import fs from 'node:fs';
import path from 'node:path';
import { bboxOf, encodePolyline, insideRings, type LatLng } from '../src/lib/geo.ts';

const dir = process.argv[2];
if (!dir) throw new Error('pass the input directory');

function table(name: string): Map<string, Record<string, number>> {
  const lines = fs.readFileSync(path.join(dir, `${name}.dat`), 'utf8').trim().split('\n');
  const head = lines[0].split('|');
  const out = new Map<string, Record<string, number>>();
  for (const l of lines.slice(1)) {
    const v = l.split('|');
    const rec: Record<string, number> = {};
    head.forEach((h, i) => { if (i) rec[h] = Number(v[i]); });
    out.set(v[0].replace('1400000US', ''), rec);
  }
  return out;
}
const T = Object.fromEntries(['b01003', 'b25001', 'b19013', 'b17001', 'b03002', 'b25003', 'b25035', 'b25024'].map((t) => [t, table(t)]));
const ok = (x: number | undefined) => (x == null || !Number.isFinite(x) || x < 0 ? null : x);
const share = (a?: number, b?: number) => (a == null || !b || a < 0 ? null : Math.round((a / b) * 1000) / 1000);

// Douglas-Peucker in degrees; tracts only need to be accurate to a few metres.
function simplify(ring: LatLng[], tol = 0.00008): LatLng[] {
  // A closed ring starts and ends on the same point, so split it at the vertex farthest from the start.
  if (ring.length < 8) return ring;
  let far = 1, fd = 0;
  for (let i = 1; i < ring.length - 1; i++) { const d = Math.hypot(ring[i][0] - ring[0][0], ring[i][1] - ring[0][1]); if (d > fd) { fd = d; far = i; } }
  const a = dp(ring.slice(0, far + 1), tol), b = dp(ring.slice(far), tol);
  return [...a, ...b.slice(1)];
}
function dp(pts: LatLng[], tol: number): LatLng[] {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let max = 0, idx = -1;
    const [ay, ax] = pts[a], [by, bx] = pts[b];
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1e-12;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs(dy * (pts[i][1] - ax) - dx * (pts[i][0] - ay)) / len;
      if (d > max) { max = d; idx = i; }
    }
    if (max > tol && idx > 0) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

type Tract = { id: string; county: string; rings: LatLng[][]; bbox: number[]; land: number; c: LatLng; [k: string]: any };
const tracts: Tract[] = [];
for (const f of fs.readdirSync(dir).filter((f) => f.startsWith('tracts_'))) {
  const g = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  for (const ft of g.features) {
    const geom = ft.geometry; if (!geom) continue;
    const polys: number[][][][] = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
    const rings = polys.flat().map((r) => simplify(r.map(([x, y]) => [y, x] as LatLng)));
    const id = String(ft.properties.GEOID);
    const bb = bboxOf(rings);
    // Centroid of the largest ring's vertices is good enough for a label point.
    const big = rings.reduce((a, b) => (b.length > a.length ? b : a));
    const c: LatLng = [big.reduce((s, p) => s + p[0], 0) / big.length, big.reduce((s, p) => s + p[1], 0) / big.length];
    tracts.push({ id, county: id.slice(2, 5), rings, bbox: bb, land: Number(ft.properties.AREALAND) || 0, c });
  }
}

function csvRow(l: string): string[] {
  const out: string[] = []; let cur = '', q = false;
  for (let i = 0; i < l.length; i++) {
    const ch = l[i];
    if (q) { if (ch === '"') { if (l[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else if (ch !== '\r') cur += ch;
  }
  out.push(cur);
  return out;
}

// 2024 presidential vote by NYC election district, assigned to the tract holding the district's centroid.
const votes = new Map<string, { h: number; t: number; o: number }>();
for (const l of fs.readFileSync(path.join(dir, 'ed_pres.csv'), 'utf8').split('\n')) {
  const r = csvRow(l);
  if (r.length < 22) continue;
  const key = `${Number(r[11])}${String(Number(r[12])).padStart(3, '0')}`;
  const unit = r[20], n = Number(r[21]) || 0;
  const v = votes.get(key) ?? { h: 0, t: 0, o: 0 };
  if (/Harris/.test(unit)) v.h += n; else if (/Trump/.test(unit)) v.t += n;
  else if (!/Public Counter|Manually Counted|Absentee|Federal|Affidavit|Special Presidential|Emergency/.test(unit)) v.o += n;
  votes.set(key, v);
}
const tractVotes = new Map<string, { h: number; t: number; o: number }>();
let placed = 0, miss = 0, nofind = 0;
for (const f of fs.readdirSync(dir).filter((f) => f.startsWith('ed_') && f.endsWith('.geojson'))) {
  for (const ft of JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).features) {
    const v = votes.get(String(ft.properties.ElectDist)); if (!v || !ft.geometry) { miss++; continue; }
    const polys: number[][][][] = ft.geometry.type === 'Polygon' ? [ft.geometry.coordinates] : ft.geometry.coordinates;
    const ring = polys[0][0];
    const c: LatLng = [ring.reduce((s, p) => s + p[1], 0) / ring.length, ring.reduce((s, p) => s + p[0], 0) / ring.length];
    const t = tracts.find((t) => c[0] >= t.bbox[0] && c[0] <= t.bbox[1] && c[1] >= t.bbox[2] && c[1] <= t.bbox[3] && insideRings(c, t.rings));
    if (!t) { nofind++; continue; }
    const a = tractVotes.get(t.id) ?? { h: 0, t: 0, o: 0 };
    a.h += v.h; a.t += v.t; a.o += v.o; tractVotes.set(t.id, a); placed++;
  }
}
console.log("election districts placed", placed, "no vote", miss, "no tract", nofind);

const out = tracts.map((t) => {
  const g = (k: string) => T[k].get(t.id);
  const pop = ok(g('b01003')?.B01003_E001), hu = ok(g('b25001')?.B25001_E001);
  const race = g('b03002'), ten = g('b25003'), pov = g('b17001'), uis = g('b25024');
  const v = tractVotes.get(t.id);
  const tot = v ? v.h + v.t + v.o : 0;
  return {
    id: t.id, county: t.county, c: [Math.round(t.c[0] * 1e5) / 1e5, Math.round(t.c[1] * 1e5) / 1e5],
    rings: t.rings.map(encodePolyline), land_km2: Math.round(t.land / 1e4) / 100,
    pop, hu, income: ok(g('b19013')?.B19013_E001),
    poverty: share(pov?.B17001_E002, pov?.B17001_E001),
    white: share(race?.B03002_E003, race?.B03002_E001), black: share(race?.B03002_E004, race?.B03002_E001),
    asian: share(race?.B03002_E006, race?.B03002_E001), hispanic: share(race?.B03002_E012, race?.B03002_E001),
    renter: share(ten?.B25003_E003, ten?.B25003_E001),
    year_built: ok(g('b25035')?.B25035_E001) || null,
    small_homes: share(uis ? (uis.B25024_E002 ?? 0) + (uis.B25024_E003 ?? 0) : undefined, uis?.B25024_E001),
    votes: tot >= 50 ? tot : null, harris: tot >= 50 ? share(v!.h, tot) : null, trump: tot >= 50 ? share(v!.t, tot) : null,
  };
}).filter((t) => t.pop && t.pop >= 100 && t.hu);
fs.writeFileSync('data/tracts.json', JSON.stringify(out));
console.log('tracts', out.length, 'with votes', out.filter((t) => t.trump != null).length, 'bytes', fs.statSync('data/tracts.json').size);
