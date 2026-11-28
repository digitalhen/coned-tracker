// Alerts: after each map update, check every watched place and tell people what changed.
import type { EventEmitter } from 'node:events';
import { config } from '../config.ts';
import { q } from '../db.ts';
import { decodePolyline, distanceM, distanceToRingsM, type LatLng } from '../lib/geo.ts';
import { fmtDur, fmtTime, fmtWhen } from '../lib/time.ts';
import { esc } from '../web/html.ts';
import { footerHtml, layoutEmail, sendMail, type Mail } from './mail.ts';
import { durations, live, remainingQuantile, UTILITY_NAME, type Live } from '../stats/stats.ts';

export type Prefs = { here: boolean; nearby: boolean; crew: boolean; etr: boolean; restored: boolean; storm: boolean };
export const DEFAULT_PREFS: Prefs = { here: true, nearby: false, crew: true, etr: true, restored: true, storm: false };

type PlaceState = { ep: number | null; crew: string | null; etr: string | null; cust: number; since: string | null; near: number[]; storm: boolean; util: string | null };

const CREW_TEXT: Record<string, string> = { ASN: 'A crew has been assigned', DSP: 'A crew is on the way', ARR: 'A crew is now on site' };
const STAGE: Record<string, number> = { ASN: 1, DSP: 2, ARR: 3 };

export function statusAt(pt: LatLng, L: Live): PlaceState {
  let best: Live['outages'][number] | null = null;
  const near: number[] = [];
  for (const o of L.outages) {
    const dp = distanceM(pt, [o.lat, o.lng]);
    const inArea = o.area ? distanceToRingsM(pt, [decodePolyline(o.area)]) === 0 : false;
    if (inArea || dp <= 120) { if (!best || o.cust > best.cust) best = o; }
    else if (dp <= 805 && o.cust >= 10) near.push(o.id);
  }
  return {
    ep: best?.id ?? null, crew: best?.crew ?? null, etr: best?.etr?.toISOString() ?? null, cust: best?.cust ?? 0,
    since: best?.first_seen.toISOString() ?? null, near: near.sort((a, b) => a - b), storm: L.storm, util: best?.utility ?? null,
  };
}

export type Event = { kind: keyof Prefs; text: string; url: string };

export async function diff(name: string, prev: Partial<PlaceState>, cur: PlaceState, placeUrl: string): Promise<Event[]> {
  const ev: Event[] = [];
  const util = cur.util ? UTILITY_NAME[cur.util] : 'The utility';
  if (cur.ep && prev.ep !== cur.ep) {
    ev.push({ kind: 'here', url: `/outage/${cur.ep}`, text: `${name}: ${util} is showing an outage (${cur.cust} customer${cur.cust === 1 ? '' : 's'} out). ${cur.etr ? `Estimate ${fmtWhen(new Date(cur.etr))}.` : 'No estimate yet.'}` });
  } else if (cur.ep && prev.ep === cur.ep) {
    if (cur.crew && cur.crew !== prev.crew && (STAGE[cur.crew] ?? 0) > (STAGE[prev.crew ?? ''] ?? 0) && CREW_TEXT[cur.crew]) {
      let extra = '';
      if (cur.crew === 'ARR') {
        const d = await durations('all');
        const med = remainingQuantile(d.afterArrival, 0, 0.5) * 3600_000;
        extra = ` Outages at this stage are usually fixed in about ${fmtDur(med)}.`;
      }
      ev.push({ kind: 'crew', url: `/outage/${cur.ep}`, text: `${name}: ${CREW_TEXT[cur.crew]}.${cur.etr ? ` Estimate ${fmtTime(new Date(cur.etr))}.` : ''}${extra}` });
    }
    const a = prev.etr ? Date.parse(prev.etr) : null, b = cur.etr ? Date.parse(cur.etr) : null;
    if (b && (a == null || Math.abs(b - a) >= 30 * 60_000)) {
      ev.push({ kind: 'etr', url: `/outage/${cur.ep}`, text: `${name}: the estimate ${a ? `moved from ${fmtTime(new Date(a))} to` : 'is now'} ${fmtWhen(new Date(b))}.` });
    }
  }
  if (prev.ep && !cur.ep) {
    const dur = prev.since ? Date.now() - Date.parse(prev.since) : null;
    ev.push({ kind: 'restored', url: placeUrl, text: `${name}: the outage is off the map, so power should be back${dur ? ` after about ${fmtDur(dur)}` : ''}. Still dark? Report it to your utility.` });
  }
  const newNear = cur.near.filter((id) => !(prev.near ?? []).includes(id));
  if (!cur.ep && newNear.length) {
    ev.push({ kind: 'nearby', url: placeUrl, text: `${name}: ${newNear.length === 1 ? 'a new outage has' : `${newNear.length} new outages have`} started within half a mile.` });
  }
  if (cur.storm && !prev.storm) ev.push({ kind: 'storm', url: '/live', text: 'Storm mode: a utility has switched its outage map to storm mode. Expect slower updates and fewer estimates.' });
  return ev;
}

