// Modelling: who is affected (census tracts), what drives outages (weather), and what happens next (forecast, repeats).
import { q } from '../db.ts';
import { locate } from '../lib/districts.ts';
import { TRACTS, COUNTY_NAME, type Tract } from '../lib/tracts.ts';
import { cached, FIN } from './stats.ts';

// ---------- small linear algebra ----------

/** Ordinary least squares with classical standard errors. X rows include the intercept column. */
export function ols(X: number[][], y: number[], w?: number[]) {
  const n = X.length, k = X[0].length;
  const W = w ?? new Array(n).fill(1);
  const XtX = Array.from({ length: k }, () => new Array(k).fill(0));
  const Xty = new Array(k).fill(0);
  for (let i = 0; i < n; i++) for (let a = 0; a < k; a++) {
    Xty[a] += W[i] * X[i][a] * y[i];
    for (let b = 0; b < k; b++) XtX[a][b] += W[i] * X[i][a] * X[i][b];
  }
  const inv = invert(XtX);
  const beta = inv.map((r) => r.reduce((s, v, j) => s + v * Xty[j], 0));
  let sse = 0, sst = 0; const my = y.reduce((s, v, i) => s + W[i] * v, 0) / W.reduce((s, v) => s + v, 0);
  for (let i = 0; i < n; i++) { const f = X[i].reduce((s, v, j) => s + v * beta[j], 0); sse += W[i] * (y[i] - f) ** 2; sst += W[i] * (y[i] - my) ** 2; }
  const s2 = sse / Math.max(1, n - k);
  return { beta, se: inv.map((r, i) => Math.sqrt(Math.max(0, r[i] * s2))), r2: 1 - sse / sst, n, sd: Math.sqrt(s2) };
}

function invert(A: number[][]): number[][] {
  const n = A.length, M = A.map((r, i) => [...r, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c] || 1e-12;
    for (let j = 0; j < 2 * n; j++) M[c][j] /= d;
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c]; if (f) for (let j = 0; j < 2 * n; j++) M[r][j] -= f * M[c][j]; }
  }
  return M.map((r) => r.slice(n));
}

const median = (a: number[]) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / (a.length || 1);
const sd = (a: number[]) => { const m = mean(a); return Math.sqrt(mean(a.map((v) => (v - m) ** 2))); };

// ---------- tracts ----------

export type TractRow = Tract & {
  region: string; n: number; rate: number; custHours: number; med: number | null; long6: number; arrive: number | null; etrMet: number | null; days: number; density: number;
};

/** Tracts Con Edison serves (NYC except the Rockaways, plus Westchester), with outage measures since tracking began. */
export async function tractRows(): Promise<{ rows: TractRow[]; since: Date; days: number }> {
  return cached('model:tracts', 30 * 60_000, async () => {
    const eps = await q(`SELECT tract, extract(epoch FROM ${FIN} - first_seen)/3600 dur, extract(epoch FROM t_arrived - first_seen)/3600 arr,
        (${FIN} <= etr_first)::int met, etr_first IS NOT NULL has_etr, cust_peak, (first_seen AT TIME ZONE 'America/New_York')::date d, ended_at IS NOT NULL AND NOT censored done
      FROM pb_episodes WHERE utility='coned' AND tract IS NOT NULL`);
    const meta = (await q(`SELECT min(first_seen) since, count(DISTINCT (first_seen AT TIME ZONE 'America/New_York')::date)::int days FROM pb_episodes WHERE utility='coned'`))[0];
    const by = new Map<string, any[]>();
    for (const e of eps) (by.get(e.tract) ?? by.set(e.tract, []).get(e.tract)!).push(e);
    const rows: TractRow[] = [];
    for (const t of TRACTS) {
      if (!['005', '047', '061', '081', '085', '119'].includes(t.county)) continue;
      if (locate('cb', t.c)?.id === '414') continue; // the Rockaways are PSEG Long Island's
      if (!t.hu || t.hu < 100) continue;
      const list = by.get(t.id) ?? [];
      // Parts of northern Westchester are served by NYSEG, not Con Edison; a tract with no Con Edison outages there is probably one of them.
      if (t.county === '119' && list.length === 0) continue;
      const done = list.filter((e) => e.done);
      const durs = done.map((e) => e.dur);
      const arr = done.filter((e) => e.arr != null && e.arr >= 0).map((e) => e.arr);
      const withEtr = done.filter((e) => e.has_etr);
      rows.push({
        ...t, region: COUNTY_NAME[t.county], n: list.length, rate: (list.length / t.hu) * 1000,
        custHours: done.reduce((s, e) => s + e.cust_peak * e.dur, 0),
        med: durs.length >= 3 ? median(durs) : null, long6: done.filter((e) => e.dur > 6).length,
        arrive: arr.length >= 3 ? median(arr) : null, etrMet: withEtr.length >= 3 ? mean(withEtr.map((e) => e.met)) : null,
        days: new Set(list.map((e) => e.d)).size, density: t.land_km2 > 0 ? t.hu / t.land_km2 : 0,
      });
    }
    return { rows, since: meta.since, days: meta.days };
  });
}

