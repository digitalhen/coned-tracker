// Outage forecast page, in the tailodds style: a day strip, the chosen day's expected outages split into the normal
// part and the extra from the weather, why, where, and how the model has done.
import type { Request } from 'express';
import { config } from '../../config.ts';
import { fmtDate, fmtTime, nyDate, nyParts } from '../../lib/time.ts';
import { q } from '../../db.ts';
import { areaForecast, forecast, MODEL, type ForecastDay } from '../../stats/forecast.ts';
import { live } from '../../stats/stats.ts';
import { niceMax } from '../charts.ts';
import { fmtN, html, raw, type Html } from '../html.ts';
import { layout } from '../layout.ts';
import { shareBar } from './parts.ts';

const LEVEL: Record<ForecastDay['level'], string> = { low: 'Quiet', normal: 'Normal', high: 'High', severe: 'Very high' };
const levelFor = (x: number): ForecastDay['level'] => { const r = Math.round(x * 10) / 10; return r >= 3 ? 'severe' : r >= 1.6 ? 'high' : r <= 0.75 ? 'low' : 'normal'; };
const dayDate = (d: string) => new Date(d + 'T12:00:00Z');
const dayName = (d: string, today: string) => (d === today ? 'Today' : fmtDate(dayDate(d), { weekday: 'short', timeZone: 'UTC' }));
const r10 = (n: number) => (n >= 100 ? Math.round(n / 10) * 10 : Math.round(n));

/** The 7-day strip, also used on the home page. */
export function forecastStrip(days: ForecastDay[], opts: { selected?: string; link?: boolean; qs?: string; actual?: Map<string, number>; today?: string } = {}): Html {
  const today = opts.today ?? days[0]?.day;
  return html`<div class="fc-strip" role="list">${days.map((fd) => {
    // Past days show what actually happened.
    const past = fd.day < today && fd.observed != null;
    const d = past ? { ...fd, expected: fd.observed!, ratio: fd.observed! / fd.normal, level: levelFor(fd.observed! / fd.normal) } : fd;
    const inner = html`<span class="d">${dayName(d.day, today)} <small>${fmtDate(dayDate(d.day), { month: 'short', day: 'numeric', timeZone: 'UTC' })}</small></span>
      <span class="n">${past ? fmtN(d.expected) : html`~${fmtN(r10(d.expected))}`}</span>
      <span class="bar" aria-hidden="true"><i style="width:${Math.min(100, (d.normal / Math.max(d.expected, d.normal)) * 100).toFixed(0)}%"></i><b style="width:${Math.min(100, Math.max(0, (d.expected - d.normal) / Math.max(d.expected, d.normal)) * 100).toFixed(0)}%"></b></span>
      <span class="r">${past ? 'Started · ' : ''}${LEVEL[d.level]}${d.ratio >= 1.25 ? html` · ${d.ratio.toFixed(1)}×` : ''}</span>
      ${!past && opts.actual?.has(d.day) ? html`<span class="act">Actual ${fmtN(opts.actual.get(d.day)!)}</span>` : ''}
      <span class="w">${d.tmax != null ? `${Math.round(d.tmax)}°` : ''}${d.gust != null && d.gust >= 30 ? html` · <span title="Peak gusts">${Math.round(d.gust)} mph</span>` : ''}${d.snow >= 0.5 ? ` · ${d.snow.toFixed(0)}″ snow` : d.rain >= 0.25 ? ` · ${d.rain.toFixed(1)}″` : ''}</span>`;
    return opts.link === false
      ? html`<div role="listitem" class="lvl-${d.level}${past ? ' past' : ''}">${inner}</div>`
      : html`<a role="listitem" class="lvl-${d.level}${past ? ' past' : ''}" href="/forecast?day=${d.day}${opts.qs ?? ''}" ${d.day === opts.selected ? raw('aria-current="date"') : ''}>${inner}</a>`;
  })}</div>`;
}

