import zlib from 'node:zlib';
import { UA } from '../config.ts';

export class HttpError extends Error {
  constructor(public status: number, url: string) { super(`HTTP ${status} ${url}`); }
}

/** GET JSON, handling bodies that arrive gzipped without a Content-Encoding header. */
export async function getJson<T = any>(url: string, headers: Record<string, string> = {}, timeoutMs = 20_000): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Encoding': 'gzip', ...headers }, signal: ctl.signal });
    if (!res.ok) throw new HttpError(res.status, url);
    let buf = Buffer.from(await res.arrayBuffer());
    if (buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf);
    return JSON.parse(buf.toString('utf8')) as T;
  } finally {
    clearTimeout(timer);
  }
}

/** Run async jobs with a concurrency cap. */
export function limiter(n: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  return async function run<T>(fn: () => Promise<T>): Promise<T> {
    if (active >= n) await new Promise<void>((r) => queue.push(r));
    active++;
    try { return await fn(); } finally { active--; queue.shift()?.(); }
  };
}

export function parseEtr(v: unknown): Date | null {
  if (typeof v !== 'string' || !v || v.startsWith('ETR-')) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}
