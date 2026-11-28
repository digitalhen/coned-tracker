import { fmtN, html, type Html } from '../html.ts';
import { fmtWhen } from '../../lib/time.ts';
import type { Live } from '../../stats/stats.ts';
import { config } from '../../config.ts';

export function searchForm(value = ''): Html {
  return html`<form class="search" action="/check" method="get" role="search" data-search>
    <label for="addr">Your address or ZIP</label>
    <div class="sbar">
      <input id="addr" name="q" type="text" autocomplete="street-address" placeholder="e.g. 8602 20th Ave, Brooklyn" value="${value}" aria-autocomplete="list" aria-controls="addr-list" required>
      <button class="sicon" type="button" data-locate title="Use my location" aria-label="Use my location">
        <svg width="20" height="20" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="3" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 1v2.5M8 12.5V15M1 8h2.5M12.5 8H15" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
      </button>
      <button class="sgo" type="submit">Check</button>
    </div>
    <div class="suggest" id="addr-list" role="listbox" hidden></div>
    <p class="small" data-locate-msg role="status" style="color:var(--hdr-muted)"></p>
    <input type="hidden" name="lat"><input type="hidden" name="lng"><input type="hidden" name="label">
  </form>`;
}

/** Compact table of customers out by area, grouped by utility. */
export function areaTable(regions: Live['regions'], util = 'all', link = (r: string) => `/live?region=${encodeURIComponent(r)}`): Html {
  const groups = (['coned', 'pseg'] as const).filter((u) => util === 'all' || u === util);
  return html`<table class="tbl compact">
    <thead><tr><th>Area</th><th class="r">Out</th><th class="r" title="Customers out per 10,000 served">per 10k</th><th style="padding-left:12px">Most back by</th></tr></thead>
    ${groups.map((ut) => html`<tbody>
      <tr class="grp"><td colspan="4">${ut === 'coned' ? 'Con Edison' : 'PSEG Long Island'}</td></tr>
      ${regions.filter((r) => r.utility === ut).map((r) => {
        const rate = r.served ? r.out / r.served : 0;
        return html`<tr><td><a href="${link(r.region)}">${r.region}</a>${r.outages ? html` <span class="muted small">${fmtN(r.outages)}</span>` : ''}</td>
          <td class="r num">${fmtN(r.out)}</td><td class="r muted">${r.served ? (rate * 10000).toFixed(1) : '–'}</td>
          <td class="muted small" style="padding-left:12px">${r.out ? (r.etr ? fmtWhen(r.etr) : 'no estimate') : ''}</td></tr>`;
      })}</tbody>`)}
  </table>
  <p class="small muted" style="padding:8px 0 4px">Small grey numbers are outages. Customers out per 10,000 served.</p>`;
}

/** Share links for a page. `path` is site-relative; text is the share message. */
export function shareBar(path: string, text: string): Html {
  const url = config.siteUrl + path;
  const u = encodeURIComponent(url), t = encodeURIComponent(text);
  const links: [string, string][] = [
    ['X', `https://x.com/intent/post?text=${t}&url=${u}`],
    ['Facebook', `https://www.facebook.com/sharer/sharer.php?u=${u}`],
    ['WhatsApp', `https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`],
    ['Bluesky', `https://bsky.app/intent/compose?text=${encodeURIComponent(`${text} ${url}`)}`],
    ['Reddit', `https://www.reddit.com/submit?url=${u}&title=${t}`],
    ['Email', `mailto:?subject=${t}&body=${encodeURIComponent(`${text}\n${url}`)}`],
  ];
  return html`<div class="share"><span class="lbl">Share</span>
    <button type="button" class="share-b" data-share="${url}" data-share-text="${text}">Share…</button>
    <button type="button" class="share-b" data-copy="${url}">Copy link</button>
    ${links.map(([n, h]) => html`<a class="share-b" href="${h}" target="_blank" rel="noopener">${n}</a>`)}</div>`;
}

const RANGE_BTNS: [string, string][] = [['1d', '1D'], ['2d', '2D'], ['7d', '1W'], ['1m', '1M'], ['3m', '3M'], ['1y', '1Y'], ['all', 'All']];
export const LAYER_GROUPS: { title: string; items: [string, string][] }[] = [
  { title: 'Outages', items: [['coned', 'Con Edison customers out'], ['pseg', 'PSEG Long Island customers out'], ['usual', 'Usual level (Con Edison)'], ['outages', 'Number of outages']] },
  { title: 'Weather', items: [['temp', 'Temperature'], ['feels', 'Feels like'], ['precip', 'Rain'], ['snow', 'Snow'], ['gust', 'Wind gusts']] },
  { title: 'Grid', items: [['load_nyc', 'NYC electricity demand'], ['load_li', 'Long Island demand']] },
];

/** Interactive time-series chart (public/chart.js + uPlot). */
export function chartWidget(o: { range?: string; layers?: string[]; full?: boolean; bands?: boolean; title?: string } = {}): Html {
  const range = o.range ?? '2d', layers = o.layers ?? ['coned', 'usual'];
  return html`<div class="chartbox" data-chart data-range="${range}" data-layers="${layers.join(',')}" ${o.full ? html`data-full` : ''} ${o.bands ? html`data-show-bands` : ''}>
    <div class="head" style="margin-bottom:6px">
      ${o.title ? html`<span class="lbl">${o.title}</span>` : html`<span></span>`}
      <nav class="seg seg-sm" aria-label="Time range">${RANGE_BTNS.map(([k, l]) => html`<button type="button" data-range-btn="${k}" aria-pressed="${k === range}">${l}</button>`)}</nav>
    </div>
    <div class="plot" data-plot></div>
    <div class="chart-legend" data-legend></div>
    ${o.full ? html`<div class="layer-groups">${LAYER_GROUPS.map((g) => html`<fieldset><legend class="lbl">${g.title}</legend>${g.items.map(([k, l]) => html`<label><input type="checkbox" data-layer="${k}"> ${l}</label>`)}</fieldset>`)}
      <fieldset><legend class="lbl">Events</legend><label><input type="checkbox" data-bandtoggle> Weather warnings and storm mode</label></fieldset></div>` : ''}
    <div class="chart-bands small" data-bands></div>
    <p class="small muted chart-hint">Hover for values. Drag across the chart to zoom in; double-click to reset.</p>
  </div>`;
}