/** Forward-looking chart (home page): yesterday and today's starts, then the expected week, plus the day strip. */
export function forecastModule(days: ForecastDay[]): Html {
  const worst = days.reduce((m, d) => (d.ratio > m.ratio ? d : m), days[0]);
  const today = days[0].day;
  const when = worst.day === today ? 'Today' : fmtDate(dayDate(worst.day), { weekday: 'long', timeZone: 'UTC' });
  return html`<div class="fcchart" data-fcchart data-view="week">
    <div class="head" style="margin-bottom:6px">
      <span class="lbl">New outages per hour · Con Edison</span>
      <nav class="seg seg-sm" aria-label="Time range"><button type="button" data-view-btn="48h" aria-pressed="false">48 hours</button><button type="button" data-view-btn="week" aria-pressed="true">Week</button></nav>
    </div>
    <p class="fc-headline">${worst.ratio >= 1.6 ? html`<b>${when}</b> looks ${worst.level === 'severe' ? 'bad' : 'busy'}: about ${fmtN(r10(worst.expected))} outages, ${worst.ratio.toFixed(1)}× normal${worst.drivers[0] ? html`, mostly from ${worst.drivers[0].label.toLowerCase()}` : ''}.` : html`No unusual days in the forecast. Expect about ${fmtN(r10(days[0].expected))} outages today.`}</p>
    <div class="plot" data-plot></div>
    <div class="chart-legend" data-legend></div>
    ${forecastStrip(days.slice(0, 7))}
  </div>`;
}

/** Hourly bars: normal-day portion plus the extra from the weather, with what actually happened so far today. */
function hourlyBars(d: ForecastDay, revealed = false): Html {
  const W = 640, Hh = 170, L = 34, B = 22, T = 8, n = d.hours.length;
  const max = niceMax(Math.max(4, ...d.hours.map((h) => Math.max(h.expected, h.actual ?? 0, h.normal))));
  const bw = (W - L - 4) / n;
  const y = (v: number) => T + (1 - v / max) * (Hh - T - B);
  const nowH = Date.now();
  const bars = d.hours.map((h, i) => {
    const x = L + i * bw + 1, w = Math.max(1, bw - 2);
    const norm = Math.min(h.normal, h.expected), extra = Math.max(0, h.expected - h.normal);
    const past = h.ts.getTime() + 3600_000 <= nowH;
    let s = `<rect x="${x.toFixed(1)}" y="${y(norm).toFixed(1)}" width="${w.toFixed(1)}" height="${(y(0) - y(norm)).toFixed(1)}" fill="var(--track)"/>`;
    if (extra > 0.05) s += `<rect x="${x.toFixed(1)}" y="${y(norm + extra).toFixed(1)}" width="${w.toFixed(1)}" height="${(y(norm) - y(norm + extra)).toFixed(1)}" fill="var(--orange)"/>`;
    if (h.actual != null) s += `<rect x="${(x + w * 0.36).toFixed(1)}" y="${y(h.actual).toFixed(1)}" width="${(w * 0.28).toFixed(1)}" height="${(y(0) - y(h.actual)).toFixed(1)}" fill="var(--blue)"/>`;
    // Full-height hover target for the tooltip (public/forecast.js).
    s += `<rect class="hit" x="${(L + i * bw).toFixed(1)}" y="${T}" width="${bw.toFixed(1)}" height="${Hh - T - B}" fill="transparent" data-t="${fmtTime(h.ts)}" data-e="${h.expected.toFixed(1)}" data-n="${h.normal.toFixed(1)}"${h.actual != null ? ` data-a="${h.actual}"` : ''}/>`;
    return s;
  }).join('');
  const ticks = [0, max / 2, max].map((v) => `<line x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(--border)"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${fmtN(v)}</text>`).join('');
  const xt = d.hours.map((h, i) => [nyParts(h.ts).h, i] as const).filter(([hr]) => hr % 6 === 0)
    .map(([hr, i]) => `<text x="${(L + i * bw + bw / 2).toFixed(1)}" y="${Hh - 6}" text-anchor="middle">${hr === 0 ? '12am' : hr === 12 ? 'noon' : hr < 12 ? `${hr}am` : `${hr - 12}pm`}</text>`).join('');
  return html`<div class="fc-hover" data-fchover><svg class="chart" viewBox="0 0 ${W} ${Hh}" role="img" aria-label="Expected outages by hour, normal part and extra from the weather">${raw(ticks + bars + xt)}</svg><div class="fc-tip" hidden></div></div>
    <div class="legend"><span><i style="background:var(--track)"></i>Normal for this day</span><span><i style="background:var(--orange)"></i>Extra from the weather</span>${d.partial || revealed ? html`<span><i style="background:var(--blue)"></i>Actually started${d.partial && !revealed ? ' so far' : ''}</span>` : ''}</div>`;
}

