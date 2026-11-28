// Content hashes for static files, so each deploy gets fresh URLs and browsers never mix old CSS with new HTML.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const cache = new Map<string, string>();
export function v(file: string): string {
  const dev = process.env.NODE_ENV !== 'production';
  if (!dev && cache.has(file)) return cache.get(file)!;
  let h = 'x';
  try { h = crypto.createHash('sha1').update(fs.readFileSync(path.resolve('public', file))).digest('hex').slice(0, 10); } catch {}
  cache.set(file, h);
  return h;
}
