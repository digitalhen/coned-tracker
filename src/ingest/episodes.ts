// Turns a stream of map updates into outage episodes.
//
// The utilities' outage ids can't be trusted to follow one outage (ConEd's are slot numbers reused every
// update), so an episode is keyed by place: the outage's point, or a real incident id when the utility
// publishes one (PSEG Long Island). An outage that drops off the map and comes back at the same place
// within the gap is the same episode; after that it is a new one.
import { cellOf } from '../lib/geo.ts';
import { regionOf, tag } from '../lib/districts.ts';
import { tractAt } from '../lib/tracts.ts';
import { config } from '../config.ts';

export type Utility = 'coned' | 'pseg';

export type Point = {
  key: string;
  incidentId: string | null;
  lat: number;
  lng: number;
  area: string | null;
  cust: number;
  cause: string | null;
  problem: string | null;
  crew: string | null;       // normalized: NEW | ASN | DSP | ARR | UNA | UNF
  etr: Date | null;
  start: Date | null;        // utility's own start time, if published
};

export type Snapshot = { utility: Utility; directory: string; at: Date; points: Point[] };

export type HistoryItem = { t: string; dir: string; cust: number; crew: string | null; etr: string | null };

export type Episode = {
  id?: number;
  utility: Utility;
  key: string;
  incident_id: string | null;
  lat: number;
  lng: number;
  area: string | null;
  first_seen: Date;
  last_seen: Date;
  missing_since: Date | null;
  ended_at: Date | null;
  utility_start: Date | null;
  cust_now: number;
  cust_peak: number;
  cause: string | null;
  problem: string | null;
  crew: string | null;
  etr_first: Date | null;
  etr_now: Date | null;
  etr_changes: number;
  t_assigned: Date | null;
  t_dispatched: Date | null;
  t_arrived: Date | null;
  seen_count: number;
  first_dir: string;
  last_dir: string;
  history: HistoryItem[];
  censored: boolean;
  region: string;
  borough: string | null;
  cb: string | null;
  council: string | null;
  assembly: string | null;
  senate: string | null;
  congress: string | null;
  wclegis: string | null;
  town: string | null;
  cell: string;
  tract: string | null;
  dirty?: boolean;
};

export const COLUMNS = ['utility', 'key', 'incident_id', 'lat', 'lng', 'area', 'first_seen', 'last_seen', 'missing_since', 'ended_at', 'utility_start',
  'cust_now', 'cust_peak', 'cause', 'problem', 'crew', 'etr_first', 'etr_now', 'etr_changes', 't_assigned', 't_dispatched', 't_arrived',
  'seen_count', 'first_dir', 'last_dir', 'history', 'censored', 'region', 'borough', 'cb', 'council', 'assembly', 'senate', 'congress',
  'wclegis', 'town', 'cell', 'tract'] as const;

const STAGE: Record<string, number> = { ASN: 1, DSP: 2, ARR: 3 };

export function pointKey(utility: Utility, lat: number, lng: number): string {
  return `${utility === 'coned' ? 'c' : 'p'}:${lat.toFixed(5)},${lng.toFixed(5)}`;
}

export type ApplyResult = { opened: Episode[]; changed: Episode[]; closed: Episode[] };

export class EpisodeTracker {
  open = new Map<string, Episode>();
  private gap = config.episodeGapMs;

  constructor(public utility: Utility, existing: Episode[] = [], private firstEver = false) {
    for (const e of existing) this.open.set(e.key, e);
  }

