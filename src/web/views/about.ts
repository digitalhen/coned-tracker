import { config } from '../../config.ts';
import { fmtDate, fmtDur } from '../../lib/time.ts';
import { headline, live, totals } from '../../stats/stats.ts';
import { fmtN, html, pct } from '../html.ts';
import { layout } from '../layout.ts';

export async function aboutPage(): Promise<string> {
  const [L, H, T] = await Promise.all([live(), headline(), totals()]);
  const hero = html`<span class="kicker">About the data</span><h1 style="font-size:30px;margin-top:4px">Where these numbers come from</h1>
    <p>${config.siteName} reads the utilities' public outage maps every minute, keeps every update, and rebuilds each outage from start to finish.</p>`;
  const body = html`<main><div class="narrow grid">
    <section class="card">
      <h2>Sources</h2>
      <p><strong>Con Edison</strong>'s outage map (outagemap.coned.com) covers New York City except the Rockaways, and most of Westchester. It publishes a new update every 15 to 30 minutes: totals, each outage's location, customers out, crew status and estimated restoration time, plus neighborhood totals.</p>
      <p><strong>PSEG Long Island</strong>'s outage map covers the Rockaways, Broad Channel, Nassau and Suffolk, with the same kinds of fields and town totals.</p>
      <p>A "customer" is a utility account, not a person: one apartment building can be one customer or hundreds.</p>
      <p class="small muted">Tracking began ${fmtDate(T.since, { month: 'long', day: 'numeric', year: 'numeric' })} for Con Edison and ${fmtDate(new Date((L.utilities.find((u) => u.utility === 'pseg')?.generated_at) ?? Date.now()), { month: 'long', day: 'numeric', year: 'numeric' })} for PSEG Long Island (history builds from there).</p>
    </section>
    <section class="card" id="method">
      <h2>How an outage is counted</h2>
      <p>Neither utility gives an outage a lasting ID. Con Edison's numbers are slots that get reused every update. So ${config.siteName} follows outages by <strong>place</strong>: the same point on the map, update after update, is one outage. If it disappears and comes back within 45 minutes it's the same outage; after that it's a new one. PSEG Long Island does publish incident numbers, and we use them.</p>
      <p><strong>When power came back.</strong> We only know an outage was on the map in one update and gone in the next, so we take the midpoint. Updates come about every 15 minutes, so a length is accurate to roughly ±8 minutes.</p>
      <p><strong>Estimates.</strong> "Met the first estimate" means power was back (by the midpoint) no later than the first restoration time the utility posted. Across ${fmtN(H.n_etr)} outages that had one, that happened ${pct(H.etr_met)} of the time; the typical outage was fixed ${fmtDur(Math.abs(H.etr_margin))} ${H.etr_margin >= 0 ? 'before' : 'after'} its first estimate.</p>
      <p><strong>Odds on an outage page</strong> come from past outages that had already lasted as long as this one: of those, the share fixed within each extra amount of time. Once a crew is on site we use only outages measured from when a crew arrived.</p>
      <p><strong>Hotspots</strong> group outages into blocks of 0.0025° (about 250 m), ranked by the number of different days with an outage, so one long outage can't dominate.</p>
      <p><strong>Areas.</strong> Each outage is placed in community board, City Council, State Assembly, State Senate and Congressional districts using the boundaries Con Edison publishes with its map, and in towns using New York State's civil boundaries.</p>
      <p><strong>Clustered points.</strong> When several outages sit very close together the utility sometimes draws them as one marker. Those count toward live totals but not toward the outage history.</p>
    </section>
    <section class="card" id="demographics">
      <h2>Neighborhood data</h2>
      <p><strong>Census tracts</strong>: boundaries from the Census Bureau's TIGERweb (2020 tracts). Income, poverty, race and ethnicity, renting, housing units, building age and housing type come from the American Community Survey 5-year estimates for 2019–2023, which carry margins of error, especially for small tracts.</p>
      <p><strong>2024 presidential vote</strong> (NYC only): NYC Board of Elections results by election district, placed into the tract that contains each district's centre.</p>
      <p><strong>Weather</strong>: daily highs, lows, rain and wind gusts for Central Park from Open-Meteo, history and forecast.</p>
      <p>Rates divide outages by housing units, a stand-in for Con Edison customers. The models are ordinary least squares regressions on the log of each tract's rate (or each day's count). They show associations, not causes. Tracts in the Rockaways (PSEG Long Island) and Westchester tracts with no Con Edison outages, many of them served by NYSEG, are left out.</p>
    </section>
    <section class="card">
      <h2>Crew status</h2>
      <table class="tbl"><tbody>
        <tr><td><strong>Reported</strong></td><td>On the map, no crew yet (Con Edison code NEW, UNA or UNF).</td></tr>
        <tr><td><strong>Crew assigned</strong></td><td>A crew has the job (ASN).</td></tr>
        <tr><td><strong>On the way</strong></td><td>Dispatched (DSP).</td></tr>
        <tr><td><strong>On site</strong></td><td>Working on it (ARR).</td></tr>
      </tbody></table>
      <p class="small muted">Outages can skip steps on the map, especially short ones.</p>
    </section>
    <section class="card">
      <h2>What this can't tell you</h2>
      <p>It shows what the utility published, for the area around an address. It can't see your meter, a tripped breaker, or a building problem. If your lights are out and the map shows nothing, report it.</p>
      <p>Counts aren't per customer, so bigger areas tend to have more outages. Gas isn't covered: National Grid and Con Edison publish no gas outage map.</p>
    </section>
    <section class="card">
      <h2>Alerts and privacy</h2>
      <p>Alerts are by email only. No password: your browser keeps a private key to your list, and every email has a link back to it. We store your email, your places and your alert choices, and delete them all when you unsubscribe or press "Delete my alerts". We don't sell or share them. Emails are sent through Resend. Address searches are sent to NYC's GeoSearch or OpenStreetMap's Photon to find the location.</p>
    </section>
    <section class="card">
      <h2>Independent</h2>
      <p>${config.siteName} is not affiliated with Con Edison, PSEG Long Island or any government. To report an outage, contact your utility. In an emergency, call 911.</p>
    </section>
  </div></main>`;
  return layout({ title: 'About the data · powerback', description: 'How powerback tracks power outages from Con Edison and PSEG Long Island outage maps.', path: '/about', image: '/og/page/about.png', updatedAt: L.at, hero, body });
}
