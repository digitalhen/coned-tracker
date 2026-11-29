import { fmtDate, fmtDur } from '../../lib/time.ts';
import { live } from '../../stats/stats.ts';
import { expectedByDistrict, expectedOutages, incomeRegression, quintiles, repeatRisk, startHeatmap, survival, tractRows, VARS, weatherModel } from '../../stats/model.ts';
import { bars, hbars, heatmap, survivalChart } from '../charts.ts';
import { forecast } from '../../stats/forecast.ts';
import { forecastStrip } from './forecast.ts';
import { fmtN, html, pct, type Html } from '../html.ts';
import { findDistrict } from '../../lib/districts.ts';
import { layout } from '../layout.ts';
import { shareBar } from './parts.ts';
import { config } from '../../config.ts';

export function fmtVar(v: string, x: number | null | undefined): string {
  if (x == null || !Number.isFinite(x)) return '–';
  const f = VARS[v]?.fmt;
  if (f === 'money') return x >= 1000 ? `$${Math.round(x / 1000)}k` : `$${Math.round(x)}`;
  if (f === 'pct') return `${Math.round(x * 100)}%`;
  if (f === 'year') return String(Math.round(x));
  return fmtN(x);
}

const Q = ['Lowest fifth', 'Second fifth', 'Middle fifth', 'Fourth fifth', 'Highest fifth'];

async function quintileCard(v: string, title: string, note: Html | string): Promise<Html> {
  const qs = await quintiles(v);
  const max = Math.max(...qs.map((g) => g.rate));
  return html`<section class="card">
    <div class="head"><h2>${title}</h2><a class="small" href="/explore?x=${v}&y=rate">Explore →</a></div>
    ${hbars(qs.map((g, i) => ({ label: Q[i], sub: `${fmtVar(v, g.lo)} – ${fmtVar(v, g.hi)}`, v: g.rate, text: g.rate.toFixed(1), hi: g.rate === max })))}
    <table class="tbl compact"><thead><tr><th></th>${qs.map((_, i) => html`<th class="r">${i + 1}</th>`)}</tr></thead><tbody>
      <tr><td class="muted small">Typical length</td>${qs.map((g) => html`<td class="r">${fmtDur(g.med * 3600_000)}</td>`)}</tr>
      <tr><td class="muted small">Wait for a crew</td>${qs.map((g) => html`<td class="r">${fmtDur(g.arrive * 3600_000)}</td>`)}</tr>
      <tr><td class="muted small">Back by estimate</td>${qs.map((g) => html`<td class="r">${pct(g.etrMet)}</td>`)}</tr>
    </tbody></table>
    <p class="small muted">${note}</p>
  </section>`;
}

export function outlookStrip(fc: { day: string; tmax: number; expected: number; ratio: number }[], typical: number): Html {
  const level = (r: number) => (r >= 3 ? ['severe', 'Very high'] : r >= 1.6 ? ['high', 'High'] : r <= 0.75 ? ['low', 'Low'] : ['normal', 'Normal']);
  return html`<div class="outlook">${fc.slice(0, 7).map((f) => {
    const [cls, word] = level(f.ratio);
    return html`<div class="lvl-${cls}" title="Expect about ${Math.round(f.expected)} Con Edison outages to start (a typical day: ${Math.round(typical)})">
      <span class="d">${fmtDate(new Date(f.day + 'T12:00:00Z'), { weekday: 'short', day: 'numeric' })}</span>
      <span class="t">${Math.round(f.tmax)}°F</span><span class="num" style="font-size:18px">~${fmtN(f.expected)}</span><span class="r">${word}</span></div>`;
  })}</div>`;
}