export const VARS: Record<string, { label: string; fmt: 'money' | 'pct' | 'year' | 'num'; nycOnly?: boolean; desc: string }> = {
  income: { label: 'Median household income', fmt: 'money', desc: 'ACS 2019–2023' },
  poverty: { label: 'Share below the poverty line', fmt: 'pct', desc: 'ACS 2019–2023' },
  black: { label: 'Black share of residents', fmt: 'pct', desc: 'Non-Hispanic Black, ACS 2019–2023' },
  hispanic: { label: 'Hispanic share of residents', fmt: 'pct', desc: 'ACS 2019–2023' },
  white: { label: 'White share of residents', fmt: 'pct', desc: 'Non-Hispanic white, ACS 2019–2023' },
  asian: { label: 'Asian share of residents', fmt: 'pct', desc: 'Non-Hispanic Asian, ACS 2019–2023' },
  renter: { label: 'Share of homes rented', fmt: 'pct', desc: 'ACS 2019–2023' },
  small_homes: { label: 'Share of homes in 1-family houses', fmt: 'pct', desc: 'Detached or attached single-unit; a proxy for overhead power lines' },
  year_built: { label: 'Median year homes were built', fmt: 'year', desc: 'ACS 2019–2023' },
  density: { label: 'Homes per km²', fmt: 'num', desc: 'Housing units per square kilometre of land' },
  trump: { label: 'Trump share of 2024 vote', fmt: 'pct', nycOnly: true, desc: 'NYC Board of Elections, by election district' },
};
export const OUTCOMES: Record<string, { label: string; fmt: 'rate' | 'hours' | 'pct' | 'num'; desc: string }> = {
  rate: { label: 'Outages per 1,000 homes', fmt: 'rate', desc: 'Con Edison outages since tracking began, per 1,000 housing units' },
  med: { label: 'Typical outage length', fmt: 'hours', desc: 'Median hours until power was back' },
  arrive: { label: 'Typical wait for a crew', fmt: 'hours', desc: 'Median hours from first on the map to a crew on site' },
  etrMet: { label: 'Share back by the first estimate', fmt: 'pct', desc: 'Outages fixed by Con Edison’s first estimate' },
  custHoursPer: { label: 'Customer-hours out per home', fmt: 'num', desc: 'Customers out × hours, per housing unit' },
};

export function outcomeOf(r: TractRow, k: string): number | null {
  if (k === 'custHoursPer') return r.hu ? r.custHours / r.hu : null;
  return (r as any)[k] ?? null;
}

