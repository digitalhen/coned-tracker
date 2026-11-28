// Address lookup. NYC addresses go to the city's own GeoSearch; Westchester and Long Island go to Photon (OpenStreetMap).
import { UA } from '../config.ts';

export type Place = { label: string; sub: string; lat: number; lng: number };
const cache = new Map<string, { at: number; v: Place[] }>();
const BBOX = '-74.30,40.45,-71.80,41.40';

async function j(url: string): Promise<any> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 6000);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: ctl.signal });
    return r.ok ? await r.json() : null;
  } catch { return null; } finally { clearTimeout(t); }
}

async function nyc(text: string, mode: 'autocomplete' | 'search'): Promise<Place[]> {
  const d = await j(`https://geosearch.planninglabs.nyc/v2/${mode}?text=${encodeURIComponent(text)}&size=5`);
  return (d?.features ?? []).map((f: any) => ({
    label: tidy(f.properties.name ?? f.properties.label),
    sub: [f.properties.neighbourhood, f.properties.borough, f.properties.postalcode].filter(Boolean).join(', '),
    lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0],
  }));
}

async function photon(text: string): Promise<Place[]> {
  const d = await j(`https://photon.komoot.io/api/?q=${encodeURIComponent(text)}&bbox=${BBOX}&limit=5&lang=en`);
  return (d?.features ?? [])
    .filter((f: any) => ['New York'].includes(f.properties.state))
    .map((f: any) => {
      const p = f.properties;
      const street = [p.housenumber, p.street].filter(Boolean).join(' ');
      return { label: street || p.name || '', sub: [p.city ?? p.district, p.county, p.postcode].filter(Boolean).join(', '), lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0] };
    })
    .filter((x: Place) => x.label);
}

export async function geocode(text: string, mode: 'autocomplete' | 'search' = 'autocomplete'): Promise<Place[]> {
  const key = `${mode}:${text.trim().toLowerCase()}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 24 * 3600_000) return hit.v;
  const [a, b] = await Promise.all([nyc(text, mode), photon(text)]);
  const out: Place[] = [];
  for (const p of [...a, ...b]) {
    if (out.some((o) => Math.abs(o.lat - p.lat) < 0.0005 && Math.abs(o.lng - p.lng) < 0.0005)) continue;
    // Photon results inside NYC duplicate GeoSearch's; keep the city's.
    if (b.includes(p) && a.length && /New York|Brooklyn|Queens|Bronx|Staten Island/.test(p.sub) && !/County/.test(p.sub)) continue;
    out.push(p);
  }
  const v = out.slice(0, 6);
  if (cache.size > 5000) cache.clear();
  cache.set(key, { at: Date.now(), v });
  return v;
}

/** Nearest street name for a point, cached forever in pb_kv. Used to name hotspots ("Avenue C, Stuyvesant Town"). */
export async function streetNear(lat: number, lng: number): Promise<string | null> {
  const { kvGet, kvSet } = await import('../db.ts');
  const key = `rev:${lat.toFixed(4)},${lng.toFixed(4)}`;
  const hit = await kvGet<string | null>(key);
  if (hit !== undefined) return hit;
  let name: string | null = null;
  const d = await j(`https://geosearch.planninglabs.nyc/v2/reverse?point.lat=${lat}&point.lon=${lng}&size=1`);
  const f = d?.features?.[0];
  if (f && f.properties?.distance != null && f.properties.distance < 0.3) {
    const p = f.properties;
    name = [tidy(p.street ?? ''), p.neighbourhood].filter(Boolean).join(', ');
  } else {
    const ph = await j(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lng}`);
    const p = ph?.features?.[0]?.properties;
    if (p) name = [p.street, p.locality ?? p.district ?? p.city].filter(Boolean).join(', ') || null;
  }
  await kvSet(key, name);
  return name;
}

function tidy(s: string): string {
  return s === s.toUpperCase() ? titleish(s)!.replace(/\b(\d+) (Avenue|Street|Road|Place|Drive)\b/g, (_m, n, w) => `${n}${ord(Number(n))} ${w}`) : s;
}
function ord(n: number) { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return s[(v - 20) % 10] || s[v] || s[0]; }

function titleish(s?: string) {
  return s ? s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\b(\d+)(St|Nd|Rd|Th)\b/g, (_m, n, x) => n + x.toLowerCase()) : s;
}