export async function insightsPage(): Promise<string> {
  const [L, T, reg, W, heat, rep, surv, FC] = await Promise.all([live(), tractRows(), incomeRegression(), weatherModel(), startHeatmap(), repeatRisk(), survival(), forecast().catch(() => null)]);
  const sh = await quintiles('small_homes');
  const ratioHomes = sh[4].rate / sh[0].rate;
  const coef = (n: string) => reg.full.coef.find((c) => c.name === n)!;
  const inc = coef('income');
  const voteSig = Math.abs(reg.vote.full.beta) > 1.96 * reg.vote.full.se;
  const incSig = Math.abs(inc.beta) > 1.96 * inc.se;
  const incQ = await quintiles('income');
  const incTop = incQ.reduce((m, g, i) => (g.rate > incQ[m].rate ? i : m), 0);
  const pctChange = (b: number) => `${b >= 0 ? '+' : ''}${Math.round((Math.exp(b) - 1) * 100)}%`;

  const hero = html`<span class="kicker">Insights · ${fmtN(T.rows.reduce((s, r) => s + r.n, 0))} Con Edison outages in ${fmtN(T.rows.length)} census tracts since ${fmtDate(T.since, { month: 'short', day: 'numeric' })}</span>
    <h1 style="font-size:30px;margin-top:4px">Who loses power, and why</h1>
    <p>We matched every outage to its census tract and joined Census income, race, housing and 2024 vote data, plus daily weather. Here's what holds up.</p>`;

  const body = html`<main>
    <nav class="toc" aria-label="On this page"><a href="#housing">Housing</a><a href="#income">Income</a><a href="#vote">Vote</a><a href="#race">Race</a><a href="#weather">Heat</a><a href="#timing">Timing</a><a href="#repeat">Repeats</a><a href="/explore">Data explorer →</a></nav>

    <div class="grid cols-2">
      <div class="col">
        <section class="card" id="housing" style="border-left:4px solid var(--orange)">
          <span class="lbl">The biggest factor</span>
          <p class="finding">Neighborhoods of houses lose power about ${ratioHomes.toFixed(0)}× as often as neighborhoods of apartment buildings.</p>
          <p class="soft" style="font-size:14px">Tracts where most homes are one-family houses had ${sh[4].rate.toFixed(1)} outages per 1,000 homes; tracts of mostly apartment buildings had ${sh[0].rate.toFixed(1)}. Houses usually sit on overhead lines, exposed to trees, wind and heat. Dense apartment areas, Manhattan especially, run on Con Edison's underground network.</p>
          <a class="small" href="/explore?x=small_homes&y=rate">See it tract by tract →</a>
        </section>
        ${await quintileCard('small_homes', 'Outages per 1,000 homes, by share of one-family houses', 'Census tracts in Con Edison’s area split into five groups with equal numbers of homes.')}
      </div>
      <div class="col">
        <section class="card" id="income">
          <span class="lbl">Income</span>
          <p class="finding">${incSig ? (inc.beta > 0 ? 'Poorer neighborhoods don\u2019t get more outages. If anything, better-off ones get slightly more.' : 'Poorer neighborhoods get somewhat more outages, even after accounting for housing.') : 'Income doesn\u2019t predict outages once you account for the kind of housing.'}</p>
          <p class="soft" style="font-size:14px">The ${Q[incTop].toLowerCase()} of neighborhoods by income has the most outages per home. In a model with housing type, building age, density and borough, a one-standard-deviation rise in income goes with ${pctChange(inc.beta)} outages (±${Math.round(inc.se * 196)}%). Together those factors explain ${Math.round(reg.full.r2 * 100)}% of the differences between tracts; income alone explains ${Math.max(0, Math.round(reg.simple.r2 * 100))}%.</p>
          <p class="soft" style="font-size:14px">Response looks even too: across income groups the typical wait for a crew and the share fixed by Con Edison's estimate barely move.</p>
        </section>
        ${await quintileCard('income', 'Outages per 1,000 homes, by median household income', 'Five groups of tracts with equal numbers of homes, from lowest to highest median income (ACS 2019–2023).')}
      </div>
    </div>

    <div class="grid cols-2">
      <div class="col">
        <section class="card" id="vote">
          <span class="lbl">2024 vote (NYC)</span>
          <p class="finding">${voteSig ? 'Trump-voting neighborhoods have more outages, and only part of that is explained by housing.' : 'Trump-voting neighborhoods have more outages, because they\u2019re neighborhoods of houses.'}</p>
          <p class="soft" style="font-size:14px">On its own, a tract's Trump share predicts more outages (${pctChange(reg.vote.simple.beta)} per standard deviation). Add housing type, income, density and borough and the link ${voteSig ? 'shrinks' : 'disappears'} (${pctChange(reg.vote.full.beta)}, ±${Math.round(reg.vote.full.se * 196)}%). Staten Island, southern Brooklyn and eastern Queens vote more Republican and are full of houses on overhead lines.</p>
        </section>
        ${await quintileCard('trump', 'Outages per 1,000 homes, by Trump share of the 2024 vote', 'NYC only. Election districts assigned to census tracts; Westchester is excluded.')}
      </div>
      <div class="col" id="race">
        ${await quintileCard('black', 'Outages per 1,000 homes, by Black share of residents', 'Differences by race follow where each group’s housing is; see the explorer to compare within a borough.')}
        ${await quintileCard('renter', 'Outages per 1,000 homes, by share of homes rented', 'Renters mostly live in apartment buildings on the underground network, so they see fewer outages.')}
      </div>
    </div>

    <div class="grid cols-2" id="weather">
      <section class="card">
        <span class="lbl">Weather</span>
        <p class="finding">Heat drives the worst days. Above 90°F, outages climb steeply.</p>
        ${bars(W.bins.map((b) => ({ label: b.hi >= 200 ? `${b.lo}+` : b.lo === 0 ? `<${b.hi}` : `${b.lo}s`, n: Math.round(b.med), title: `${b.days} days` })))}
        <p class="small muted">Typical (median) Con Edison outages starting per day, by the day's high in Central Park. Very cold, stormy days are high too.</p>
        <p class="soft" style="font-size:14px">A model of each day's outages from temperature, overnight lows, rain, snow and wind explains ${Math.round(W.fit.r2 * 100)}% of day-to-day swings. With everything else typical, it expects about ${fmtN(W.hot.at80)} outages on an 80°F day, ${fmtN(W.hot.at90)} at 90°F and ${fmtN(W.hot.at95)} at 95°F with a warm night.</p>
      </section>
      <section class="card">
        <span class="lbl">Outage outlook</span>
        <h2>The next 7 days</h2>
        ${FC && FC.days.length ? forecastStrip(FC.days.slice(0, 7)) : ''}
        <p class="small muted">Expected Con Edison outages each day from the hourly forecast model (weather plus NYISO demand). <a href="/forecast">Full forecast, why and where →</a></p>
      </section>
    </div>

    <div class="grid cols-2" id="timing">
      <section class="card">
        <span class="lbl">Timing</span>
        <h2>When outages start</h2>
        ${heatmap(heat)}
        <p class="small muted">Con Edison outages by the hour they first appeared on the map. Darker is more. Most start between late morning and late evening; overnight is quiet.</p>
      </section>
      <section class="card">
        <span class="lbl">How long they last</span>
        <h2>Share still out after…</h2>
        ${survivalChart(surv.hours, surv.series)}
      </section>
    </div>

    ${await expectedCard()}

    <section class="card" id="repeat">
      <span class="lbl">Repeats</span>
      <p class="finding">Lightning strikes twice: after an outage, there's a ${pct(rep.d7)} chance of another on the same block within a week, and ${pct(rep.d30)} within a month.</p>
      <p class="small muted">From ${fmtN(rep.n)} outages, counting a new outage on the same ~250 m block starting at least 12 hours after power came back. Repeat outages are often the same equipment failing again. <a href="/hotspots">See the hotspots →</a></p>
    </section>

    <section class="card">${shareBar('/insights', `Neighborhoods of houses lose power ${ratioHomes.toFixed(0)}x as often as apartment neighborhoods in New York`)}</section>
    <section class="card soft-card">
      <h2>How to read this</h2>
      <p class="small soft">Each tract's rate is Con Edison outages since tracking began per 1,000 housing units (Census ACS 2019–2023), used as a stand-in for customers. Five groups split tracts so each holds the same number of homes. The model is an ordinary least squares regression on the log of each tract's rate. These are associations, not proof of cause, and the Census figures carry their own margins of error. PSEG Long Island areas are excluded until there's enough history. <a href="/about#method">Method</a> · <a href="/explore">Explore the data yourself</a></p>
    </section>
  </main>`;

  return layout({
    title: 'Who loses power in New York, and why · powerback',
    description: 'Power outages by neighborhood income, housing type, race and 2024 vote, plus the heat model and 7-day outage outlook.',
    path: '/insights', updatedAt: L.at, hero, body, image: '/og/insights.png', ogType: 'article',
    jsonld: [{ '@type': 'Article', headline: 'Who loses power in New York, and why', description: `Neighborhoods of houses lose power about ${ratioHomes.toFixed(0)}x as often as neighborhoods of apartments. Outages by income, race, housing and 2024 vote across ${T.rows.length} census tracts, plus the heat model.`, image: `${config.siteUrl}/og/insights.png`, dateModified: new Date().toISOString(), datePublished: '2026-11-28', author: { '@id': `${config.siteUrl}/#org` }, publisher: { '@id': `${config.siteUrl}/#org` }, mainEntityOfPage: `${config.siteUrl}/insights` },
      { '@type': 'Dataset', name: 'Power outages by census tract with ACS demographics', description: 'Con Edison outages per 1,000 housing units by census tract, joined to ACS 2019-2023 income, race, tenure, housing type and age, and NYC 2024 presidential vote.', url: `${config.siteUrl}/explore`, creator: { '@id': `${config.siteUrl}/#org` }, isAccessibleForFree: true, distribution: [{ '@type': 'DataDownload', encodingFormat: 'application/json', contentUrl: `${config.siteUrl}/api/explore.json?geo=tract` }] }],
  });
}

