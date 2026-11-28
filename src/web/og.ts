// Social preview images (1200×630 PNG): an SVG card rendered with resvg, cached for a few minutes.
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { config } from '../config.ts';
import { esc } from './html.ts';

const FONTS = ['400', '600', '700'].map((w) => path.resolve(`data/fonts/InstrumentSans-${w}.ttf`));
const cache = new Map<string, { at: number; png: Buffer }>();

export type Card = {
  kicker: string;
  title: string;
  big?: string;          // a large figure, in brand yellow
  bigLabel?: string;
  lines?: string[];      // up to three short facts
  tone?: 'normal' | 'alert' | 'good';
};

/** Greedy word wrap using an average glyph width for Instrument Sans. */
function wrap(text: string, size: number, maxWidth: number, maxLines: number): string[] {
  const avg = size * 0.53;
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (next.length * avg > maxWidth && cur) { lines.push(cur); cur = w; } else cur = next;
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = kept[maxLines - 1].replace(/\s*\S*$/, '') + '…';
    return kept;
  }
  return lines;
}

function svg(c: Card): string {
  const host = config.siteUrl.replace(/^https?:\/\//, '');
  const accent = c.tone === 'alert' ? '#F08A4B' : c.tone === 'good' ? '#5BC489' : '#F7D44C';
  const hasBig = !!c.big;
  const titleSize = hasBig ? 52 : 68;
  const titleLines = wrap(c.title, titleSize, hasBig ? 640 : 1060, hasBig ? 4 : 3);
  const titleY = 230;
  const title = titleLines.map((l, i) => `<text x="72" y="${titleY + i * titleSize * 1.12}" font-size="${titleSize}" font-weight="700" fill="#F6F4EF" letter-spacing="-1">${esc(l)}</text>`).join('');
  const linesY = titleY + titleLines.length * titleSize * 1.12 + 28;
  const facts = (c.lines ?? []).slice(0, 3).map((l, i) => `<text x="72" y="${linesY + i * 40}" font-size="28" font-weight="400" fill="#C9CDD6">${esc(l)}</text>`).join('');
  const big = hasBig ? `
    <rect x="770" y="168" width="358" height="330" rx="22" fill="#22252C" stroke="#3A3E48"/>
    <text x="949" y="${c.big!.length > 6 ? 345 : 360}" text-anchor="middle" font-size="${c.big!.length > 7 ? 74 : c.big!.length > 5 ? 96 : 124}" font-weight="700" fill="${accent}" letter-spacing="-3">${esc(c.big!)}</text>
    ${wrap(c.bigLabel ?? '', 26, 300, 3).map((l, i) => `<text x="949" y="${410 + i * 32}" text-anchor="middle" font-size="26" fill="#C9CDD6">${esc(l)}</text>`).join('')}` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" font-family="Instrument Sans">
  <rect width="1200" height="630" fill="#15171C"/>
  <rect x="0" y="618" width="1200" height="12" fill="${accent}"/>
  <g transform="translate(72 58) scale(1.7)">
    <path d="M11 1.5a8.5 8.5 0 0 0-5 15.4V20h10v-3.1A8.5 8.5 0 0 0 11 1.5z" fill="none" stroke="#F7D44C" stroke-width="1.8" stroke-linejoin="round"/>
    <path d="M3.2 12.5a8.5 8.5 0 0 0 2.8 4.4V20h10v-3.1a8.5 8.5 0 0 0 2.8-4.4z" fill="#F7D44C"/>
    <path d="M7.5 23h7M8.7 25.2h4.6" stroke="#F7D44C" stroke-width="1.8" stroke-linecap="round"/>
  </g>
  <text x="122" y="96" font-size="40" font-weight="700" fill="#F6F4EF" letter-spacing="-1">power<tspan fill="#F7D44C">back</tspan></text>
  <text x="1128" y="94" text-anchor="end" font-size="24" fill="#9AA0AB">${esc(host)}</text>
  <text x="72" y="160" font-size="22" font-weight="600" fill="#9AA0AB" letter-spacing="2.5">${esc(c.kicker.toUpperCase())}</text>
  ${title}${facts}${big}
  <text x="72" y="584" font-size="22" fill="#7A808C">Live outages and history for NYC, Westchester and Long Island · independent</text>
</svg>`;
}

export function renderCard(key: string, c: Card, ttlMs = 5 * 60_000): Buffer {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.png;
  const png = new Resvg(svg(c), { font: { fontFiles: FONTS, loadSystemFonts: false, defaultFontFamily: 'Instrument Sans' }, fitTo: { mode: 'width', value: 1200 } }).render().asPng();
  if (cache.size > 2000) cache.clear();
  cache.set(key, { at: Date.now(), png });
  return png;
}
