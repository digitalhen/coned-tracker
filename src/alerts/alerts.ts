// Alerts: after each map update, check every watched place and tell people what changed.
import type { EventEmitter } from 'node:events';
import webpush from 'web-push';
import { config } from '../config.ts';
import { q } from '../db.ts';
import { decodePolyline, distanceM, distanceToRingsM, type LatLng } from '../lib/geo.ts';
import { fmtDur, fmtTime, fmtWhen, nyParts } from '../lib/time.ts';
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

// ---------- channels ----------

let pushReady = false;
function initPush() {
  if (pushReady || !config.vapidPublic || !config.vapidPrivate) return pushReady;
  webpush.setVapidDetails(config.vapidSubject, config.vapidPublic, config.vapidPrivate);
  pushReady = true;
  return true;
}

export const channels = {
  push: () => !!(config.vapidPublic && config.vapidPrivate),
  sms: () => !!(config.twilioSid && config.twilioToken && config.twilioFrom),
  email: () => !!(config.resendKey && config.emailFrom),
};

export async function sendSms(to: string, body: string): Promise<void> {
  const auth = Buffer.from(`${config.twilioSid}:${config.twilioToken}`).toString('base64');
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${config.twilioSid}/Messages.json`, {
    method: 'POST', headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ To: to, From: config.twilioFrom, Body: body }),
  });
  if (!r.ok) throw new Error(`Twilio ${r.status}`);
}

export async function sendEmail(to: string, subject: string, text: string): Promise<void> {
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: `Bearer ${config.resendKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: config.emailFrom, to, subject, text }),
  });
  if (!r.ok) throw new Error(`Resend ${r.status}`);
}

async function deliver(w: any, placeId: number | null, ev: Event) {
  const url = config.siteUrl + ev.url;
  const text = `${config.siteName}: ${ev.text}`;
  const tries: [string, () => Promise<void>][] = [];
  if (w.push && initPush()) tries.push(['push', async () => {
    try { await webpush.sendNotification(w.push, JSON.stringify({ title: config.siteName, body: ev.text, url })); }
    catch (e: any) { if (e.statusCode === 404 || e.statusCode === 410) await q('UPDATE pb_watchers SET push=NULL WHERE id=$1', [w.id]); throw e; }
  }]);
  if (w.phone && w.phone_ok && channels.sms()) tries.push(['sms', () => sendSms(w.phone, `${text} ${url}`)]);
  if (w.email && w.email_ok && channels.email()) tries.push(['email', () => sendEmail(w.email, ev.text.split(':')[0] + ' · ' + config.siteName, `${ev.text}\n\n${url}\n\nTo stop these, open ${config.siteUrl}/watch`)]);
  for (const [channel, fn] of tries) {
    let ok = true, error: string | null = null;
    try { await fn(); } catch (e) { ok = false; error = (e as Error).message; }
    await q('INSERT INTO pb_notifications (place_id, watcher_id, kind, channel, body, ok, error) VALUES ($1,$2,$3,$4,$5,$6,$7)', [placeId, w.id, ev.kind, channel, text, ok, error]);
  }
}

function quietNow(): boolean {
  const h = nyParts(new Date()).h;
  return h >= 23 || h < 7;
}

export async function evaluateAll(): Promise<number> {
  const L = await live();
  const rows = await q(`SELECT p.*, w.id wid, w.push, w.phone, w.phone_ok, w.email, w.email_ok, w.prefs, w.quiet FROM pb_places p JOIN pb_watchers w ON w.id = p.watcher_id`);
  let sent = 0;
  for (const r of rows) {
    const cur = statusAt([r.lat, r.lng], L);
    const prev = r.state as Partial<PlaceState>;
    const first = !('ep' in prev);
    await q('UPDATE pb_places SET state=$2 WHERE id=$1', [r.id, JSON.stringify(cur)]);
    if (first) continue; // a new place sets its baseline silently
    const prefs: Prefs = { ...DEFAULT_PREFS, ...(r.prefs ?? {}) };
    const placeUrl = `/check?lat=${r.lat.toFixed(5)}&lng=${r.lng.toFixed(5)}&label=${encodeURIComponent(r.address)}`;
    const events = (await diff(r.name, prev, cur, placeUrl)).filter((e) => prefs[e.kind]);
    for (const e of events) {
      if (r.quiet && quietNow() && e.kind !== 'restored' && e.kind !== 'here') continue;
      await deliver({ id: r.wid, push: r.push, phone: r.phone, phone_ok: r.phone_ok, email: r.email, email_ok: r.email_ok }, r.id, e);
      sent++;
    }
  }
  return sent;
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
      if (n) console.log(`[alerts] sent ${n}`);
    } catch (e) { console.error('[alerts]', (e as Error).message); } finally { busy = false; }
  });
}