/** Splits tracts into five equal groups by housing units along `v`, and summarises each group. */
export async function quintiles(v: string) {
  const { rows } = await tractRows();
  const eligible = rows.filter((r) => (r as any)[v] != null && (!VARS[v]?.nycOnly || r.county !== '119'));
  eligible.sort((a, b) => (a as any)[v] - (b as any)[v]);
  const total = eligible.reduce((s, r) => s + r.hu, 0);
  const groups: TractRow[][] = [[], [], [], [], []];
  let acc = 0;
  for (const r of eligible) { groups[Math.min(4, Math.floor((acc / total) * 5))].push(r); acc += r.hu; }
  const eps = await episodeDurations();
  return groups.map((g, i) => {
    const ids = new Set(g.map((r) => r.id));
    const mine = eps.filter((e) => ids.has(e.tract));
    const durs = mine.map((e) => e.dur), arr = mine.filter((e) => e.arr != null && e.arr >= 0).map((e) => e.arr!);
    const etr = mine.filter((e) => e.has_etr);
    const hu = g.reduce((s, r) => s + r.hu, 0);
    return {
      q: i + 1, tracts: g.length, hu, lo: (g[0] as any)?.[v], hi: (g[g.length - 1] as any)?.[v],
      rate: (g.reduce((s, r) => s + r.n, 0) / hu) * 1000,
      med: median(durs), arrive: median(arr), etrMet: mean(etr.map((e) => e.met)),
      long6: mine.length ? mine.filter((e) => e.dur > 6).length / mine.length : 0,
      custHoursPer: g.reduce((s, r) => s + r.custHours, 0) / hu,
    };
  });
}

async function episodeDurations() {
  return cached('model:eps', 30 * 60_000, async () => q<{ tract: string; dur: number; arr: number | null; met: number; has_etr: boolean }>(
    `SELECT tract, extract(epoch FROM ${FIN} - first_seen)/3600 dur, extract(epoch FROM t_arrived - first_seen)/3600 arr,
      (${FIN} <= etr_first)::int met, etr_first IS NOT NULL has_etr
     FROM pb_episodes WHERE utility='coned' AND tract IS NOT NULL AND ended_at IS NOT NULL AND NOT censored`));
}

/** Does income still matter once housing type, age, density and borough are accounted for? */
export async function incomeRegression() {
  return cached('model:reg', 30 * 60_000, async () => {
    const { rows } = await tractRows();
    const R = rows.filter((r) => r.income && r.small_homes != null && r.year_built && r.density > 0 && r.hu >= 200);
    const z = (vals: number[]) => { const m = mean(vals), s = sd(vals) || 1; return vals.map((v) => (v - m) / s); };
    const inc = z(R.map((r) => Math.log(r.income!)));
    const sh = z(R.map((r) => r.small_homes!));
    const yb = z(R.map((r) => r.year_built!));
    const dn = z(R.map((r) => Math.log(r.density)));
    const regions = ['Bronx', 'Brooklyn', 'Queens', 'Staten Island', 'Westchester']; // Manhattan is the baseline
    const y = R.map((r) => Math.log(r.rate + 1));
    const simple = ols(R.map((_, i) => [1, inc[i]]), y);
    const full = ols(R.map((r, i) => [1, inc[i], sh[i], yb[i], dn[i], ...regions.map((g) => (r.region === g ? 1 : 0))]), y);
    const names = ['intercept', 'income', 'small_homes', 'year_built', 'density', ...regions];
    // NYC only: does the 2024 vote predict outages once housing is accounted for?
    const V = R.filter((r) => r.trump != null && r.county !== '119');
    const tz = z(V.map((r) => r.trump!)), vsh = z(V.map((r) => r.small_homes!)), vyb = z(V.map((r) => r.year_built!)), vdn = z(V.map((r) => Math.log(r.density))), vin = z(V.map((r) => Math.log(r.income!)));
    const vy = V.map((r) => Math.log(r.rate + 1));
    const vSimple = ols(V.map((_, i) => [1, tz[i]]), vy);
    const vFull = ols(V.map((r, i) => [1, tz[i], vin[i], vsh[i], vyb[i], vdn[i], ...regions.slice(0, 4).map((g) => (r.region === g ? 1 : 0))]), vy);
    return {
      n: R.length,
      vote: { n: V.length, simple: { beta: vSimple.beta[1], se: vSimple.se[1], r2: vSimple.r2 }, full: { beta: vFull.beta[1], se: vFull.se[1], r2: vFull.r2 } },
      simple: { income: simple.beta[1], se: simple.se[1], r2: simple.r2 },
      full: { r2: full.r2, coef: names.map((nm, i) => ({ name: nm, beta: full.beta[i], se: full.se[i] })) },
    };
  });
}

// ---------- weather ----------