function trackRecord(): Html {
  const bt = MODEL.backtest;
  const leads = [7, 6, 5, 4, 3, 2, 1];
  const row = (ev: string, day: string, label: string) => {
    const b = bt[ev];
    return html`<tr><td>${label}<br><span class="s">${fmtN(b.actual[day] ?? 0)} actual</span></td>${leads.map((l) => {
      const v = b[`lead${l}`]?.[day];
      const ratio = v == null ? 0 : v / (MODEL.normal_by_dow[(dayDate(day).getUTCDay() + 6) % 7]);
      return html`<td class="${ratio >= 3 ? 'hot2' : ratio >= 1.6 ? 'hot1' : ''}">${v == null ? '–' : fmtN(r10(v))}</td>`;
    })}</tr>`;
  };
  const s = MODEL.skill, ev = MODEL.areas.eval;
  return html`<section class="card" id="track-record">
    <span class="lbl">Track record</span>
    <h2>How far ahead it would have seen the big ones</h2>
    <p class="small soft">We replayed the model, trained without these events, on the weather and NYISO demand forecasts that existed 1 to 7 days before. Outages expected that day:</p>
    <div class="scroll-x"><table class="tbl fc-lead"><thead><tr><th>Day</th>${leads.map((l) => html`<th>${l} day${l > 1 ? 's' : ''} out</th>`)}</tr></thead><tbody>
      ${row('windstorm', '2026-11-26', 'Nov 26 windstorm')}
      ${row('windstorm', '2026-11-27', 'Nov 27, the day after')}
      ${row('heatwave', '2026-07-02', 'Jul 2 heat wave')}
      ${row('heatwave', '2026-07-03', 'Jul 3 heat wave')}
    </tbody></table></div>
    <p class="small soft">Shading marks 1.6× normal or more (darker, 3×). The windstorm first showed up 6 days ahead and was clear by 5. The heat wave showed up a full week out, though the model underestimated how bad it got: nothing like four days over 100°F was in its training data.</p>
    <div class="grid cols-3 fc-kpis">
      <div><b>${s.caught} of ${s.elevated_days}</b><span>days with 2× normal outages flagged, using that day's weather, with ${s.false_alarms} false alarms over ${s.days} days. Each month was scored by a model trained without it.</span></div>
      <div><b>${Math.round(MODEL.within80 * 100)}%</b><span>of days landed inside the forecast range, which runs from ${MODEL.band.p10.toFixed(2)}× to ${MODEL.band.p90.toFixed(2)}× the central number.</span></div>
      <div><b>${ev.windstorm.top10_model} of 10</b><span>of the windstorm's hardest-hit areas were in the model's top 10, against ${ev.windstorm.top10_base} using each area's usual share. In the heat wave it did no better than usual shares.</span></div>
    </div>
  </section>`;
}

/** `?asof=2026-11-21` (or `2026-11-21T07`): the page as it would have looked then, 7 am by default. */
export function parseAsOf(v: unknown): Date | null {
  if (typeof v !== 'string') return null;
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{1,2}))?$/); if (!m) return null;
  const d = nyDate(+m[1], +m[2], +m[3], m[4] ? +m[4] : 7);
  return d.getTime() < Date.now() - 3600_000 && d.getTime() > Date.now() - 60 * 86_400_000 ? d : null;
}

