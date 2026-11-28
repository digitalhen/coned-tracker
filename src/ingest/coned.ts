// Con Edison's outage map (iFactor StormCenter at outagemap.coned.com).
import { decodePoint } from '../lib/geo.ts';
import { getJson, HttpError, limiter, parseEtr } from './fetch.ts';
import { pointKey, type Point } from './episodes.ts';

const BASE = 'https://outagemap.coned.com/resources/data/external/interval_generation_data';
const HEADERS = { Referer: 'https://outagemap.coned.com/external/default.html' };
// Zoom-10 tiles that cover the ConEd service area (NYC and Westchester).
const ROOTS = ['00', '01', '02', '03', '10', '11', '12', '13', '20', '21', '22', '23', '30', '31', '32', '33'].map((s) => '03201011' + s);
const MAX_LEN = 16;

export type Cluster = { lat: number; lng: number; cust: number; nOut: number | null; etr: Date | null };
export type AreaReport = { key: string; name: string; parent: string | null; depth: number; custOut: number; custServed: number | null; nOutages: number | null; etr: Date | null };
export type FeedUpdate = {
  directory: string; generatedAt: Date; custOut: number; custServed: number | null; nOutages: number | null; mode: string;
  points: Point[]; clusters: Cluster[]; areas: AreaReport[];
};

export async function conedDirectory(): Promise<string> {
  const m = await getJson<{ directory: string }>(`${BASE}/metadata.json`, HEADERS);
  return m.directory;
}

export function conedCrew(code: unknown): string | null {
  const c = typeof code === 'string' ? code.trim().toUpperCase() : '';
  return c || null;
}

/** One raw ConEd map record → a point, or a cluster when ConEd groups several outages. */
export function conedRecord(r: any): { point?: Point; cluster?: Cluster } {
  const pt = r.geom?.p?.[0] ? decodePoint(r.geom.p[0]) : null;
  if (!pt) return {};
  const d = r.desc ?? {};
  const cust = Number(d.cust_a?.val ?? 0);
  if (d.cluster) return { cluster: { lat: pt[0], lng: pt[1], cust, nOut: d.n_out ?? null, etr: parseEtr(d.etr) } };
  return {
    point: {
      key: pointKey('coned', pt[0], pt[1]), incidentId: null, lat: pt[0], lng: pt[1], area: r.geom?.a?.[0] ?? null, cust,
      cause: d.cause ?? null, problem: d.reported_problem ?? null, crew: conedCrew(d.crew_status), etr: parseEtr(d.etr), start: null,
    },
  };
}

async function crawl(dir: string): Promise<{ points: Point[]; clusters: Cluster[] }> {
  const run = limiter(8);
  const points = new Map<string, Point>();
  const clusters: Cluster[] = [];

  async function tile(qk: string): Promise<void> {
    let recs: any[];
    try {
      recs = (await run(() => getJson<any>(`${BASE}/${dir}/outages/${qk}.json`, HEADERS))).file_data ?? [];
    } catch (e) {
      if (e instanceof HttpError && (e.status === 403 || e.status === 404)) return; // empty tile
      throw e;
    }
    const here: Cluster[] = [];
    for (const r of recs) {
      const { point, cluster } = conedRecord(r);
      if (point) points.set(point.key, point);
      if (cluster) here.push(cluster);
    }
    if (here.length && qk.length < MAX_LEN) {
      await Promise.all(['0', '1', '2', '3'].map((c) => tile(qk + c)));
    } else {
      clusters.push(...here);
    }
  }

  await Promise.all(ROOTS.map(tile));
  return { points: [...points.values()], clusters };
}

function areaTree(node: any, prefix: string, parent: string | null, depth: number, out: AreaReport[]) {
  for (const a of node.areas ?? []) {
    const name = String(a.area_name ?? '').trim();
    if (!name || name.startsWith('CONEDFUZZY')) continue;
    const key = `${prefix}${parent ? parent.split(':')[1] + '/' : ''}${name}`;
    out.push({ key, name, parent, depth, custOut: Number(a.cust_a?.val ?? 0), custServed: a.cust_s ?? null, nOutages: a.total_outages ?? null, etr: parseEtr(a.etr) });
    if (depth < 2) areaTree(a, prefix, key, depth + 1, out);
  }
}

export async function fetchConed(dir: string): Promise<FeedUpdate> {
  const [data, nyc, wc] = await Promise.all([
    getJson<any>(`${BASE}/${dir}/data.json`, HEADERS),
    getJson<any>(`${BASE}/${dir}/report_nyc.json`, HEADERS).catch(() => null),
    getJson<any>(`${BASE}/${dir}/report_westchester.json`, HEADERS).catch(() => null),
  ]);
  const s = data.summaryFileData;
  const { points, clusters } = await crawl(dir);
  const areas: AreaReport[] = [];
  // report_nyc: [NYC total] → boroughs → neighborhoods. report_westchester: [county] → municipalities.
  for (const rep of [nyc, wc]) {
    const top = rep?.file_data?.areas?.[0];
    if (top) areaTree(top, 'coned:', null, 1, areas);
  }
  return {
    directory: dir,
    generatedAt: new Date(s.date_generated),
    custOut: Number(s.total_cust_a?.val ?? 0),
    custServed: s.total_cust_s ?? null,
    nOutages: s.total_outages ?? null,
    mode: s.page_mode?.mode ?? 'BLUESKY',
    points, clusters, areas,
  };
}
