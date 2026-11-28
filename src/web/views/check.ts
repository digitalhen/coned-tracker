import type { Request } from 'express';
import { config } from '../../config.ts';
import { atAddress, durations, episode, headline, live, pBy, remainingQuantile, UTILITY_NAME, type LiveOutage } from '../../stats/stats.ts';
import { findDistrict, tag } from '../../lib/districts.ts';
import { geocode } from '../../lib/geocode.ts';
import { fmtDate, fmtDur, fmtTime, fmtWhen } from '../../lib/time.ts';
import { fmtN, html, pct, plural, raw, type Html } from '../html.ts';
import { layout } from '../layout.ts';
import { searchForm, shareBar } from './parts.ts';

export const REPORT = {
  coned: { name: 'Con Edison', url: 'https://www.coned.com/en/services-and-outages/report-track-service-issue/report-outage-status', tel: '18007526633', telLabel: '1-800-75-CONED' },
  pseg: { name: 'PSEG Long Island', url: 'https://www.psegliny.com/outages', tel: '18004900075', telLabel: '1-800-490-0075' },
};

export function utilityAt(t: ReturnType<typeof tag>, lat: number): 'coned' | 'pseg' | null {
  if (t.county === 'nassau' || t.county === 'suffolk') return 'pseg';
  if (t.cb === '414' || (t.borough === 'Queens' && lat < 40.615)) return 'pseg'; // Rockaways and Broad Channel
  if (t.cb || t.county === 'westchester' || t.wclegis) return 'coned';
  return null;
}

const STEPS = [
  { key: 'first_seen', label: 'Reported', sub: 'On the utility’s map' },
  { key: 't_assigned', label: 'Crew assigned', sub: 'A crew has the job' },
  { key: 't_dispatched', label: 'On the way', sub: 'Crew dispatched' },
  { key: 't_arrived', label: 'On site', sub: 'Crew working on it' },
  { key: 'restored', label: 'Power back', sub: '' },
];

export function ladder(e: any): Html {
  const at = (k: string) => (k === 'restored' ? e.ended_at ? e.fin : null : e[k]);
  let lastDone = -1;
  STEPS.forEach((s, i) => { if (at(s.key)) lastDone = i; });
  return html`<div class="ladder">${STEPS.map((s, i) => {
    const t = at(s.key);
    const state = i < lastDone ? 'done' : i === lastDone ? (s.key === 'restored' ? 'done' : 'now') : 'todo';
    const skipped = !t && i < lastDone;
    return html`<div class="step ${skipped ? 'done' : state}">
      <span class="rail"><span class="dot">${state === 'todo' ? '' : skipped ? '·' : '✓'}</span><span class="line"></span></span>
      <span class="stack"><span class="lab">${s.label}</span><span class="small muted">${skipped ? 'Skipped on the map' : state === 'now' ? 'Latest status' : s.sub}</span></span>
      <span class="small muted">${t ? fmtTime(t) : ''}</span>
    </div>`;
  })}</div>`;
}

