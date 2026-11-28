// Tiny server-side templating: html`` escapes everything interpolated unless it is already html.
export class Html { constructor(public s: string) {} toString() { return this.s; } }

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

function render(v: unknown): string {
  if (v == null || v === false) return '';
  if (v instanceof Html) return v.s;
  if (Array.isArray(v)) return v.map(render).join('');
  return esc(v);
}

export function html(strings: TemplateStringsArray, ...vals: unknown[]): Html {
  let out = strings[0];
  for (let i = 0; i < vals.length; i++) out += render(vals[i]) + strings[i + 1];
  return new Html(out);
}
export const raw = (s: string) => new Html(s);

export const fmtN = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '–' : Math.round(n).toLocaleString('en-US'));
export const pct = (x: number, digits = 0) => `${(x * 100).toFixed(digits)}%`;
export const plural = (n: number, one: string, many = one + 's') => `${fmtN(n)} ${n === 1 ? one : many}`;