export async function dailyWithWeather() {
  return cached('model:daily', 30 * 60_000, async () => q(`
    WITH d AS (SELECT (first_seen AT TIME ZONE 'America/New_York')::date AS day, count(*)::int n, sum(cust_peak)::int cust
               FROM pb_episodes WHERE utility='coned' AND NOT censored GROUP BY 1)
    SELECT w.day, coalesce(d.n, 0) n, coalesce(d.cust, 0) cust, w.tmax_f, w.tmin_f, w.precip_in, w.gust_mph, w.forecast,
      extract(isodow FROM w.day)::int dow
    FROM pb_weather w LEFT JOIN d ON d.day = w.day
    WHERE w.day >= (SELECT (min(first_seen) AT TIME ZONE 'America/New_York')::date + 1 FROM pb_episodes WHERE utility='coned')
    ORDER BY w.day`));
}

const HINGE = 85;
const feats = (r: any) => [1, r.tmax_f, Math.max(0, r.tmax_f - HINGE), Math.max(0, r.tmin_f - 70), Math.max(0, 45 - r.tmax_f), r.precip_in, r.precip_in * (r.tmax_f < 38 ? 1 : 0), r.gust_mph, r.dow >= 6 ? 1 : 0];

/** log(outages + 1) from the day's weather. Hot days push outages up sharply above ~85°F. */
export async function weatherModel() {
  return cached('model:weather', 30 * 60_000, async () => {
    const all = await dailyWithWeather();
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    const hist = all.filter((r) => !r.forecast && r.day < today && r.tmax_f != null && r.gust_mph != null);
    const fit = ols(hist.map(feats), hist.map((r) => Math.log(r.n + 1)));
    const predict = (r: any) => Math.exp(feats(r).reduce((s, v, i) => s + v * fit.beta[i], 0)) - 1;
    const typical = median(hist.map((r) => r.n));
    // Effect of a hot day: compare 95°F with 80°F, other things at their medians.
    const base = { tmin_f: 68, precip_in: 0, gust_mph: median(hist.map((r) => r.gust_mph)), dow: 3 };
    const at = (t: number, tmin = base.tmin_f) => predict({ ...base, tmax_f: t, tmin_f: tmin });
    const forecast = all.filter((r) => r.day >= today).map((r) => {
      const p = predict(r);
      return { day: r.day, tmax: r.tmax_f, tmin: r.tmin_f, precip: r.precip_in, gust: r.gust_mph, expected: p, ratio: p / Math.max(1, typical) };
    });
    // Fit check: share of days where the actual count fell within the model's 80% band.
    const z80 = 1.2816;
    const within = hist.filter((r) => Math.abs(Math.log(r.n + 1) - Math.log(predict(r) + 1)) <= z80 * fit.sd).length / hist.length;
    const bins = [[0, 50], [50, 60], [60, 70], [70, 80], [80, 85], [85, 90], [90, 95], [95, 200]].map(([lo, hi]) => {
      const d = hist.filter((r) => r.tmax_f >= lo && r.tmax_f < hi);
      return { lo, hi, days: d.length, med: median(d.map((r) => r.n)), mean: mean(d.map((r) => r.n)) };
    }).filter((b) => b.days);
    return { fit, typical, hot: { at80: at(80), at90: at(90), at95: at(95, 76), at100: at(100, 80) }, forecast, within, bins, days: hist.length, hist };
  });
}

// ---------- timing and repeats ----------

export async function startHeatmap() {
  return cached('model:heat', 60 * 60_000, async () => {
    const rows = await q(`SELECT extract(isodow FROM first_seen AT TIME ZONE 'America/New_York')::int dow,
      extract(hour FROM first_seen AT TIME ZONE 'America/New_York')::int hr, count(*)::int n
      FROM pb_episodes WHERE utility='coned' AND NOT censored GROUP BY 1, 2`);
    const m = Array.from({ length: 7 }, () => new Array(24).fill(0));
    for (const r of rows) m[r.dow - 1][r.hr] = r.n;
    return m;
  });
}