export async function oddsBlock(e: any): Promise<Html> {
  const d = await durations('all');
  const now = Date.now();
  const onsite = !!e.t_arrived;
  const base = onsite ? d.afterArrival : d.all;
  const since = (onsite ? e.t_arrived : e.first_seen).getTime();
  const elapsedH = Math.max(0, (now - since) / 3600_000);
  const candidates: { label: string; at: number; bold?: boolean }[] = [];
  if (e.etr_now && e.etr_now.getTime() > now) candidates.push({ label: `By ${fmtTime(e.etr_now)}`, at: e.etr_now.getTime(), bold: true });
  for (const h of [1, 3, 6]) candidates.push({ label: `In ${h} hour${h > 1 ? 's' : ''}`, at: now + h * 3600_000 });
  candidates.sort((a, b) => a.at - b.at);
  const rows = candidates.map((c) => ({ ...c, p: pBy(base, elapsedH, (c.at - now) / 3600_000) }));
  const med = remainingQuantile(base, elapsedH, 0.5) * 3600_000;
  const p80 = remainingQuantile(base, elapsedH, 0.8) * 3600_000;
  const H = await headline();
  const etrPast = e.etr_now && e.etr_now.getTime() <= now;
  return html`<section class="card">
    <div class="lbl">When will it be back?</div>
    <div class="head" style="align-items:flex-end">
      <div class="stack"><span class="small muted">${UTILITY_NAME[e.utility]}'s estimate</span>
        <span class="num" style="font-size:30px">${e.etr_now ? fmtWhen(e.etr_now) : 'None yet'}</span></div>
      ${e.etr_changes ? html`<span class="chip warn">Changed ${plural(e.etr_changes, 'time')}</span>` : etrPast ? html`<span class="chip warn">Estimate has passed</span>` : e.etr_now ? html`<span class="chip good">Met ${pct(H.etr_met)} of the time</span>` : ''}
    </div>
    <p class="soft" style="font-size:14px">${onsite ? 'With a crew on site' : 'At this stage'}, half of similar outages still out after ${fmtDur(elapsedH * 3600_000)} were fixed within <strong>${fmtDur(med)}</strong> more, and 80% within ${fmtDur(p80)}.</p>
    <div style="display:flex;flex-direction:column;gap:8px">${rows.map((r) => html`<div class="odds">
      <span style="font-size:14px;font-weight:${r.bold ? 600 : 400}">${r.label}</span>
      <span class="meter blue thick"><i style="width:${Math.round(r.p * 100)}%"></i></span>
      <span class="num" style="font-size:17px;text-align:right">${pct(r.p)}</span></div>`)}</div>
    <p class="small muted">Chance power is back by each time, from ${fmtN(onsite ? d.afterArrival.length : d.all.length)} past outages${onsite ? ' after a crew arrived' : ''}, given this one has lasted ${fmtDur(elapsedH * 3600_000)} so far. <a href="/about#method">Method</a></p>
  </section>`;
}

function timers(start: Date): Html {
  const fridge = start.getTime() + 4 * 3600_000, freezer = start.getTime() + 48 * 3600_000;
  return html`<section class="card">
    <h2>While you wait</h2>
    <div class="grid" style="grid-template-columns:1fr 1fr;gap:10px">
      <div class="timer"><span class="lbl">Fridge</span><span class="num" data-left="${new Date(fridge).toISOString()}" data-total="${4 * 3600_000}">–</span>
        <span class="small soft">left of the 4-hour safe window, door closed</span><span class="meter" style="margin-top:4px;background:var(--track)"><i data-left-bar style="width:0"></i></span></div>
      <div class="timer"><span class="lbl">Full freezer</span><span class="num" data-left="${new Date(freezer).toISOString()}" data-total="${48 * 3600_000}">–</span>
        <span class="small soft">left of 48 hours (24 if half full)</span><span class="meter" style="margin-top:4px;background:var(--track)"><i data-left-bar style="width:0"></i></span></div>
    </div>
    <p class="small muted">Counted from when the outage first appeared on the map. Food safety windows from <a href="https://www.foodsafety.gov/food-safety-charts/food-safety-during-power-outage">USDA guidance</a>.</p>
    <div class="small soft" style="border-top:1px solid var(--border-soft);padding-top:12px;font-size:14px">Does someone rely on powered medical equipment? In an emergency call 911. Tell your utility too: Con Edison 1-800-75-CONED, PSEG Long Island 1-800-490-0075.</div>
  </section>`;
}

function placeLine(t: ReturnType<typeof tag>, util: string | null): Html {
  const cb = t.cb ? findDistrict('cb', t.cb) : null;
  const town = t.town ? findDistrict('town', t.town) : null;
  const parts: (Html | string)[] = [];
  if (cb) parts.push(html`<a href="/area/cb/${cb.id}" style="color:var(--hdr-muted)">${cb.name}</a>`);
  else if (town) parts.push(html`<a href="/area/town/${town.id}" style="color:var(--hdr-muted)">${town.label}</a>`);
  if (util) parts.push(UTILITY_NAME[util]);
  if (t.council) parts.push(html`<a href="/area/council/${t.council}" style="color:var(--hdr-muted)">Council District ${t.council}</a>`);
  return html`${parts.map((p, i) => html`${i ? ' · ' : ''}${p}`)}`;
}

