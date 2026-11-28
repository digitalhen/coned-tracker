// PSEG Long Island's outage map (Kubra StormCenter). Serves the Rockaways, Nassau and Suffolk.
import { decodePoint, quadkey } from '../lib/geo.ts';
import { getJson, HttpError, limiter, parseEtr } from './fetch.ts';
import { pointKey, type Point } from './episodes.ts';
import { parseRelativeEtr } from '../lib/time.ts';
import type { AreaReport, Cluster, FeedUpdate } from './coned.ts';

const INSTANCE = '48006d55-45bb-40a4-99a6-1289326f0d0d';
const VIEW = 'fb50e444-70e5-4b69-b868-28463b5dbd19';
const API = `https://kubra.io/stormcenter/api/v1/stormcenters/${INSTANCE}/views/${VIEW}`;
const MAX_ZOOM = 16;
// Long Island plus the Rockaways.
const BBOX = { s: 40.52, n: 41.2, w: -74.0, e: -71.8 };

export type PsegState = { directory: string; data: string; cluster: string; report: string | null };

export async function psegState(): Promise<PsegState> {
  const st = await getJson<any>(`${API}/currentState?preview=false`);
  const data: string = st.data.interval_generation_data;           // data/<id>
  const cluster: string = st.data.cluster_interval_generation_data; // cluster-data/{qkh}/<a>/<id>
  let report: string | null = null;
  try {
    const cfg = await getJson<any>(`${API}/configuration/${st.stormcenterDeploymentId}?preview=false`);
    const m = JSON.stringify(cfg).match(/public\/reports\/[0-9a-f-]+_report\.json/);
    report = m ? m[0] : null;
  } catch { /* the report is optional */ }
  return { directory: data.split('/').pop()!, data, cluster, report };
}

const text = (v: any): string | null => (v && typeof v === 'object' ? v['EN-US'] ?? v.orig ?? null : typeof v === 'string' ? v : null);

export function psegCrew(v: any): string | null {
  const s = String(v?.orig ?? v?.['EN-US'] ?? '').toLowerCase();
  if (!s) return null;
  if (/on ?site|cleared|restor|in progress/.test(s)) return 'ARR';
  if (/dispatch|en ?route|assess/.test(s)) return 'DSP';
  if (/assign/.test(s)) return 'ASN';
  return 'NEW';
}

function startTiles(): string[] {
  const z = 8, set = new Set<string>();
  for (let lat = BBOX.s; lat <= BBOX.n + 0.5; lat += 0.5)
    for (let lng = BBOX.w; lng <= BBOX.e + 0.5; lng += 0.5)
      set.add(quadkey(Math.min(lat, BBOX.n), Math.min(lng, BBOX.e), z));
  return [...set];
}

export async function fetchPseg(st: PsegState): Promise<FeedUpdate> {
  const summary = await getJson<any>(`https://kubra.io/${st.data}/public/summary-1/data.json`);
  const tot = summary.summaryFileData.totals[0];
  const run = limiter(8);
  const points = new Map<string, Point>();
  const clusters: Cluster[] = [];

  const gen = new Date(summary.summaryFileData.date_generated);
  async function tile(qk: string): Promise<void> {
    const qkh = qk.slice(-3).split('').reverse().join('');
    let recs: any[];
    try {
      recs = (await run(() => getJson<any>(`https://kubra.io/${st.cluster.replace('{qkh}', qkh)}/public/cluster-1/${qk}.json`))).file_data ?? [];
    } catch (e) {
      if (e instanceof HttpError && (e.status === 403 || e.status === 404)) return;
      throw e;
    }
    let hasCluster = false;
    const here: Cluster[] = [];
    for (const r of recs) {
      const pt = r.geom?.p?.[0] ? decodePoint(r.geom.p[0]) : null;
      if (!pt) continue;
      const d = r.desc ?? {};
      const cust = Number(d.cust_a?.val ?? 0);
      if (d.cluster) { hasCluster = true; here.push({ lat: pt[0], lng: pt[1], cust, nOut: d.n_out ?? null, etr: parseEtr(d.etr) }); continue; }
      const incident = typeof d.id === 'string' && d.id ? d.id : null;
      const key = incident ? `p:${incident}` : pointKey('pseg', pt[0], pt[1]);
      points.set(key, {
        key, incidentId: incident, lat: pt[0], lng: pt[1], area: r.geom?.a?.[0] ?? null, cust,
        cause: text(d.cause), problem: text(d.crewType), crew: psegCrew(d.crew_status), etr: parseEtr(d.etr) ?? parseRelativeEtr(d.etrRange, gen),
        start: d.start_time ? new Date(d.start_time) : null,
      });
    }
    if (hasCluster && qk.length < MAX_ZOOM) await Promise.all(['0', '1', '2', '3'].map((c) => tile(qk + c)));
    else clusters.push(...here);
  }
  await Promise.all(startTiles().map(tile));

  const areas: AreaReport[] = [];
  if (st.report) {
    try {
      const rep = await getJson<any>(`https://kubra.io/${st.data}/${st.report}`);
      for (const county of rep.file_data?.areas ?? []) {
        const ck = `pseg:${county.name}`;
        areas.push({ key: ck, name: county.name, parent: null, depth: 1, custOut: Number(county.cust_a?.val ?? 0), custServed: county.cust_s ?? null, nOutages: null, etr: parseEtr(county.etr) });
        for (const town of county.areas ?? []) {
          areas.push({ key: `${ck}/${town.name}`, name: town.name, parent: ck, depth: 2, custOut: Number(town.cust_a?.val ?? 0), custServed: town.cust_s ?? null, nOutages: null, etr: parseEtr(town.etr) });
        }
      }
    } catch (e) { console.warn('[pseg] report failed', (e as Error).message); }
  }

  return {
    directory: st.directory,
    generatedAt: new Date(summary.summaryFileData.date_generated),
    custOut: Number(tot.total_cust_a?.val ?? 0),
    custServed: tot.total_cust_s ?? null,
    nOutages: tot.total_outages ?? null,
    mode: summary.summaryFileData.page_mode?.mode ?? 'BLUESKY',
    points: [...points.values()], clusters, areas,
  };
}