/** Outages that started in each forecast area on a day (NY time). */
export async function areaActual(day: string) {
  const rows = await q(`SELECT cb, town, count(*)::int n FROM pb_episodes WHERE utility='coned' AND (first_seen AT TIME ZONE 'America/New_York')::date = $1::date GROUP BY 1, 2`, [day]);
  const m = new Map<string, number>();
  for (const r of rows) { const k = r.cb ? `cb:${r.cb}` : r.town ? `town:${r.town}` : null; if (k) m.set(k, (m.get(k) ?? 0) + r.n); }
  return m;
}
/** Live: any day up to today. Replay: days before the replay date, or anything once revealed. */
function canSeeActual(day: string, today: string, asOf: Date | null, reveal: boolean) {
  if (!asOf) return day <= today;
  return reveal || day < today;
}

async function actualByDay(from: string, to: string) {
  const rows = await q(`SELECT (first_seen AT TIME ZONE 'America/New_York')::date::text d, count(*)::int n FROM pb_episodes WHERE utility='coned'
    AND (first_seen AT TIME ZONE 'America/New_York')::date BETWEEN $1::date AND $2::date AND first_seen < now() GROUP BY 1`, [from, to]);
  return new Map(rows.map((r) => [r.d, r.n]));
}

export async function forecastPage(req: Request): Promise<string> {
  const asOf = parseAsOf(req.query.asof);
  const reveal = !!asOf && req.query.reveal === '1';
  const [L, F] = await Promise.all([live(), asOf ? forecast(asOf, { asOf: true }) : forecast()]);
  const qs = asOf ? `&asof=${encodeURIComponent(String(req.query.asof))}${reveal ? '&reveal=1' : ''}` : '';
  const days = F.days;
  if (!days.length) {
    return layout({ title: 'Power outage forecast for New York · powerback', path: '/forecast', updatedAt: L.at, body: html`<main><section class="card"><p>The forecast is warming up. Check back in a few minutes.</p></section></main>` });
  }
  const today = days[0].day;
  const past2 = F.history.slice(-2);
  const sel = [...past2, ...days].find((d) => d.day === req.query.day) ?? days[0];
  const selPast = sel.day < today;
  const areas = areaForecast(sel);
  const actual = reveal ? await actualByDay(days[0].day, days[days.length - 1].day) : undefined;
  // What happened, hour by hour, for the selected day (blue bars over the forecast).
  let revealedSel: ForecastDay | null = null;
  if (reveal || selPast) {
    const hrs = await q(`SELECT date_trunc('hour', first_seen) h, count(*)::int n FROM pb_episodes WHERE utility='coned' AND first_seen >= $1 AND first_seen < $2 GROUP BY 1`,
      [sel.hours[0].ts, new Date(sel.hours[sel.hours.length - 1].ts.getTime() + 3600_000)]);
    const by = new Map(hrs.map((r) => [new Date(r.h).getTime(), r.n as number]));
    const nowT = Date.now();
    revealedSel = { ...sel, hours: sel.hours.map((h) => ({ ...h, actual: h.ts.getTime() <= nowT ? by.get(h.ts.getTime()) ?? 0 : null })) };
  }
  const top = areas.slice(0, 12);
  const actualAreas = canSeeActual(sel.day, today, asOf, reveal) ? await areaActual(sel.day) : null;
  const whereMode: 'pred' | 'act' = actualAreas && (selPast || req.query.where === 'act') ? 'act' : 'pred';
  const worst = days.reduce((m, d) => (d.ratio > m.ratio ? d : m), days[0]);
  const issued = new Date(F.issuedAt);
  const label = sel.day === today ? 'Today' : fmtDate(dayDate(sel.day), { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
  const wdName = fmtDate(dayDate(sel.day), { weekday: 'long', timeZone: 'UTC' });

  const replay = asOf ? html`<div class="replay-banner"><b>Replay</b> · The forecast as it stood at ${fmtTime(asOf)} on ${fmtDate(asOf, { weekday: 'long', month: 'long', day: 'numeric' })}, rebuilt from the Open-Meteo runs and the NYISO load forecast available then.
      ${reveal ? html`<a href="/forecast?day=${sel.day}&asof=${encodeURIComponent(String(req.query.asof))}">Hide what happened</a>` : html`<a href="/forecast?day=${sel.day}${qs}&reveal=1">Show what happened</a>`} · <a href="/forecast">Today's forecast</a></div>` : '';
  const hero = html`${replay}<span class="kicker">Outage forecast · Con Edison · next ${days.length} days</span>
    <h1 style="font-size:30px;margin-top:4px">${worst.ratio >= 1.6 ? html`${worst.day === today ? 'Today' : fmtDate(dayDate(worst.day), { weekday: 'long', timeZone: 'UTC' })} looks ${worst.level === 'severe' ? 'bad' : 'busy'}: about ${fmtN(r10(worst.expected))} outages` : 'A normal week ahead for outages'}</h1>
    <p>How many Con Edison outages we expect to start each day, and where, from the weather forecast and NYISO's electricity demand forecast. Issued ${fmtTime(issued)} ${fmtDate(issued, { weekday: 'short' })}.</p>`;

  const drivers = sel.drivers.length ? html`<ul class="fc-why">${sel.drivers.map((d) => html`<li><span class="arrow ${d.dir}" aria-label="${d.dir === 'up' ? 'Raises' : 'Lowers'} outages">${d.dir === 'up' ? '↑' : '↓'}</span><span>${d.text}</span><b>${d.mult.toFixed(1)}×</b></li>`)}</ul>`
    : html`<p class="small soft">Nothing in the forecast is pushing outages up or down much.</p>`;

  const body = html`<main>
    <section class="card flush" style="padding-bottom:12px">
      ${forecastStrip([...past2, ...days], { selected: sel.day, qs, actual, today })}
      <p class="small muted" style="margin:8px 2px 0">Compared with a normal day of the same weekday: <b>Quiet</b> 0.75× or less · <b>Normal</b> · <b style="color:var(--orange-fg)">High</b> 1.6× or more · <b style="color:var(--bad-fg)">Very high</b> 3× or more.</p>
    </section>
    <div class="grid cols-2">
      <section class="card">
        <span class="lbl">${label}${sel.partial ? ' · so far plus the rest of the day' : ''}</span>
        ${selPast ? html`<div class="fc-big"><b>${fmtN(sel.observed!)}</b><span>Con Edison outages started<br><span class="soft">the weather that day pointed to ~${fmtN(r10(sel.expected))}</span></span></div>`
          : html`<div class="fc-big"><b>~${fmtN(r10(sel.expected))}</b><span>Con Edison outages expected to start<br><span class="soft">likely ${fmtN(r10(sel.lo))}–${fmtN(r10(sel.hi))}</span></span></div>`}
        <div class="apt-deltas">
          ${(() => { const r = selPast ? sel.observed! / sel.normal : sel.ratio, lv = selPast ? levelFor(r) : sel.level;
            return html`<span class="chip ${lv === 'severe' ? 'bad' : lv === 'high' ? 'warn' : lv === 'low' ? 'good' : 'info'}">${r >= 1.1 ? `${r.toFixed(1)}× a normal ${wdName}` : r <= 0.9 ? `Quieter than a normal ${wdName}` : `About a normal ${wdName}`} (${fmtN(Math.round(sel.normal))})</span>`; })()}
          ${sel.moved != null && Math.abs(sel.moved) >= 5 ? html`<span class="chip tag">${sel.moved > 0 ? '+' : '−'}${fmtN(Math.abs(Math.round(sel.moved)))} since yesterday's forecast</span>` : ''}
          ${sel.partial && sel.observed != null ? html`<span class="chip tag">${fmtN(sel.observed)} so far</span>` : ''}
        </div>
        ${hourlyBars(revealedSel ?? sel, !!revealedSel)}
      </section>
      <section class="card">
        <span class="lbl">Why</span>
        <p class="small soft">${[sel.tmax != null ? `High ${Math.round(sel.tmax)}°F, low ${Math.round(sel.tmin ?? 0)}°F` : '', sel.gust != null ? `gusts to ${Math.round(sel.gust)} mph` : '', sel.snow >= 0.1 ? `${sel.snow.toFixed(1)} in snow` : `${sel.rain.toFixed(2)} in rain`, `NYC demand peak ${(sel.peakLoad / 1000).toFixed(1)} GW`].filter(Boolean).join(' · ')}
          <span class="src">${sel.day === today ? 'Open-Meteo' : 'Open-Meteo forecast'} · ${sel.loadSrc === 'estimated' ? 'demand estimated from the weather (past NYISO\'s forecast)' : `NYISO load forecast${F.loadIssued ? `, issued ${fmtDate(dayDate(F.loadIssued), { month: 'short', day: 'numeric', timeZone: 'UTC' })}` : ''}`}</span></p>
        <p class="small" style="margin:6px 0 0">What the model is weighing, as a multiple of a normal ${wdName}:</p>
        ${drivers}
      </section>
    </div>

    <section class="card" id="where">
      <div class="head fc-where-head">
        <div><span class="lbl">Where</span>
        <h2 data-where-title>${label}: where outages ${whereMode === 'act' ? (selPast ? 'happened' : 'have started so far') : 'are likely'}</h2></div>
        ${actualAreas ? html`<nav class="seg seg-sm" aria-label="Map shows"><button type="button" data-wheremode="pred" aria-pressed="${whereMode === 'pred'}">Prediction</button><button type="button" data-wheremode="act" aria-pressed="${whereMode === 'act'}">Actual</button></nav>` : ''}
      </div>
      <div class="fc-where">
        <div><div class="fc-map" data-fcmap data-day="${sel.day}" data-asof="${asOf ? String(req.query.asof) : ''}" data-reveal="${reveal ? '1' : ''}" data-mode="${whereMode}" aria-label="Map of outages by area"></div>
          <div class="legend" data-fclegend></div></div>
        <div class="scroll-x" data-wheretable="pred" ${whereMode === 'pred' ? '' : raw('hidden')}><table class="tbl"><thead><tr><th>Area</th><th class="r">Expected</th><th class="r">vs normal</th></tr></thead><tbody>
          ${top.map((a) => html`<tr><td><a href="/area/${a.layer}/${a.id}">${a.name}</a><br><span class="s">${a.label}</span></td><td class="r num">${a.expected >= 10 ? fmtN(Math.round(a.expected)) : a.expected.toFixed(1)}</td><td class="r num ${a.ratio >= 1.6 ? 'up' : ''}">${a.ratio.toFixed(1)}×</td></tr>`)}
        </tbody></table></div>
        ${actualAreas ? html`<div class="scroll-x" data-wheretable="act" ${whereMode === 'act' ? '' : raw('hidden')}><table class="tbl"><thead><tr><th>Area</th><th class="r">Started</th><th class="r">Expected</th><th class="r">vs normal</th></tr></thead><tbody>
          ${areas.map((a) => ({ ...a, n: actualAreas.get(a.key) ?? 0 })).sort((x, y) => y.n - x.n).slice(0, 12).map((a) => html`<tr><td><a href="/area/${a.layer}/${a.id}">${a.name}</a><br><span class="s">${a.label}</span></td><td class="r num"><b>${fmtN(a.n)}</b></td><td class="r num soft">${a.expected >= 10 ? fmtN(Math.round(a.expected)) : a.expected.toFixed(1)}</td><td class="r num ${a.n / Math.max(0.1, a.normal) >= 1.6 ? 'up' : ''}">${(a.n / Math.max(0.1, a.normal)).toFixed(1)}×</td></tr>`)}
        </tbody></table></div>` : ''}
      </div>
      <p class="small soft">Each neighborhood takes a different share of outages depending on the weather. Wind hits places with overhead wires and big trees (Westchester, Staten Island, eastern Queens) much harder. In heat, the July heat wave fell hardest on Ozone Park, Howard Beach, Staten Island's North Shore and New Rochelle. We split ${label === 'Today' ? 'today' : 'the day'}'s forecast by its mix of weather and spread each part using those shares. The wind shares were tested on the November storm. Heat geography comes mostly from one event, so treat it as a rough guide.${actualAreas ? ' Actual counts outages that started in each area that day.' : ''}</p>
    </section>

    ${!asOf || reveal ? trackRecord() : ''}

    <section class="card soft-card">
      <h2>How this works</h2>
      <p class="small soft">A Poisson model of new Con Edison outages per hour, trained on ${fmtN(MODEL.trained.hours)} hours of outage-map data since February ${new Date(MODEL.trained.from).getFullYear()}. Its inputs are temperature, feels-like, rain, snow and wind gusts (each also over the last 3, 24 and 72 hours), NYC electricity demand, the hour and the weekend. Each weather term is zero in mild weather and grows past a level where the grid starts to struggle, so the model can see further than the worst day it has trained on. "Normal" is the median day for that weekday. Ranges cover 80% of past days. Beyond NYISO's 6-day demand forecast, demand is estimated from the weather. Model version ${MODEL.version}. <a href="/charts">See outages against weather and demand →</a></p>
      ${shareBar('/forecast', 'Power outage forecast for New York City and Westchester')}
    </section>
  </main>`;

  const jsonld = [{ '@type': 'Dataset', name: 'Con Edison power outage forecast', description: 'Expected new Con Edison power outages per day for the next week, from weather and NYISO demand forecasts.', url: `${config.siteUrl}/forecast`,
    temporalCoverage: `${days[0].day}/${days[days.length - 1].day}`, creator: { '@id': `${config.siteUrl}/#org` }, isAccessibleForFree: true }];
  return layout({ title: 'Power outage forecast for NYC and Westchester · powerback', description: `Expected Con Edison outages for the next ${days.length} days, why, and which neighborhoods are most at risk. ${worst.ratio >= 1.6 ? `${fmtDate(dayDate(worst.day), { weekday: 'long', timeZone: 'UTC' })}: about ${fmtN(r10(worst.expected))} outages expected.` : ''}`,
    path: '/forecast', canonical: '/forecast', updatedAt: asOf ? null : L.at, noindex: !!asOf, hero, body, maps: true, scripts: ['/static/forecast.js'], image: '/og/forecast.png', jsonld });
}

const slim = ({ hours, ...d }: ForecastDay) => ({ ...d, hours: hours.map((h) => ({ t: Math.round(h.ts.getTime() / 1000), expected: +h.expected.toFixed(2), normal: +h.normal.toFixed(2), actual: h.actual })) });

/** JSON for the forecast map and API users. */
export async function forecastJson(day?: string, asof?: string, reveal = false) {
  const asOf = parseAsOf(asof);
  const F = asOf ? await forecast(asOf, { asOf: true }) : await forecast();
  const sel = [...F.history, ...F.days].find((d) => d.day === day) ?? F.days[0];
  const actual = sel && F.days[0] && canSeeActual(sel.day, F.days[0].day, asOf, reveal && !!asOf) ? Object.fromEntries(await areaActual(sel.day)) : null;
  return {
    issuedAt: F.issuedAt, loadIssued: F.loadIssued, model: F.model,
    days: F.days.map(slim), history: F.history.map(slim),
    areas: sel ? areaForecast(sel).map((a) => ({ key: a.key, layer: a.layer, id: a.id, name: a.name, expected: +a.expected.toFixed(2), normal: +a.normal.toFixed(2), ratio: +a.ratio.toFixed(2) })) : [],
    actual,
  };
}