export async function checkPage(req: Request): Promise<string> {
  let lat = Number(req.query.lat), lng = Number(req.query.lng);
  let label = String(req.query.label ?? '').slice(0, 140);
  const qtext = String(req.query.q ?? '').slice(0, 140);
  if (!(Number.isFinite(lat) && Number.isFinite(lng)) && qtext) {
    const hit = (await geocode(qtext, 'search'))[0];
    if (hit) { lat = hit.lat; lng = hit.lng; label = `${hit.label}${hit.sub ? ', ' + hit.sub : ''}`; }
  }
  const L = await live();
  const base = { path: '/check', updatedAt: L.at, noindex: true };
  if (!(Number.isFinite(lat) && Number.isFinite(lng))) {
    return layout({ ...base, title: 'Address not found · powerback',
      hero: html`<a class="back" href="/">← Back</a><h1 style="font-size:28px">We couldn't find that address</h1><p>Try a street address with the borough or town, or a ZIP code.</p>${searchForm(qtext)}`, body: html`<main></main>` });
  }
  const t = tag([lat, lng]);
  const util = utilityAt(t, lat);
  const [street, ...rest] = (label || 'Your location').split(', ');
  const hero = html`<div class="head"><a class="back" href="/">← Back</a><span class="kicker">Updated ${fmtTime(L.at)} · checks every minute</span></div>
    <div class="stack" style="margin-top:6px"><span style="font-size:22px;font-weight:600">${street}</span>
    <span class="small" style="color:var(--hdr-muted)">${rest.length ? rest.join(', ') + ' · ' : ''}${placeLine(t, util)}</span></div>`;

  if (!util) {
    return layout({ ...base, title: 'Outside the area · powerback', hero, body: html`<main><section class="card narrow"><h1 style="font-size:24px">This address is outside the areas we track.</h1>
      <p class="soft">powerback covers Con Edison (New York City and Westchester) and PSEG Long Island (the Rockaways, Nassau and Suffolk).</p>${''}</section></main>` });
  }

  const A = await atAddress([lat, lng]);
  const R = REPORT[util];
  const watchHref = `/watch?add=${encodeURIComponent(label || 'Your location')}&lat=${lat.toFixed(5)}&lng=${lng.toFixed(5)}`;
  const cbLink = t.cb ? html`<a href="/area/cb/${t.cb}" style="font-size:14px;font-weight:600">How ${findDistrict('cb', t.cb)?.label ?? 'this area'} compares →</a>`
    : t.town ? html`<a href="/area/town/${t.town}" style="font-size:14px;font-weight:600">How ${findDistrict('town', t.town)?.name} compares →</a>` : '';
  const history = html`<section class="card"><span class="lbl">This block since ${A.past.since ? fmtDate(A.past.since) : 'tracking began'}</span>
    <span style="font-size:15px">${A.past.n ? html`<strong>${plural(A.past.n, 'outage')}</strong> within about 100 m of this address${A.past.med ? html`. Typical length here: ${fmtDur(A.past.med)}` : ''}.` : 'No outages within about 100 m of this address.'}</span>
    ${cbLink}</section>`;

  let body: Html;
  if (A.here.length) {
    const main = A.here.sort((a, b) => b.cust - a.cust)[0];
    const e = await episode(main.id);
    const totalHere = A.here.reduce((s, o) => s + o.cust, 0);
    body = html`<main data-autorefresh><div class="grid split">
      <div class="grid">
        <section class="card">
          <span class="chip bad tag" style="align-self:flex-start">Outage on your block</span>
          <h1 style="font-size:26px;line-height:1.2">Yes, ${R.name} knows. ${plural(totalHere, 'customer')} ${totalHere === 1 ? 'is' : 'are'} out here.</h1>
          <div style="display:flex;gap:22px;flex-wrap:wrap">
            <div class="stack"><span class="lbl">Out since</span><span class="num" style="font-size:24px">${e.censored ? 'Before tracking' : fmtTime(e.first_seen)}</span></div>
            <div class="stack"><span class="lbl">So far</span><span class="num" style="font-size:24px" data-since="${e.first_seen.toISOString()}">${fmtDur(Date.now() - e.first_seen.getTime())}</span></div>
            <div class="stack"><span class="lbl">Cause</span><span style="font-size:15px;font-weight:600;margin-top:4px">${e.cause && e.cause !== 'Not Supplied' ? e.cause : 'Not given'}</span></div>
          </div>
          ${e.problem && util === 'coned' ? html`<p class="small muted">Reported problem: ${e.problem}</p>` : ''}
        </section>
        <section class="card"><h2>What the crew is doing</h2>${ladder(e)}</section>
        ${await oddsBlock(e)}
      </div>
      <div class="grid">
        <div class="grid" style="grid-template-columns:1fr 1fr;gap:10px">
          <a class="btn dark" href="${watchHref}">Email me when it's back</a>
          <button class="btn line" type="button" data-share="${config.siteUrl}/outage/${e.id}" data-share-text="Power outage update">Share status</button>
        </div>
        ${timers(e.first_seen)}
        <section class="card">
          <h2>Outage record</h2>
          <p class="small soft" style="font-size:13px">A timestamped log of this outage as ${R.name} published it: first seen, each crew status and estimate, restoration. Keep it for a food or medicine claim.</p>
          <div class="mono">${e.history.slice(0, 4).map((h: any) => html`${fmtTime(new Date(h.t))} · ${h.cust} out${h.crew ? ` · ${h.crew}` : ''}${h.etr ? ` · est. ${fmtTime(new Date(h.etr))}` : ''}<br>`)}${e.history.length > 4 ? `… ${e.history.length - 4} more` : ''}</div>
          <a class="btn line small" href="/outage/${e.id}" style="color:var(--blue-deep)">Open the full record</a>
        </section>
        ${history}
      </div>
    </div></main>`;
  } else if (A.recent) {
    const e = A.recent;
    const dur = e.fin.getTime() - e.first_seen.getTime();
    const vsEtr = e.etr_first ? e.etr_first.getTime() - e.fin.getTime() : null;
    body = html`<main data-autorefresh><div class="narrow grid">
      <section class="card">
        <span class="chip good tag" style="align-self:flex-start">Power restored · ${fmtTime(e.fin)}</span>
        <h1 style="font-size:26px;line-height:1.2">Your block's power came back after ${fmtDur(dur)}.</h1>
        ${vsEtr != null ? html`<p class="soft">${Math.abs(vsEtr) < 10 * 60_000 ? 'Right around' : vsEtr > 0 ? `${fmtDur(vsEtr)} earlier than` : `${fmtDur(-vsEtr)} later than`} ${R.name}'s first estimate of ${fmtTime(e.etr_first)}.</p>` : ''}
        <div class="small soft" style="border-top:1px solid var(--border-soft);padding-top:10px;font-size:14px">Still dark? Your service may have a separate problem. <a href="${R.url}">Report it to ${R.name}</a>.</div>
        <a class="btn line small" href="/outage/${e.id}" style="color:var(--blue-deep)">Outage record</a>
      </section>
      ${history}
    </div></main>`;
  } else {
    const near = A.nearby;
    body = html`<main data-autorefresh><div class="narrow grid">
      <section class="card">
        <span class="chip warn tag" style="align-self:flex-start">Not on ${R.name}'s map</span>
        <h1 style="font-size:26px;line-height:1.2">${R.name} isn't showing an outage at this address.</h1>
        <p class="soft">If your lights are out, report it. Reports are how the utility finds and sizes outages, and the map can lag by 15–30 minutes.</p>
        <a class="btn dark" href="${R.url}">Report it to ${R.name} →</a>
        <a class="btn line" href="tel:${R.tel}">Call ${R.telLabel}</a>
      </section>
      <section class="card">
        <h2>Is it just your building?</h2>
        <p class="soft" style="font-size:14px">Neighbors' lights on? Check your breaker panel, or ask your super.
          ${near.length ? `${plural(near.length, 'outage')} ${near.length === 1 ? 'is' : 'are'} within half a mile; the nearest has ${plural(near[0].cust, 'customer')} out, ${(near[0].distance / 1609).toFixed(1)} mi away.` : 'There are no outages within half a mile.'}</p>
        <a href="/live?lat=${lat.toFixed(5)}&lng=${lng.toFixed(5)}" style="font-size:14px;font-weight:600">See the map around here →</a>
      </section>
      <a class="btn line" href="${watchHref}">Email me if an outage shows up here</a>
      ${history}
    </div></main>`;
  }
  return layout({ ...base, title: `${street} · powerback`, hero, body });
}

export async function outagePage(id: number): Promise<string | null> {
  const e = await episode(id);
  if (!e) return null;
  const R = REPORT[e.utility as 'coned' | 'pseg'];
  const L = await live();
  const open = !e.ended_at;
  const cb = e.cb ? findDistrict('cb', e.cb) : null;
  const town = e.town ? findDistrict('town', e.town) : null;
  const where = cb?.name ?? town?.label ?? e.region;
  const dur = (open ? Date.now() : e.fin.getTime()) - e.first_seen.getTime();
  const hero = html`<div class="head"><a class="back" href="/">← Back</a><span class="kicker">Outage record · #${e.id}</span></div>
    <h1 style="font-size:28px;margin-top:6px">${open ? 'Outage in progress' : `Outage, ${fmtDate(e.first_seen, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}`}</h1>
    <p>${where} · ${R.name} · near ${e.lat.toFixed(4)}, ${e.lng.toFixed(4)}</p>`;
  const body = html`<main ${open ? raw('data-autorefresh') : ''}><div class="grid split">
    <div class="grid">
      <section class="card">
        <div class="stats two">
          <div class="stat"><span class="lbl">First on the map</span><span class="num">${e.censored ? 'Before tracking' : fmtWhen(e.first_seen)}</span></div>
          <div class="stat"><span class="lbl">${open ? 'Status' : 'Off the map by'}</span><span class="num">${open ? 'Still out' : fmtWhen(e.ended_at)}</span></div>
          <div class="stat"><span class="lbl">Length</span><span class="num">${open ? html`<span data-since="${e.first_seen.toISOString()}">${fmtDur(dur)}</span>` : `about ${fmtDur(dur)}`}</span></div>
          <div class="stat"><span class="lbl">Customers, at peak</span><span class="num">${fmtN(e.cust_peak)}</span></div>
          <div class="stat"><span class="lbl">First estimate</span><span class="num">${e.etr_first ? fmtWhen(e.etr_first) : 'None'}</span></div>
          <div class="stat"><span class="lbl">Cause</span><span style="font-weight:600">${e.cause && e.cause !== 'Not Supplied' ? e.cause : 'Not given'}</span></div>
        </div>
      </section>
      <section class="card"><h2>Crew progress</h2>${ladder(e)}</section>
    </div>
    <div class="grid">
      <section class="card">
        <h2>Every change, as published</h2>
        <div class="scroll-x"><table class="tbl"><thead><tr><th>Map update</th><th class="r">Out</th><th>Crew</th><th>Estimate</th></tr></thead><tbody>
          ${e.history.map((h: any) => html`<tr><td>${fmtWhen(new Date(h.t))}<br><span class="small muted">${h.dir}</span></td><td class="r">${fmtN(h.cust)}</td><td>${crewWord(h.crew)}</td><td>${h.etr ? fmtWhen(new Date(h.etr)) : '–'}</td></tr>`)}
          ${!open ? html`<tr><td>${fmtWhen(e.ended_at)}<br><span class="small muted">first update without it</span></td><td class="r">0</td><td>Restored</td><td></td></tr>` : ''}
        </tbody></table></div>
        <p class="small muted">Seen in ${plural(e.seen_count, 'map update')}, ${e.first_dir} to ${e.last_dir}. Power came back between the last update that showed it and the first that didn't; lengths use the midpoint.</p>
        <button class="btn line small noprint" type="button" onclick="window.print()">Print or save as PDF</button>
        <div class="noprint">${shareBar(`/outage/${e.id}`, open ? `Power outage in ${where}: ${fmtN(e.cust_now)} customers out since ${fmtTime(e.first_seen)}` : `Power outage in ${where}, ${fmtDate(e.first_seen)}`)}</div>
      </section>
      ${open ? '' : html`<p class="small muted">Records are rebuilt from ${R.name}'s public outage map. They show what the utility published, not what happened at any one meter.</p>`}
    </div>
  </div></main>`;
  return layout({ title: `Outage record #${e.id} · ${where} · powerback`, path: `/outage/${id}`, updatedAt: L.at, hero, body, noindex: true, image: `/og/outage/${e.id}.png` });
}

export function crewWord(c: string | null): string {
  return ({ NEW: 'Reported', UNA: 'Not yet assigned', UNF: 'Reported', ASN: 'Crew assigned', DSP: 'Crew on the way', ARR: 'Crew on site' } as Record<string, string>)[c ?? ''] ?? (c || 'Reported');
}

export type { LiveOutage };
