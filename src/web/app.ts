import express, { type Request, type Response, type NextFunction } from 'express';
import { geocode } from '../lib/geocode.ts';
import { bust } from '../stats/stats.ts';
import { homePage } from './views/home.ts';
import { checkPage, outagePage } from './views/check.ts';
import { liveJson, livePage } from './views/live.ts';
import { hotspotsJson, hotspotsPage } from './views/hotspots.ts';
import { LAYERS, type LayerKey } from '../lib/districts.ts';
import { areaPage, areasIndex } from './views/area.ts';
import { districtCsv } from '../stats/stats.ts';
import watchApi, { confirmWatcher, unsubscribe } from '../alerts/api.ts';
import { confirmPage, unsubscribePage, watchPage } from './views/watch.ts';
import { aboutPage } from './views/about.ts';
import { insightsPage } from './views/insights.ts';
import { explorePage } from './views/explore.ts';
import { exploreGeometry, exploreMeta, exploreRows, type Geo } from '../stats/explore.ts';
import { config } from '../config.ts';
import { ogRoutes } from './ogroutes.ts';
import { REGION_PAGES, regionPage } from './views/region.ts';
import { llmsTxt } from './views/llms.ts';
import { RANGES, series } from '../stats/series.ts';
import { chartsPage } from './views/charts.ts';
import { forecastJson, forecastPage } from './views/forecast.ts';
import { DISTRICTS } from '../lib/districts.ts';
import { MODEL } from '../stats/forecast.ts';
import { layout } from './layout.ts';
import { html } from './html.ts';

type H = (req: Request, res: Response) => Promise<unknown>;
const route = (fn: H) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);
const page = (fn: (req: Request) => Promise<string | null>) => route(async (req, res) => {
  const out = await fn(req);
  if (out == null) return notFound(req, res);
  res.set('Cache-Control', process.env.NODE_ENV === 'production' ? 'public, max-age=30' : 'no-store').type('html').send(out);
});

function notFound(req: Request, res: Response) {
  res.status(404).type('html').send(layout({ title: 'Not found · powerback', path: req.path, noindex: true,
    hero: html`<h1>Not found</h1><p>That page doesn't exist. <a href="/">Check an address</a> instead.</p>`, body: html`<main></main>` }));
}

