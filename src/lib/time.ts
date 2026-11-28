// New York time helpers. The server may run in UTC; everything shown is Eastern.
export const TZ = 'America/New_York';

function offsetMinutes(d: Date): number {
  const s = d.toLocaleString('en-US', { timeZone: TZ, timeZoneName: 'longOffset' });
  const m = s.match(/GMT([+-])(\d{2}):?(\d{2})?/);
  if (!m) return -300;
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0));
}

/** Parts of a date as seen in New York. */
export function nyParts(d: Date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute, wd: p.weekday as string };
}

/** A wall-clock time in New York → Date. */
export function nyDate(y: number, m: number, d: number, h = 0, min = 0): Date {
  const guess = new Date(Date.UTC(y, m - 1, d, h, min));
  const off = offsetMinutes(guess);
  const t = new Date(guess.getTime() - off * 60_000);
  const off2 = offsetMinutes(t);
  return off2 === off ? t : new Date(guess.getTime() - off2 * 60_000);
}

export function nyDayKey(d: Date): string {
  const p = nyParts(d);
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}

/** "Today by 8:00PM" / "Tomorrow by 4:00AM", relative to a reference time. */
export function parseRelativeEtr(s: unknown, ref: Date): Date | null {
  if (typeof s !== 'string') return null;
  const m = s.match(/(today|tomorrow)\s+by\s+(\d{1,2}):(\d{2})\s*(am|pm)/i);
  if (!m) return null;
  let h = Number(m[2]) % 12;
  if (m[4].toLowerCase() === 'pm') h += 12;
  const p = nyParts(ref);
  const base = nyDate(p.y, p.m, p.d, h, Number(m[3]));
  return m[1].toLowerCase() === 'tomorrow' ? new Date(base.getTime() + 86_400_000) : base;
}

export function fmtTime(d: Date | null | undefined): string {
  if (!d) return '';
  return d.toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).replace(' AM', ' am').replace(' PM', ' pm');
}

export function fmtDate(d: Date, opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }): string {
  return d.toLocaleDateString('en-US', { timeZone: TZ, ...opts });
}

export function fmtWhen(d: Date | null | undefined, now = new Date()): string {
  if (!d) return '';
  const same = nyDayKey(d) === nyDayKey(now);
  const tomorrow = nyDayKey(d) === nyDayKey(new Date(now.getTime() + 86_400_000));
  const yest = nyDayKey(d) === nyDayKey(new Date(now.getTime() - 86_400_000));
  const day = same ? 'today' : tomorrow ? 'tomorrow' : yest ? 'yesterday' : fmtDate(d, { weekday: 'short', month: 'short', day: 'numeric' });
  return `${fmtTime(d)} ${day}`;
}

export function fmtDur(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const mins = Math.round(ms / 60_000);
  if (mins < 60) return `${mins} m`;
  const h = Math.floor(mins / 60), m = mins % 60;
  if (h >= 48) return `${Math.round(h / 24)} days`;
  return m ? `${h} h ${String(m).padStart(2, '0')} m` : `${h} h`;
}
