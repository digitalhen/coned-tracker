import { fmtN, html, type Html } from '../html.ts';
import { fmtWhen } from '../../lib/time.ts';
import type { Live } from '../../stats/stats.ts';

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