/** After an outage on a block, how likely is another on the same block within 7 and 30 days? */
export async function repeatRisk() {
  return cached('model:repeat', 60 * 60_000, async () => (await q(`
    WITH e AS (SELECT cell, first_seen, ${FIN} fin FROM pb_episodes WHERE utility='coned' AND ended_at IS NOT NULL AND NOT censored
               AND first_seen < (SELECT max(first_seen) FROM pb_episodes) - interval '30 days'),
    nx AS (SELECT e.cell, e.fin, (SELECT min(o.first_seen) FROM pb_episodes o WHERE o.cell = e.cell AND o.utility='coned' AND o.first_seen > e.fin + interval '12 hours') nxt FROM e)
    SELECT count(*)::int n, avg((nxt < fin + interval '7 days')::int) d7, avg((nxt < fin + interval '30 days')::int) d30 FROM nx`))[0]);
}

/** Survival: share of outages still out after each number of hours. */
export async function survival() {
  return cached('model:surv', 60 * 60_000, async () => {
    const rows = await q(`SELECT region, extract(epoch FROM ${FIN} - first_seen)/3600 d FROM pb_episodes WHERE utility='coned' AND ended_at IS NOT NULL AND NOT censored`);
    const hours = [0.5, 1, 2, 3, 4, 6, 8, 12, 24, 48];
    const groups = new Map<string, number[]>();
    for (const r of rows) (groups.get(r.region) ?? groups.set(r.region, []).get(r.region)!).push(r.d);
    groups.set('All', rows.map((r) => r.d));
    return { hours, series: [...groups].filter(([g, d]) => d.length > 500 && g !== 'Other').map(([g, d]) => ({ g, n: d.length, still: hours.map((h) => d.filter((x) => x > h).length / d.length) })) };
  });
}

/**
 * Expected outages for each tract from its housing alone (share of houses, building age, density, borough),
 * so places that do worse than their housing explains stand out. Income is left out on purpose.
 */
export async function expectedOutages() {
  return cached('model:expected', 30 * 60_000, async () => {
    const { rows } = await tractRows();
    const R = rows.filter((r) => r.small_homes != null && r.year_built && r.density > 0);
    const m = (a: number[]) => mean(a), s = (a: number[]) => sd(a) || 1;
    const cols = [R.map((r) => r.small_homes!), R.map((r) => r.year_built!), R.map((r) => Math.log(r.density))];
    const mu = cols.map(m), sg = cols.map(s);
    const regions = ['Bronx', 'Brooklyn', 'Queens', 'Staten Island', 'Westchester'];
    const feat = (r: TractRow) => [1, (r.small_homes! - mu[0]) / sg[0], (r.year_built! - mu[1]) / sg[1], (Math.log(r.density) - mu[2]) / sg[2], ...regions.map((g) => (r.region === g ? 1 : 0))];
    const fit = ols(R.map(feat), R.map((r) => Math.log(r.rate + 1)));
    // Log-scale fits underestimate the mean; scale so expected and actual totals match.
    const raw = R.map((r) => ({ r, e: Math.max(0, Math.exp(feat(r).reduce((a, v, i) => a + v * fit.beta[i], 0)) - 1) * r.hu / 1000 }));
    const k = R.reduce((a, r) => a + r.n, 0) / raw.reduce((a, x) => a + x.e, 0);
    const byTract = new Map(raw.map((x) => [x.r.id, { actual: x.r.n, expected: x.e * k, hu: x.r.hu }]));
    return { byTract, r2: fit.r2 };
  });
}

/** Expected vs actual outages rolled up to a district layer. */
export async function expectedByDistrict(layer: 'cb' | 'council' | 'town' | 'assembly') {
  return cached(`model:exp:${layer}`, 30 * 60_000, async () => {
    const { byTract } = await expectedOutages();
    const { rows } = await tractRows();
    const out = new Map<string, { actual: number; expected: number; hu: number }>();
    for (const r of rows) {
      const e = byTract.get(r.id); if (!e) continue;
      const d = locate(layer, r.c)?.id; if (!d) continue;
      const a = out.get(d) ?? { actual: 0, expected: 0, hu: 0 };
      a.actual += e.actual; a.expected += e.expected; a.hu += e.hu; out.set(d, a);
    }
    return out;
  });
}
