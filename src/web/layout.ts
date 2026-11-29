import { config } from '../config.ts';
import { fmtTime } from '../lib/time.ts';
import { html, raw, type Html } from './html.ts';
import { v } from './assets.ts';

export const LOGO = raw(`<svg width="22" height="26" viewBox="0 0 22 26" aria-hidden="true"><path d="M11 1.5a8.5 8.5 0 0 0-5 15.4V20h10v-3.1A8.5 8.5 0 0 0 11 1.5z" fill="none" stroke="#F7D44C" stroke-width="1.8" stroke-linejoin="round"/><path d="M3.2 12.5a8.5 8.5 0 0 0 2.8 4.4V20h10v-3.1a8.5 8.5 0 0 0 2.8-4.4z" fill="#F7D44C"/><path d="M7.5 23h7M8.7 25.2h4.6" stroke="#F7D44C" stroke-width="1.8" stroke-linecap="round"/></svg>`);

const NAV = [
  { href: '/', label: 'Check', icon: '<circle cx="9" cy="9" r="6" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M14 14l4.5 4.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>' },
  { href: '/live', label: 'Live map', icon: '<path d="M2 5l5-2 6 2 5-2v12l-5 2-6-2-5 2z M7 3v12 M13 5v12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>' },
  { href: '/hotspots', label: 'Hotspots', icon: '<path d="M10 2c3 4 5 6 5 9a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3 0-5 1-8z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>' },
  { href: '/forecast', label: 'Forecast', icon: '<path d="M6 13a4 4 0 1 1 1-7.9A5 5 0 0 1 16.5 8 3.5 3.5 0 0 1 15 15H6.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/><path d="M9 15l-1.5 3M13 15l-1.5 3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>' },
  { href: '/charts', label: 'Charts', desktop: true, icon: '<path d="M2 15l4-5 4 3 4-7 4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>' },
  { href: '/insights', label: 'Insights', icon: '<path d="M3 17V9M8 17V4M13 17v-6M18 17V7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>' },
  { href: '/watch', label: 'Alerts', icon: '<path d="M5 14V9a5 5 0 0 1 10 0v5l1.5 2h-13z M8 18.5h4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/>' },
];

export type Page = {
  title: string;
  description?: string;
  path: string;
  updatedAt?: Date | null;
  stale?: boolean;
  hero?: Html;          // content inside the dark header band
  body: Html;
  scripts?: string[];
  maps?: boolean;
  charts?: boolean;
  noindex?: boolean;
  image?: string;       // social preview image path, e.g. /og/area/cb/311.png
  imageAlt?: string;
  ogType?: 'website' | 'article';
  canonical?: string;   // path (with query if it matters) when it differs from `path`
  jsonld?: object[];    // page-specific structured data
  crumbs?: { name: string; path: string }[];
};

const ORG = { '@type': 'Organization', '@id': `${config.siteUrl}/#org`, name: config.siteName, url: config.siteUrl + '/', logo: `${config.siteUrl}/static/icon-512.png`,
  description: 'Independent tracker of power outages in New York City, Westchester and Long Island, built from Con Edison and PSEG Long Island outage maps.' };
const SITE = { '@type': 'WebSite', '@id': `${config.siteUrl}/#site`, name: config.siteName, url: config.siteUrl + '/', publisher: { '@id': `${config.siteUrl}/#org` }, inLanguage: 'en-US',
  potentialAction: { '@type': 'SearchAction', target: { '@type': 'EntryPoint', urlTemplate: `${config.siteUrl}/check?q={address}` }, 'query-input': 'required name=address' } };

function ld(p: Page): string {
  const graph: object[] = [ORG, SITE, ...(p.jsonld ?? [])];
  if (p.crumbs?.length) graph.push({ '@type': 'BreadcrumbList', itemListElement: [{ name: 'Home', path: '/' }, ...p.crumbs].map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: config.siteUrl + c.path })) });
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c');
}