async function expectedCard(): Promise<Html> {
  const [E, X] = await Promise.all([expectedByDistrict('cb'), expectedOutages()]);
  const list = [...E].filter(([, v]) => v.expected >= 40).map(([id, v]) => ({ id, ...v, ratio: v.actual / v.expected }));
  list.sort((a, b) => b.ratio - a.ratio);
  const row = (x: typeof list[number]) => ({ label: findDistrict('cb', x.id)?.name ?? x.id, sub: findDistrict('cb', x.id)?.label, v: x.ratio, text: `${x.ratio.toFixed(1)}×` });
  return html`<section class="card" id="expected">
    <span class="lbl">Worse than their housing explains</span>
    <p class="finding">Some neighborhoods lose power far more often than places with the same kind of housing.</p>
    <p class="soft" style="font-size:14px">A model using only housing type, building age, density and borough explains ${Math.round(X.r2 * 100)}% of the differences between census tracts. Comparing each community board's real outage count with what that model expects points to places where the local grid may be weaker, or more exposed to trees and flooding.</p>
    <div class="grid cols-2">
      <div><h3 style="font-size:14px;margin-bottom:6px">Most above expected</h3>${hbars(list.slice(0, 8).map(row))}</div>
      <div><h3 style="font-size:14px;margin-bottom:6px">Most below expected</h3>${hbars(list.slice(-8).reverse().map(row), { color: 'var(--blue)' })}</div>
    </div>
    <p class="small muted">1.0× means as many outages as expected. Only boards with at least 40 expected outages are shown. Open any board's report card for its numbers.</p>
  </section>`;
}
