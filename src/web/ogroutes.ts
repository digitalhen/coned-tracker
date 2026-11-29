// /og/*.png: social preview cards for each kind of page, with live numbers.
import type { Express, Request, Response } from 'express';
import { findDistrict, LAYERS, type LayerKey } from '../lib/districts.ts';
import { fmtDate, fmtDur, fmtTime, fmtWhen } from '../lib/time.ts';
import { districtCard, episode, headline, hotspots, live, totals, UTILITY_NAME } from '../stats/stats.ts';
import { quintiles, tractRows } from '../stats/model.ts';
import { renderCard, type Card } from './og.ts';
import { fmtN } from './html.ts';
import { REGION_PAGES, regionSummary } from './views/region.ts';
import { crewWord } from './views/check.ts';

function send(res: Response, key: string, card: Card, ttl = 5 * 60_000) {
  res.set('Cache-Control', `public, max-age=${Math.round(ttl / 1000)}`).type('png').send(renderCard(key, card, ttl));
}

export function ogRoutes(app: Express) {
  const r = (path: string, fn: (req: Request) => Promise<{ key: string; card: Card; ttl?: number } | null>) =>
    app.get(path, async (req, res, next) => {
      try {
        const out = await fn(req);
        if (!out) return res.status(404).end();
        send(res, out.key, out.card, out.ttl);
      } catch (e) { next(e); }
    });

  r('/og/home.png', async () => {
    const L = await live();
    return { key: 'home', card: { kicker: `Right now · updated ${fmtTime(L.at)}`, title: 'Is your power out? Check your address against the outage maps.',
      big: fmtN(L.custOut), bigLabel: 'customers without power right now', lines: L.utilities.map((u) => `${u.name}: ${fmtN(u.cust_out)} out, ${fmtN(u.n_outages)} outages`), tone: L.custOut > 5000 ? 'alert' : 'normal' } };
  });
  r('/og/live.png', async () => {
    const L = await live();
    return { key: 'live', card: { kicker: `Live map · ${fmtTime(L.at)}`, title: 'Every power outage in NYC, Westchester and Long Island, live', big: fmtN(L.nOutages), bigLabel: 'outages on the map now', lines: [`${fmtN(L.custOut)} customers without power`] } };
  });
  r('/og/hotspots.png', async () => {
    const [h, T] = await Promise.all([hotspots(10), totals()]);
    const top = h[0];
    return { key: 'hot', ttl: 3600_000, card: { kicker: `Hotspots · since ${fmtDate(T.since)}`, title: 'Where the power keeps going out', big: `${top?.days ?? 0} days`,
      bigLabel: 'with an outage on the most-hit block', lines: [`${fmtN(T.n)} outages mapped to ~250 m blocks`] } };
  });
  r('/og/insights.png', async () => {
    const sh = await quintiles('small_homes');
    const x = sh[4].rate / sh[0].rate;
    return { key: 'insights', ttl: 3600_000, card: { kicker: 'Insights', title: 'Who loses power in New York, and why: housing, income, race, vote and heat', big: `${x.toFixed(0)}×`, bigLabel: 'more outages in neighborhoods of houses than of apartments' } };
  });
  r('/og/forecast.png', async () => {
    const { forecast } = await import('../stats/forecast.ts');
    const F = await forecast();
    const w = F.days.reduce((m, d) => (d.ratio > m.ratio ? d : m), F.days[0]);
    const name = w ? new Date(w.day + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' }) : '';
    return { key: 'forecast', ttl: 30 * 60_000, card: { kicker: 'Outage forecast', title: w && w.ratio >= 1.6 ? `${name} looks ${w.level === 'severe' ? 'bad' : 'busy'} for power outages` : 'Power outage forecast for the week ahead',
      big: w ? `~${fmtN(Math.round(w.expected / 10) * 10)}` : '–', bigLabel: w ? `Con Edison outages expected ${name}` : '', lines: ['From the weather and NYISO demand forecasts'] } };
  });
  r('/og/charts.png', async () => {
    const L = await live();
    return { key: 'charts', ttl: 30 * 60_000, card: { kicker: 'Charts', title: 'Power outages vs heat, storms and grid demand', big: fmtN(L.custOut), bigLabel: 'customers out right now', lines: ['Temperature · rain · wind · NYISO demand · NWS warnings'] } };
  });
  r('/og/explore.png', async () => {
    const T = await tractRows();
    return { key: 'explore', ttl: 3600_000, card: { kicker: 'Data explorer', title: 'Compare power outages with income, housing, race and the 2024 vote', big: fmtN(T.rows.length), bigLabel: 'census tracts to explore' } };
  });
  r('/og/page/:name.png', async (req) => {
    const titles: Record<string, [string, string]> = {
      watch: ['Email alerts', 'Get an email when the power goes out at the places you care about'],
      about: ['About the data', 'How powerback tracks power outages from the utilities’ own maps'],
      areas: ['Report cards', 'Power outages by community board, council district and town'],
    };
    const t = titles[req.params.name];
    if (!t) return null;
    const H = await headline();
    return { key: `page:${req.params.name}`, ttl: 3600_000, card: { kicker: t[0], title: t[1], lines: [`${fmtN(H.n)} outages tracked · typical outage ${fmtDur(H.med)}`] } };
  });
  r('/og/area/:layer/:id.png', async (req) => {
    const layer = LAYERS.find((l) => l.key === req.params.layer)?.key as LayerKey | undefined;
    const d = layer && findDistrict(layer, req.params.id);
    if (!layer || !d) return null;
    const C = await districtCard(layer, d.id);
    if (!C) return { key: `area:${layer}:${d.id}`, card: { kicker: d.label, title: d.name, lines: ['No outages recorded yet'] } };
    return { key: `area:${layer}:${d.id}`, ttl: 3600_000, card: { kicker: d.label, title: `Power outages in ${d.name}`, big: fmtN(C.row.n), bigLabel: `outages since ${fmtDate((await totals()).since)}`,
      lines: [`Typical outage: ${fmtDur(C.row.med)}`, `${ord(C.row.rank)} most outages of ${C.table}`, `${fmtN(C.row.long6)} lasted 6 hours or more`] } };
  });
  r('/og/outage/:id.png', async (req) => {
    const e = await episode(Number(req.params.id));
    if (!e) return null;
    const where = (e.cb ? findDistrict('cb', e.cb)?.name : e.town ? findDistrict('town', e.town)?.name : null) ?? e.region;
    const open = !e.ended_at;
    const dur = (open ? Date.now() : e.fin.getTime()) - e.first_seen.getTime();
    return { key: `outage:${e.id}:${e.last_dir}`, ttl: open ? 5 * 60_000 : 86400_000, card: {
      kicker: `${UTILITY_NAME[e.utility]} outage · ${where}`, tone: open ? 'alert' : 'good',
      title: open ? `Out since ${fmtWhen(e.first_seen)}` : `Power back after ${fmtDur(dur)}`,
      big: fmtN(e.cust_peak), bigLabel: 'customers affected',
      lines: open ? [crewWord(e.crew), e.etr_now ? `Estimate: ${fmtWhen(e.etr_now)}` : 'No estimate yet'] : [`${fmtDate(e.first_seen, { weekday: 'short', month: 'short', day: 'numeric' })}`] } };
  });
  r('/og/outages/:slug.png', async (req) => {
    const R = REGION_PAGES.find((x) => x.slug === req.params.slug);
    if (!R) return null;
    const S = await regionSummary(R);
    return { key: `region:${R.slug}`, card: { kicker: `${R.name} · ${fmtTime(S.at)}`, title: `Is there a power outage in ${R.name} right now?`, big: fmtN(S.out), bigLabel: `${S.utility} customers without power`,
      lines: [`${fmtN(S.outages)} outages on the map`, S.etr ? `Most back by ${fmtWhen(S.etr)}` : 'Typical outage here: ' + fmtDur(S.med)], tone: S.out > 2000 ? 'alert' : 'normal' } };
  });
}

function ord(n: number) { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }
