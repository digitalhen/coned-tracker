// Census tracts with ACS 2019-2023 figures (and 2024 presidential vote in NYC). Built by scripts/build-demographics.mts.
import fs from 'node:fs';
import path from 'node:path';
import { bboxOf, decodePolyline, insideRings, type LatLng } from './geo.ts';

export type Tract = {
  id: string; county: string; c: LatLng; rings: string[]; land_km2: number;
  pop: number; hu: number; income: number | null; poverty: number | null;
  white: number | null; black: number | null; asian: number | null; hispanic: number | null;
  renter: number | null; year_built: number | null; small_homes: number | null;
  votes: number | null; harris: number | null; trump: number | null;
};

export const COUNTY_NAME: Record<string, string> = {
  '005': 'Bronx', '047': 'Brooklyn', '061': 'Manhattan', '081': 'Queens', '085': 'Staten Island', '119': 'Westchester', '059': 'Nassau', '103': 'Suffolk',
};

export const TRACTS: Tract[] = JSON.parse(fs.readFileSync(path.resolve('data/tracts.json'), 'utf8'));
export const TRACT_BY_ID = new Map(TRACTS.map((t) => [t.id, t]));

// Grid index of decoded rings for fast point lookup.
const CELL = 0.02;
const grid = new Map<string, { t: Tract; rings: LatLng[][]; bb: [number, number, number, number] }[]>();
for (const t of TRACTS) {
  const rings = t.rings.map(decodePolyline);
  const bb = bboxOf(rings);
  for (let a = Math.floor(bb[0] / CELL); a <= Math.floor(bb[1] / CELL); a++)
    for (let b = Math.floor(bb[2] / CELL); b <= Math.floor(bb[3] / CELL); b++) {
      const k = `${a}:${b}`;
      (grid.get(k) ?? grid.set(k, []).get(k)!).push({ t, rings, bb });
    }
}

export function tractAt(pt: LatLng): Tract | undefined {
  for (const e of grid.get(`${Math.floor(pt[0] / CELL)}:${Math.floor(pt[1] / CELL)}`) ?? []) {
    if (pt[0] < e.bb[0] || pt[0] > e.bb[1] || pt[1] < e.bb[2] || pt[1] > e.bb[3]) continue;
    if (insideRings(pt, e.rings)) return e.t;
  }
  return undefined;
}