// ---------- delivery: one email per person per map update ----------

const DAILY_CAP = 40;

function subjectFor(events: (Event & { place: string })[]): string {
  const e = events[0];
  const head = e.kind === 'restored' ? 'Power is back' : e.kind === 'here' ? 'Outage at' : e.kind === 'crew' ? 'Crew update' : e.kind === 'etr' ? 'New estimate' : e.kind === 'nearby' ? 'Outage nearby' : 'Storm mode';
  const where = e.kind === 'storm' ? '' : e.kind === 'here' ? ` ${e.place}` : `: ${e.place}`;
  return `${head}${where}${events.length > 1 ? ` (+${events.length - 1} more)` : ''}`;
}

/** The alert email for one person's changes in one map update. */
export function alertEmail(w: { token: string; email: string }, events: (Event & { place: string })[]): Mail {
  const manage = `${config.siteUrl}/watch?k=${w.token}`;
  const unsub = `${config.siteUrl}/watch/unsubscribe?k=${w.token}`;
  const subject = subjectFor(events);
  const html = layoutEmail({
    preheader: events[0].text, title: subject,
    blocks: events.map((e) => ({ html: `${esc(e.text)} <a href="${esc(config.siteUrl + e.url)}" style="color:#1446A8">Details</a>` })),
    button: { label: 'Open the live status', url: config.siteUrl + events[0].url },
    footer: footerHtml(manage, unsub),
  });
  const text = `${events.map((e) => `${e.text}\n${config.siteUrl}${e.url}`).join('\n\n')}\n\nManage your alerts: ${manage}\nUnsubscribe: ${unsub}`;
  return { to: w.email, subject: `${subject} · ${config.siteName}`, text, html, unsubscribe: unsub };
}

export async function deliverEmail(w: { id: number; token: string; email: string }, events: (Event & { place: string; placeId: number | null })[]) {
  const sentToday = (await q(`SELECT count(*)::int n FROM pb_notifications WHERE watcher_id=$1 AND sent_at > now() - interval '1 day' AND ok`, [w.id]))[0].n;
  if (sentToday >= DAILY_CAP) return;
  let ok = true, error: string | null = null;
  try { await sendMail(alertEmail(w, events)); }
  catch (e) { ok = false; error = (e as Error).message; }
  for (const e of events) await q('INSERT INTO pb_notifications (place_id, watcher_id, kind, channel, body, ok, error) VALUES ($1,$2,$3,$4,$5,$6,$7)', [e.placeId, w.id, e.kind, 'email', e.text, ok, error]);
}

export async function evaluateAll(): Promise<number> {
  const L = await live();
  const rows = await q(`SELECT p.*, w.id wid, w.token, w.email, w.email_ok, w.prefs FROM pb_places p JOIN pb_watchers w ON w.id = p.watcher_id`);
  const outbox = new Map<number, { w: any; events: (Event & { place: string; placeId: number | null })[] }>();
  let storms = new Set<number>();
  for (const r of rows) {
    const cur = statusAt([r.lat, r.lng], L);
    const prev = r.state as Partial<PlaceState>;
    const first = !('ep' in prev);
    await q('UPDATE pb_places SET state=$2 WHERE id=$1', [r.id, JSON.stringify(cur)]);
    if (first || !r.email || !r.email_ok) continue; // a new place sets its baseline silently
    const prefs: Prefs = { ...DEFAULT_PREFS, ...(r.prefs ?? {}) };
    const placeUrl = `/check?lat=${r.lat.toFixed(5)}&lng=${r.lng.toFixed(5)}&label=${encodeURIComponent(r.address)}`;
    for (const e of (await diff(r.name, prev, cur, placeUrl)).filter((e) => prefs[e.kind])) {
      if (e.kind === 'storm') { if (storms.has(r.wid)) continue; storms.add(r.wid); }
      const box = outbox.get(r.wid) ?? outbox.set(r.wid, { w: { id: r.wid, token: r.token, email: r.email }, events: [] }).get(r.wid)!;
      box.events.push({ ...e, place: r.name, placeId: e.kind === 'storm' ? null : r.id });
    }
  }
  for (const { w, events } of outbox.values()) await deliverEmail(w, events);
  return outbox.size;
}

let busy = false;
export function startAlerts(bus: EventEmitter) {
  bus.on('update', async () => {
    if (busy) return;
    busy = true;
    try {
      // Let the live cache refresh first.
      await new Promise((r) => setTimeout(r, 1500));
      const n = await evaluateAll();
      if (n) console.log(`[alerts] emailed ${n}`);
    } catch (e) { console.error('[alerts]', (e as Error).message); } finally { busy = false; }
  });
}