  apply(s: Snapshot): ApplyResult {
    const res: ApplyResult = { opened: [], changed: [], closed: [] };
    const t = s.at;
    const seen = new Set<string>();

    for (const p of s.points) {
      if (seen.has(p.key)) continue; // a place appears once per update
      seen.add(p.key);
      let e = this.open.get(p.key);
      if (e && e.missing_since && t.getTime() - e.missing_since.getTime() > this.gap) {
        this.close(e, res);
        e = undefined;
      }
      if (!e) {
        e = this.create(s, p);
        this.open.set(p.key, e);
        res.opened.push(e);
        continue;
      }
      this.update(e, s, p);
      res.changed.push(e);
    }

    for (const e of this.open.values()) {
      if (seen.has(e.key)) continue;
      if (!e.missing_since) {
        e.missing_since = t;
        e.dirty = true;
        res.changed.push(e);
      } else if (t.getTime() - e.missing_since.getTime() > this.gap) {
        this.close(e, res);
      }
    }
    this.firstEver = false;
    return res;
  }

  private close(e: Episode, res: ApplyResult) {
    e.ended_at = e.missing_since ?? e.last_seen;
    e.dirty = true;
    this.open.delete(e.key);
    res.closed.push(e);
  }

  private create(s: Snapshot, p: Point): Episode {
    const tags = tag([p.lat, p.lng]);
    const stage = STAGE[p.crew ?? ''] ?? 0;
    const e: Episode = {
      utility: s.utility, key: p.key, incident_id: p.incidentId, lat: p.lat, lng: p.lng, area: p.area,
      first_seen: s.at, last_seen: s.at, missing_since: null, ended_at: null, utility_start: p.start,
      cust_now: p.cust, cust_peak: p.cust, cause: p.cause, problem: p.problem, crew: p.crew,
      etr_first: p.etr, etr_now: p.etr, etr_changes: 0,
      t_assigned: stage >= 1 ? s.at : null, t_dispatched: stage >= 2 ? s.at : null, t_arrived: stage >= 3 ? s.at : null,
      seen_count: 1, first_dir: s.directory, last_dir: s.directory,
      history: [{ t: s.at.toISOString(), dir: s.directory, cust: p.cust, crew: p.crew, etr: p.etr?.toISOString() ?? null }],
      censored: this.firstEver,
      region: regionOf(tags), borough: tags.borough, cb: tags.cb, council: tags.council, assembly: tags.assembly, senate: tags.senate,
      congress: tags.congress, wclegis: tags.wclegis, town: tags.town, cell: cellOf(p.lat, p.lng), tract: tractAt([p.lat, p.lng])?.id ?? null, dirty: true,
    };
    return e;
  }

  private update(e: Episode, s: Snapshot, p: Point) {
    const etrIso = p.etr?.toISOString() ?? null;
    const prevEtr = e.etr_now?.toISOString() ?? null;
    const changed = p.cust !== e.cust_now || p.crew !== e.crew || etrIso !== prevEtr;
    if (etrIso !== prevEtr) {
      if (p.etr && !e.etr_first) e.etr_first = p.etr;
      else if (p.etr || e.etr_now) e.etr_changes += 1;
    }
    const stage = STAGE[p.crew ?? ''] ?? 0;
    if (stage >= 1 && !e.t_assigned) e.t_assigned = s.at;
    if (stage >= 2 && !e.t_dispatched) e.t_dispatched = s.at;
    if (stage >= 3 && !e.t_arrived) e.t_arrived = s.at;
    e.last_seen = s.at;
    e.missing_since = null;
    e.cust_now = p.cust;
    e.cust_peak = Math.max(e.cust_peak, p.cust);
    e.crew = p.crew;
    e.etr_now = p.etr;
    if (p.cause && p.cause !== 'Not Supplied') e.cause = p.cause;
    if (p.problem) e.problem = p.problem;
    if (p.area) e.area = p.area;
    if (p.start && !e.utility_start) e.utility_start = p.start;
    e.seen_count += 1;
    e.last_dir = s.directory;
    if (changed) e.history.push({ t: s.at.toISOString(), dir: s.directory, cust: p.cust, crew: p.crew, etr: etrIso });
    e.dirty = true;
  }
}

export function rowValues(e: Episode): unknown[] {
  return COLUMNS.map((c) => (c === 'history' ? JSON.stringify(e.history) : (e as any)[c]));
}

export function fromRow(r: any): Episode {
  return { ...r, history: r.history ?? [] } as Episode;
}
