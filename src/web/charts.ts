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

/** Horizontal bars, one per group, with a value label. */
export function hbars(items: { label: string; sub?: string; v: number; text: string; hi?: boolean }[], opts: { color?: string } = {}): Html {
  const max = Math.max(1e-9, ...items.map((i) => i.v));
  return html`<div class="hbars">${items.map((i) => html`<div class="hb${i.hi ? ' hi' : ''}">
    <span class="hb-l"><span>${i.label}</span>${i.sub ? html`<small>${i.sub}</small>` : ''}</span>
    <span class="hb-t"><i style="width:${Math.max(1, (i.v / max) * 100)}%;${opts.color ? `background:${opts.color}` : ''}"></i></span>
    <span class="hb-v num">${i.text}</span></div>`)}</div>`;
}

/** Weekday × hour heatmap of counts. */
export function heatmap(m: number[][]): Html {
  const max = Math.max(1, ...m.flat());
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const cw = 16, ch = 18, padL = 34, padT = 4;
  const W = padL + 24 * cw, H = padT + 7 * ch + 18;
  let cells = '';
  m.forEach((row, d) => row.forEach((v, h) => {
    const a = v / max;
    cells += `<rect x="${padL + h * cw}" y="${padT + d * ch}" width="${cw - 1.5}" height="${ch - 1.5}" rx="2" fill="var(--orange)" fill-opacity="${(0.06 + a * 0.94).toFixed(2)}"><title>${days[d]} ${h}:00 · ${v} outages started</title></rect>`;
  }));
  const labels = days.map((d, i) => `<text x="${padL - 6}" y="${padT + i * ch + 13}" text-anchor="end">${d}</text>`).join('')
    + [0, 6, 12, 18].map((h) => `<text x="${padL + h * cw + cw / 2}" y="${H - 4}" text-anchor="middle">${h === 0 ? '12a' : h === 12 ? '12p' : h < 12 ? h + 'a' : h - 12 + 'p'}</text>`).join('');
  return raw(`<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="When outages start, by weekday and hour">${cells}${labels}</svg>`);
}

/** Lines of share still out after each number of hours. */
export function survivalChart(hours: number[], series: { g: string; still: number[] }[]): Html {
  const W = 440, H = 200, padL = 36, padB = 22, padT = 8;
  const x = (i: number) => padL + (i / (hours.length - 1)) * (W - padL - 8);
  const y = (v: number) => padT + (1 - v) * (H - padT - padB);
  const palette = ['var(--orange)', 'var(--blue)', '#7A5AC8', '#2E8B7A', '#B08A1E', '#C04D7A'];
  let pi = 0;
  const colors = series.map((s) => (s.g === 'All' ? 'var(--ink)' : palette[pi++ % palette.length]));
  const lines = series.map((s, k) => `<path d="${s.still.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('')}" fill="none" stroke="${colors[k]}" stroke-width="${s.g === 'All' ? 3 : 1.6}"><title>${s.g}</title></path>`).join('');
  const grid = [0, 0.25, 0.5, 0.75, 1].map((v) => `<line x1="${padL}" x2="${W - 8}" y1="${y(v)}" y2="${y(v)}" stroke="var(--border)"/><text x="${padL - 5}" y="${y(v) + 4}" text-anchor="end">${v * 100}%</text>`).join('');
  const xl = hours.map((h, i) => `<text x="${x(i)}" y="${H - 4}" text-anchor="middle">${h < 1 ? '½' : h}h</text>`).join('');
  return html`${raw(`<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Share of outages still out after each number of hours">${grid}${lines}${xl}</svg>`)}
    <div class="legend">${series.map((s, k) => html`<span><i style="background:${colors[k]}"></i>${s.g}</span>`)}</div>`;
}
