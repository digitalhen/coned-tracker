// Tags a point with every district it falls in. Boundaries come from data/districts.json.
import fs from 'node:fs';
import path from 'node:path';
import { bboxOf, decodePolyline, insideRings, type LatLng } from './geo.ts';
import { BOROUGHS } from './names.ts';

export type LayerKey = 'cb' | 'council' | 'assembly' | 'senate' | 'congress' | 'wclegis' | 'town';
export const LAYERS: { key: LayerKey; plural: string; singular: string }[] = [
  { key: 'cb', plural: 'Community boards', singular: 'Community board' },
  { key: 'council', plural: 'City Council districts', singular: 'Council district' },
  { key: 'assembly', plural: 'Assembly districts', singular: 'Assembly district' },
  { key: 'senate', plural: 'State Senate districts', singular: 'Senate district' },
  { key: 'congress', plural: 'Congressional districts', singular: 'Congressional district' },
  { key: 'town', plural: 'Towns and cities (Westchester, Long Island)', singular: 'Town' },
  { key: 'wclegis', plural: 'Westchester legislator districts', singular: 'Legislator district' },
];

export type District = { layer: LayerKey; id: string; name: string; label: string; rings: LatLng[][]; bbox: [number, number, number, number]; encoded: string[] };

const file = path.resolve('data/districts.json');
const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<LayerKey, { id: string; name: string; label: string; rings: string[] }[]>;

export const DISTRICTS: Record<LayerKey, District[]> = {} as any;
for (const [layer, list] of Object.entries(raw) as [LayerKey, any[]][]) {
  DISTRICTS[layer] = list.map((d) => {
    const rings = d.rings.map(decodePolyline);
    return { layer, id: d.id, name: d.name, label: d.label, rings, bbox: bboxOf(rings), encoded: d.rings };
  });
}

export function findDistrict(layer: LayerKey, id: string): District | undefined {
  return DISTRICTS[layer]?.find((d) => d.id === id);
}

export function locate(layer: LayerKey, pt: LatLng): District | undefined {
  for (const d of DISTRICTS[layer] ?? []) {
    const [a, b, c, e] = d.bbox;
    if (pt[0] < a || pt[0] > b || pt[1] < c || pt[1] > e) continue;
    if (insideRings(pt, d.rings)) return d;
  }
  return undefined;
}

export type Tags = { borough: string | null; cb: string | null; council: string | null; assembly: string | null; senate: string | null; congress: string | null; wclegis: string | null; town: string | null; county: string | null };

export function tag(pt: LatLng): Tags {
  const cb = locate('cb', pt)?.id ?? null;
  const town = locate('town', pt)?.id ?? null;
  const wclegis = locate('wclegis', pt)?.id ?? null;
  let county: string | null = null;
  if (cb) county = BOROUGHS[cb[0]] ?? null;
  else if (town) county = town.split('-')[0];
  else if (wclegis) county = 'westchester';
  return {
    borough: cb ? BOROUGHS[cb[0]] : null,
    cb,
    council: cb ? locate('council', pt)?.id ?? null : null,
    assembly: locate('assembly', pt)?.id ?? null,
    senate: locate('senate', pt)?.id ?? null,
    congress: locate('congress', pt)?.id ?? null,
    wclegis,
    town,
    county,
  };
}

/** The region a point is reported under on the site: a borough, Westchester, Nassau or Suffolk. */
export function regionOf(t: Pick<Tags, 'borough' | 'county'>): string {
  if (t.borough) return t.borough;
  if (t.county === 'westchester') return 'Westchester';
  if (t.county === 'nassau') return 'Nassau';
  if (t.county === 'suffolk') return 'Suffolk';
  return 'Other';
}
