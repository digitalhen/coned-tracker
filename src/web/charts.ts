// Server-rendered SVG charts. Colors come from CSS tokens so both themes work.
import { fmtTime, nyParts } from '../lib/time.ts';
import { fmtN, html, raw, type Html } from './html.ts';

/** Customers out over time (area) against the usual level (dashed line). */
export function hoursChart(series: { t: Date; v: number; usual: number }[], opts: { height?: number; label?: string } = {}): Html {
  if (series.length < 2) return html`<p class="small muted">Not enough updates yet to chart.</p>`;
  const W = 440, H = opts.height ?? 150, padL = 40, padB = 22, padT = 8;
  const max = Math.max(10, ...series.map((s) => Math.max(s.v, s.usual)));
  const nice = niceMax(max);
  const t0 = series[0].t.getTime(), t1 = series[series.length - 1].t.getTime();
  const x = (t: Date) => padL + ((t.getTime() - t0) / Math.max(1, t1 - t0)) * (W - padL - 4);
  const y = (v: number) => padT + (1 - v / nice) * (H - padT - padB);
  const line = series.map((s, i) => `${i ? 'L' : 'M'}${x(s.t).toFixed(1)},${y(s.v).toFixed(1)}`).join('');
  const area = `${line}L${x(series[series.length - 1].t).toFixed(1)},${y(0)}L${x(series[0].t).toFixed(1)},${y(0)}Z`;
  const usual = series.map((s, i) => `${i ? 'L' : 'M'}${x(s.t).toFixed(1)},${y(s.usual).toFixed(1)}`).join('');
  const ticks = [0, nice / 2, nice];
  const xt = series.filter((s) => nyParts(s.t).h % 12 === 0);
  const last = series[series.length - 1];
  return html`<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${opts.label ?? 'Customers out by hour, compared with the usual level'}">
    ${ticks.map((v) => raw(`<line x1="${padL}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(--border)" stroke-width="1"/><text x="${padL - 6}" y="${y(v) + 4}" text-anchor="end">${fmtN(v)}</text>`))}
    <path d="${area}" fill="var(--orange)" fill-opacity=".16"/>
    <path d="${line}" fill="none" stroke="var(--orange)" stroke-width="2" stroke-linejoin="round"/>
    <path d="${usual}" fill="none" stroke="var(--usual)" stroke-width="2" stroke-dasharray="5 4"/>
    <circle cx="${x(last.t)}" cy="${y(last.v)}" r="4" fill="var(--orange)"/>
    ${xt.map((s) => raw(`<text x="${x(s.t)}" y="${H - 4}" text-anchor="middle">${nyParts(s.t).h === 0 ? s.t.toLocaleDateString('en-US', { timeZone: 'America/New_York', weekday: 'short' }) : fmtTime(s.t).replace(':00', '')}</text>`))}
  </svg>
  <div class="legend"><span><i style="background:var(--orange)"></i>Customers out</span><span><i style="background:var(--usual)"></i>Usual for that hour (90-day median)</span></div>`;
}

export function niceMax(v: number): number {
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

/** Vertical bars with labels underneath. */
export function bars(items: { label: string; n: number; muted?: boolean; title?: string }[]): Html {
  const max = Math.max(1, ...items.map((i) => i.n));
  const cols = `grid-template-columns:repeat(${items.length},minmax(0,1fr))`;
  return html`<div class="bars" style="${cols}">${items.map((i) => html`<div title="${i.title ?? ''}"><span class="v">${fmtN(i.n)}</span><span class="b" style="height:${Math.max(2, Math.round((i.n / max) * 110))}px;${i.muted ? 'background:var(--usual)' : ''}"></span></div>`)}</div>
  <div class="bars-x" style="${cols}">${items.map((i) => html`<span>${i.label}</span>`)}</div>`;
}
