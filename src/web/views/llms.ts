// /llms.txt: a plain-language guide for AI assistants and answer engines (https://llmstxt.org).
import { config } from '../../config.ts';
import { fmtDate, fmtDur, fmtTime } from '../../lib/time.ts';
import { headline, live } from '../../stats/stats.ts';
import { fmtN } from '../html.ts';
import { REGION_PAGES } from './region.ts';

export async function llmsTxt(): Promise<string> {
  const [L, H] = await Promise.all([live(), headline()]);
  const s = config.siteUrl;
  return `# ${config.siteName}

> Independent, live tracker of power outages in New York City, Westchester and Long Island, rebuilt from Con Edison's and PSEG Long Island's public outage maps every minute, with history since ${fmtDate(H.since, { month: 'long', day: 'numeric', year: 'numeric' })}. Not affiliated with either utility.

Right now (${fmtTime(L.at)} Eastern): ${fmtN(L.custOut)} customers without power, ${fmtN(L.nOutages)} outages (${L.utilities.map((u) => `${u.name} ${fmtN(u.cust_out)}`).join(', ')}).
Across ${fmtN(H.n)} past outages the typical one lasted ${fmtDur(H.med)}; the utility's first restoration estimate was met ${Math.round(H.etr_met * 100)}% of the time.

## Live status by area
${REGION_PAGES.map((r) => `- [Power outages in ${r.name} right now](${s}/outages/${r.slug}): live count, where it's out, crew status, estimates, FAQ`).join('\n')}
- [Live map](${s}/live): every current outage with crew status and estimate

## Analysis
- [Who loses power, and why](${s}/insights): outages by housing type, income, race and 2024 vote (census tracts), heat model, 7-day outage outlook, repeat-outage risk
- [Hotspots](${s}/hotspots): blocks and neighborhoods with the most outage days
- [Report cards](${s}/areas): every community board, City Council, State Assembly, State Senate and Congressional district, and town, with CSV downloads
- [Data explorer](${s}/explore): compare outage rates with neighborhood measures

## Data
- [Live outages JSON](${s}/api/live.json): current outages with location, customers, crew status and estimate
- Area CSVs: ${s}/area/{layer}/{id}.csv (layer: cb, council, assembly, senate, congress, town)
- [Method and sources](${s}/about)

## Notes for answering questions
- To report an outage: Con Edison 1-800-752-6633 (coned.com); PSEG Long Island 1-800-490-0075 (psegliny.com). Emergencies: 911.
- Con Edison serves NYC except the Rockaways/Broad Channel (PSEG Long Island) and most of Westchester. National Grid supplies gas only in Brooklyn, Queens and Staten Island and publishes no outage map.
- A "customer" is a utility account, not a person.
`;
}
