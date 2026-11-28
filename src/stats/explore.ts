// Rows for the data explorer: tracts, or tracts rolled up into community boards and council districts.
import { q } from '../db.ts';
import { DISTRICTS, findDistrict, locate, type LayerKey } from '../lib/districts.ts';
import { BOROUGHS } from '../lib/names.ts';
import { cached, FIN } from './stats.ts';
import { OUTCOMES, tractRows, VARS } from './model.ts';

export type Geo = 'tract' | 'cb' | 'council';
export const GEOS: { key: Geo; label: string }[] = [
  { key: 'tract', label: 'Census tracts' }, { key: 'cb', label: 'Community boards' }, { key: 'council', label: 'Council districts' },
];

const r3 = (x: number | null | undefined) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 1000) / 1000);

export async function exploreRows(geo: Geo) {
  return cached(`explore:${geo}`, 30 * 60_000, async () => {
    const { rows } = await tractRows();
    if (geo === 'tract') {
      return rows.map((r) => ({
        id: r.id, name: `Tract ${Number(r.id.slice(5)) / 100}`, region: r.region, hu: r.hu, pop: r.pop, n: r.n,
        ...Object.fromEntries(Object.keys(VARS).map((k) => [k, r3((r as any)[k])])),
        rate: r3(r.rate), med: r3(r.med), arrive: r3(r.arrive), etrMet: r3(r.etrMet), custHoursPer: r3(r.custHours / r.hu),
      }));
    }
    const layer = geo as LayerKey;
    // Demographics: housing-unit-weighted averages of the tracts whose centre falls in the district.
    const agg = new Map<string, { hu: number; pop: number; n: number; ch: number; sums: Record<string, [number, number]> }>();
    for (const r of rows) {
      const d = locate(layer, r.c)?.id;
      if (!d) continue;
      const a = agg.get(d) ?? { hu: 0, pop: 0, n: 0, ch: 0, sums: {} };
      a.hu += r.hu; a.pop += r.pop; a.n += r.n; a.ch += r.custHours;
      for (const k of Object.keys(VARS)) {
        const v = (r as any)[k];
        if (v == null) continue;
        const w = k === 'trump' ? r.votes ?? 0 : r.hu;
        const s = a.sums[k] ?? [0, 0]; s[0] += v * w; s[1] += w; a.sums[k] = s;
      }
      agg.set(d, a);
    }
    // Outcomes straight from the outages in each district.
    const out = await q(`SELECT ${layer} id, count(*)::int n,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM ${FIN} - first_seen)/3600) FILTER (WHERE ended_at IS NOT NULL AND NOT censored) med,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM t_arrived - first_seen)/3600) FILTER (WHERE ended_at IS NOT NULL AND NOT censored AND t_arrived >= first_seen) arrive,
        avg((${FIN} <= etr_first)::int) FILTER (WHERE ended_at IS NOT NULL AND NOT censored AND etr_first IS NOT NULL) etr_met
      FROM pb_episodes WHERE utility='coned' AND ${layer} IS NOT NULL GROUP BY 1`);
    const byId = new Map(out.map((o) => [o.id, o]));
    return DISTRICTS[layer].filter((d) => agg.has(d.id) && !(layer === 'cb' && d.id === '414')).map((d) => {
      const a = agg.get(d.id)!, o = byId.get(d.id);
      return {
        id: d.id, name: d.name, label: d.label, region: layer === 'cb' ? BOROUGHS[d.id[0]] : regionOfCouncil(d.id), hu: a.hu, pop: a.pop, n: o?.n ?? 0,
        ...Object.fromEntries(Object.keys(VARS).map((k) => [k, a.sums[k] && a.sums[k][1] ? r3(a.sums[k][0] / a.sums[k][1]) : null])),
        rate: r3(((o?.n ?? 0) / a.hu) * 1000), med: r3(o?.med), arrive: r3(o?.arrive), etrMet: r3(o?.etr_met), custHoursPer: r3(a.ch / a.hu),
      };
    });
  });
}

function regionOfCouncil(id: string): string {
  const n = Number(id);
  if (n <= 10) return 'Manhattan';
  if (n <= 18) return 'Bronx';
  if (n <= 32) return 'Queens';
  if (n <= 48) return 'Brooklyn';
  return 'Staten Island';
}

export async function exploreGeometry(geo: Geo) {
  return cached(`exgeo:${geo}`, 24 * 3600_000, async () => {
    if (geo === 'tract') {
      const { TRACTS } = await import('../lib/tracts.ts');
      return Object.fromEntries(TRACTS.map((t) => [t.id, t.rings]));
    }
    return Object.fromEntries(DISTRICTS[geo as LayerKey].map((d) => [d.id, d.encoded]));
  });
}

export function exploreMeta() {
  return { geos: GEOS, vars: VARS, outcomes: OUTCOMES, link: { cb: '/area/cb/', council: '/area/council/' } };
}

export { findDistrict };