export function layout(p: Page): string {
  const active = (href: string) => (href === '/' ? p.path === '/' || p.path.startsWith('/check') : p.path.startsWith(href));
  const dev = process.env.NODE_ENV !== 'production';
  return '<!doctype html>' + html`<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${p.title}</title>
${p.description ? html`<meta name="description" content="${p.description}">` : ''}
<link rel="canonical" href="${config.siteUrl + (p.canonical ?? p.path)}">
<meta property="og:site_name" content="${config.siteName}">
<meta property="og:type" content="${p.ogType ?? 'website'}">
<meta property="og:url" content="${config.siteUrl + (p.canonical ?? p.path)}">
<meta property="og:title" content="${p.title}">
${p.description ? html`<meta property="og:description" content="${p.description}">` : ''}
<meta property="og:image" content="${config.siteUrl + (p.image ?? '/og/home.png')}">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${p.imageAlt ?? p.title}">
<meta property="og:locale" content="en_US">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${p.title}">
${p.description ? html`<meta name="twitter:description" content="${p.description}">` : ''}
<meta name="twitter:image" content="${config.siteUrl + (p.image ?? '/og/home.png')}">
<link rel="apple-touch-icon" href="/static/icon-192.png">
<script type="application/ld+json">${raw(ld(p))}</script>
${p.noindex ? raw('<meta name="robots" content="noindex">') : ''}
<meta name="theme-color" content="#15171C">
<link rel="icon" href="/static/icon.svg" type="image/svg+xml">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wdth,wght@75..100,400..700&display=swap" rel="stylesheet">
${p.maps ? raw('<link href="https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css" rel="stylesheet">') : ''}
${p.charts ? raw('<link href="https://cdn.jsdelivr.net/npm/uplot@1.6.30/dist/uPlot.min.css" rel="stylesheet">') : ''}
<link rel="stylesheet" href="/static/app.css?v=${v('app.css')}">
</head>
<body>
<header class="hdr">
  <div class="bar">
    <a class="brand" href="/" aria-label="${config.siteName} home">${LOGO}<span>power<b>back</b></span></a>
    <nav class="nav" aria-label="Main">${NAV.map((n) => html`<a href="${n.href}" ${active(n.href) ? raw('aria-current="page"') : ''}>${n.label}</a>`)}</nav>
    ${p.updatedAt ? html`<span class="livepill ${p.stale ? 'stale' : ''}" title="Time of the latest utility map update"><i></i>${p.stale ? 'DELAYED' : 'LIVE'} · ${fmtTime(p.updatedAt).toUpperCase()}</span>` : ''}
  </div>
  ${p.hero ? html`<div class="hero">${p.hero}</div>` : ''}
</header>
${p.body}
<footer>
  <nav aria-label="Footer"><a href="/live">Live map</a><a href="/hotspots">Hotspots</a><a href="/forecast">Forecast</a><a href="/charts">Charts</a><a href="/insights">Insights</a><a href="/explore">Data explorer</a><a href="/areas">All areas</a><a href="/watch">Alerts</a><a href="/about">About the data</a></nav>
  ${config.siteName} is independent and not affiliated with Con Edison or PSEG Long Island. Data comes from the utilities' public outage maps.
  To report an outage use <a href="https://www.coned.com/en/services-and-outages/report-track-service-issue/report-outage-status">Con Edison</a> (1-800-752-6633)
  or <a href="https://www.psegliny.com/outages">PSEG Long Island</a> (1-800-490-0075). Emergencies: 911.
</footer>
<nav class="tabbar" aria-label="Main">${NAV.filter((n) => !(n as { desktop?: boolean }).desktop).map((n) => html`<a href="${n.href}" ${active(n.href) ? raw('aria-current="page"') : ''}><svg viewBox="0 0 20 20" aria-hidden="true">${raw(n.icon)}</svg>${n.label}</a>`)}</nav>
${p.maps ? raw('<script src="https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js"></script>') : ''}
${p.charts ? raw('<script src="https://cdn.jsdelivr.net/npm/uplot@1.6.30/dist/uPlot.iife.min.js"></script>') : ''}
${p.charts ? html`<script src="/static/chart.js?v=${v('chart.js')}" defer></script>` : ''}
<script src="/static/app.js?v=${v('app.js')}" defer></script>
${(p.scripts ?? []).map((s) => html`<script src="${s}?v=${v(s.replace('/static/', ''))}" defer></script>`)}
${dev ? raw(`<script>(function(){var es=new EventSource('/__dev');es.onerror=function(){es.close();var t=setInterval(function(){fetch('/__dev/ping').then(function(r){if(r.ok){clearInterval(t);location.reload()}}).catch(function(){})},700)}})()</script>`) : ''}
</body>
</html>`.s;
}
