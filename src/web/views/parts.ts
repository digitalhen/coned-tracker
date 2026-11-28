import { html, type Html } from '../html.ts';

export function searchForm(value = ''): Html {
  return html`<form class="search" action="/check" method="get" role="search" data-search>
    <label for="addr">Your address or ZIP</label>
    <input id="addr" name="q" type="text" autocomplete="street-address" placeholder="e.g. 8602 20th Ave, Brooklyn" value="${value}" aria-autocomplete="list" aria-controls="addr-list" required>
    <div class="suggest" id="addr-list" role="listbox" hidden></div>
    <input type="hidden" name="lat"><input type="hidden" name="lng"><input type="hidden" name="label">
    <button class="btn brand-btn" type="submit">Check my address</button>
    <button class="btn ghost" type="button" data-locate>
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="3" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 1v2.5M8 12.5V15M1 8h2.5M12.5 8H15" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
      Use my location
    </button>
  </form>`;
}
