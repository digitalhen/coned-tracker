// Builds data/districts.json from ConEd's district layers and NY State town boundaries.
// Inputs live in data/layers/ (ConEd thematic_areas.json files and NYS Civil Boundaries GeoJSON).
import fs from 'node:fs';
import path from 'node:path';
import { decodePolyline, encodePolyline, type LatLng } from '../src/lib/geo.ts';
import { CB_NAMES, cbLabel, titleCase } from '../src/lib/names.ts';

const dir = path.resolve('data/layers');
type Out = { id: string; name: string; label: string; rings: string[] };
const out: Record<string, Out[]> = {};

function coned(file: string, layer: string, label: (id: string, title: string) => { name: string; label: string }) {
  const j = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
  out[layer] = j.file_data.map((f: any) => {
    const rings = (f.geom?.a ?? []).filter((r: string) => decodePolyline(r).length > 2);
    return { id: String(f.id), ...label(String(f.id), String(f.title)), rings };
  }).filter((f: Out) => f.rings.length);
}

coned('communityboards.json', 'cb', (id) => ({ name: CB_NAMES[id] ?? cbLabel(id), label: cbLabel(id) }));
coned('citycouncil.json', 'council', (id) => ({ name: `Council District ${id}`, label: `City Council District ${id}` }));
coned('nyassembly.json', 'assembly', (id) => ({ name: `Assembly District ${id}`, label: `NY Assembly District ${id}` }));
coned('nysenate.json', 'senate', (id) => ({ name: `Senate District ${id}`, label: `NY Senate District ${id}` }));
coned('congress.json', 'congress', (id) => ({ name: `Congressional District ${id}`, label: `NY Congressional District ${id}` }));
coned('westchester.json', 'wclegis', (id) => ({ name: `Legislator District ${id}`, label: `Westchester Board of Legislators District ${id}` }));

out.town = [];
for (const county of ['Westchester', 'Nassau', 'Suffolk']) {
  const g = JSON.parse(fs.readFileSync(path.join(dir, `muni_${county}.geojson`), 'utf8'));
  for (const f of g.features) {
    const polys: number[][][][] = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    const rings = polys.flat().map((r) => encodePolyline(r.map(([x, y]) => [y, x] as LatLng)));
    const p = f.properties;
    const type = String(p.MUNI_TYPE || '').toLowerCase();
    const name = titleCase(String(p.NAME));
    out.town.push({ id: `${county.toLowerCase()}-${name.toLowerCase().replace(/[^a-z]+/g, '-')}`, name, label: `${name} (${type || 'town'}), ${county} County`, rings });
  }
}

fs.writeFileSync('data/districts.json', JSON.stringify(out));
for (const [k, v] of Object.entries(out)) console.log(k, v.length);
console.log('bytes', fs.statSync('data/districts.json').size);