const sseClients = new Set<Response>();
export function broadcast(event: string, data: unknown) {
  for (const c of sseClients) c.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);
  app.use('/static', express.static('public', { maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0 }));

  app.get('/', page(() => homePage()));
  app.get('/check', page((req) => checkPage(req)));
  app.get('/outage/:id(\\d+)', page((req) => outagePage(Number(req.params.id))));

  app.get('/live', page((req) => livePage(req)));
  app.get('/api/live.json', route(async (req, res) => {
    const day = typeof req.query.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.day) ? req.query.day : undefined;
    res.set('Cache-Control', day ? 'public, max-age=3600' : 'public, max-age=30').json(await liveJson(day));
  }));

  app.get('/hotspots', page((req) => hotspotsPage(req)));
  app.get('/api/hotspots.json', route(async (req, res) => {
    const layer = LAYERS.find((l) => l.key === req.query.layer)?.key as LayerKey | undefined;
    const id = typeof req.query.id === 'string' ? req.query.id : undefined;
    res.set('Cache-Control', 'public, max-age=1800').json(await hotspotsJson(layer, id));
  }));

  const layerOf = (v: unknown) => LAYERS.find((l) => l.key === v)?.key as LayerKey | undefined;
  app.get('/areas', page((req) => areasIndex(layerOf(req.query.by) ?? 'cb')));
  app.get('/area/:layer/:id.csv', route(async (req, res) => {
    const layer = layerOf(req.params.layer);
    if (!layer) return notFound(req, res);
    res.type('text/csv').attachment(`outages-${layer}-${req.params.id}.csv`).send(await districtCsv(layer, req.params.id));
  }));
  app.get('/area/:layer/:id', page(async (req) => {
    const layer = layerOf(req.params.layer);
    return layer ? areaPage(layer, req.params.id) : null;
  }));

  app.get('/watch', page((req) => watchPage(req)));
  app.use('/api/watch', watchApi);
  app.get('/watch/confirm', route(async (req, res) => {
    const k = String(req.query.k ?? ''), ok = (await confirmWatcher(k, String(req.query.c ?? ''))) === 'ok';
    res.set('Cache-Control', 'no-store').type('html').send(confirmPage(ok, k));
  }));
  app.get('/watch/unsubscribe', (req, res) => res.set('Cache-Control', 'no-store').type('html').send(unsubscribePage(String(req.query.k ?? ''), null)));
  // Handles both the page's button and RFC 8058 one-click unsubscribe from mail clients.
  app.post('/watch/unsubscribe', express.urlencoded({ extended: false }), route(async (req, res) => {
    const done = await unsubscribe(String(req.query.k ?? ''));
    if (req.body?.['List-Unsubscribe'] === 'One-Click') return res.status(200).send('ok');
    res.set('Cache-Control', 'no-store').type('html').send(unsubscribePage(String(req.query.k ?? ''), done));
  }));
  app.get('/manifest.webmanifest', (_req, res) => res.type('application/manifest+json').json({
    name: 'powerback', short_name: 'powerback', start_url: '/', display: 'standalone', background_color: '#15171C', theme_color: '#15171C',
    icons: [{ src: '/static/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/static/icon.svg', sizes: 'any', type: 'image/svg+xml' }],
  }));

  app.get('/about', page(() => aboutPage()));
  app.get('/insights', page(() => insightsPage()));
  app.get('/explore', page((req) => explorePage(req)));
  const geoOf = (v: unknown): Geo => (v === 'cb' || v === 'council' ? v : 'tract');
  app.get('/api/explore.json', route(async (req, res) => {
    res.set('Cache-Control', 'public, max-age=900').json({ meta: exploreMeta(), rows: await exploreRows(geoOf(req.query.geo)) });
  }));
  app.get('/api/explore-geo.json', route(async (req, res) => {
    res.set('Cache-Control', 'public, max-age=86400').json(await exploreGeometry(geoOf(req.query.geo)));
  }));
  app.get('/charts', page((req) => chartsPage(req)));
  app.get('/forecast', page((req) => forecastPage(req)));
  app.get('/api/forecast.json', route(async (req, res) => { res.set('Cache-Control', 'public, max-age=300'); res.json(await forecastJson(typeof req.query.day === 'string' ? req.query.day : undefined, typeof req.query.asof === 'string' ? req.query.asof : undefined, req.query.reveal === '1')); }));
  const fcGeo = Object.fromEntries(MODEL.areas.keys.map((k) => { const [l, id] = k.split(':'); const d = DISTRICTS[l as 'cb' | 'town']?.find((x) => x.id === id); return [k, d?.encoded]; }).filter(([, e]) => e));
  app.get('/api/forecast-geo.json', route(async (_req, res) => { res.set('Cache-Control', 'public, max-age=86400'); res.json(fcGeo); }));
  app.get('/api/series.json', route(async (req, res) => {
    const range = typeof req.query.range === 'string' && req.query.range in RANGES ? req.query.range : '2d';
    res.set('Cache-Control', 'public, max-age=60').json(await series(range));
  }));
  app.get('/outages/:slug', page((req) => regionPage(req.params.slug)));
  app.get('/outages', (_req, res) => res.redirect(301, '/live'));
  ogRoutes(app);

  // Crawlers: everything public is open, including to AI answer engines; personal and API pages are not.
  app.get('/robots.txt', (_req, res) => res.type('text/plain').send(
    `User-agent: *\nAllow: /\nAllow: /api/live.json\nDisallow: /check\nDisallow: /watch/\nDisallow: /api/\n\nSitemap: ${config.siteUrl}/sitemap.xml\n`));
  app.get('/sitemap.xml', (_req, res) => {
    const today = new Date().toISOString().slice(0, 10);
    const u = (path: string, freq: string, pri: number) => ({ path, freq, pri });
    const urls = [u('/', 'always', 1), u('/live', 'always', 0.9), ...REGION_PAGES.map((r) => u(`/outages/${r.slug}`, 'always', 0.9)),
      u('/hotspots', 'daily', 0.8), u('/insights', 'daily', 0.8), u('/explore', 'weekly', 0.6), u('/charts', 'hourly', 0.7), u('/forecast', 'hourly', 0.8), u('/areas', 'daily', 0.6), u('/watch', 'monthly', 0.5), u('/about', 'monthly', 0.4),
      ...LAYERS.map((l) => u(`/areas?by=${l.key}`, 'daily', 0.4)),
      ...LAYERS.flatMap((l) => DISTRICTS[l.key].map((d) => u(`/area/${l.key}/${encodeURIComponent(d.id)}`, 'daily', 0.6)))];
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((x) =>
      `<url><loc>${config.siteUrl}${x.path.replace(/&/g, '&amp;')}</loc><lastmod>${today}</lastmod><changefreq>${x.freq}</changefreq><priority>${x.pri}</priority></url>`).join('')}</urlset>`);
  });
  app.get('/llms.txt', route(async (_req, res) => res.type('text/plain').send(await llmsTxt())));

  app.get('/api/geocode', route(async (req, res) => {
    const text = String(req.query.q ?? '').slice(0, 120);
    res.set('Cache-Control', 'public, max-age=3600').json({ results: text.length < 3 ? [] : await geocode(text) });
  }));

  app.get('/api/events', (req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    res.write(': hi\n\n');
    sseClients.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    req.on('close', () => { clearInterval(ping); sseClients.delete(res); });
  });

  app.get('/healthz', (_req, res) => res.json({ ok: true }));

  if (process.env.NODE_ENV !== 'production') {
    // Live reload while developing: the page reconnects and reloads when the server restarts.
    app.get('/__dev', (req, res) => { res.set({ 'Content-Type': 'text/event-stream' }); res.flushHeaders(); res.write(': dev\n\n'); req.on('close', () => {}); });
    app.get('/__dev/ping', (_req, res) => res.send('ok'));
  }

  app.use((req, res) => notFound(req, res));
  app.use((err: Error, req: Request, res: Response, _next: NextFunction) => {
    console.error('[web]', req.method, req.url, err);
    res.status(500).type('html').send(layout({ title: 'Something went wrong · powerback', path: req.path, noindex: true,
      hero: html`<h1>Something went wrong</h1><p>Try again in a minute.</p>`, body: html`<main></main>` }));
  });
  return app;
}

export function onUpdate() { bust(); broadcast('update', { at: new Date().toISOString() }); }
