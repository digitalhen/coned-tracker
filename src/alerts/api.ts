// Watch API. No accounts: a browser keeps a random token; codes confirm phone numbers and emails.
import crypto from 'node:crypto';
import express, { type Request, type Response, type NextFunction } from 'express';
import { config } from '../config.ts';
import { one, q } from '../db.ts';
import { channels, DEFAULT_PREFS, sendEmail, sendSms, statusAt } from './alerts.ts';
import { live } from '../stats/stats.ts';

const r = express.Router();
r.use(express.json({ limit: '16kb' }));

type Req = Request & { watcher?: any };
const wrap = (fn: (req: Req, res: Response) => Promise<unknown>) => (req: Req, res: Response, next: NextFunction) => fn(req, res).catch(next);

// Simple per-IP throttle for endpoints that send texts or emails.
const hits = new Map<string, number[]>();
function throttle(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  list.push(now);
  hits.set(key, list);
  return list.length > max;
}

async function auth(req: Req, res: Response, next: NextFunction) {
  const token = String(req.get('x-watch-token') ?? '');
  if (!/^[a-f0-9]{48}$/.test(token)) return res.status(401).json({ error: 'no token' });
  req.watcher = await one('SELECT * FROM pb_watchers WHERE token=$1', [token]);
  if (!req.watcher) return res.status(401).json({ error: 'unknown token' });
  next();
}

r.get('/config', (_req, res) => res.json({ vapid: config.vapidPublic || null, push: channels.push(), sms: channels.sms(), email: channels.email() }));

r.post('/new', wrap(async (req, res) => {
  if (throttle(`new:${req.ip}`, 20, 3600_000)) return res.status(429).json({ error: 'Too many requests' });
  const token = crypto.randomBytes(24).toString('hex');
  await q('INSERT INTO pb_watchers (token, prefs) VALUES ($1,$2)', [token, JSON.stringify(DEFAULT_PREFS)]);
  res.json({ token });
}));

r.get('/', auth, wrap(async (req, res) => {
  const w = req.watcher;
  const places = await q('SELECT id, name, address, lat, lng FROM pb_places WHERE watcher_id=$1 ORDER BY id', [w.id]);
  const L = await live();
  res.json({
    prefs: { ...DEFAULT_PREFS, ...w.prefs }, quiet: w.quiet,
    push: !!w.push, phone: w.phone ? maskPhone(w.phone) : null, phoneOk: w.phone_ok, email: w.email, emailOk: w.email_ok,
    places: places.map((p) => {
      const s = statusAt([p.lat, p.lng], L);
      return { ...p, status: s.ep ? 'out' : s.near.length ? 'near' : 'clear', crew: s.crew, cust: s.cust, near: s.near.length, ep: s.ep };
    }),
    checkedAt: L.at,
  });
}));

r.post('/places', auth, wrap(async (req, res) => {
  const { name, address, lat, lng } = req.body ?? {};
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < 40.4 || lat > 41.5 || lng < -74.4 || lng > -71.7) return res.status(400).json({ error: 'That place is outside the area we track.' });
  const n = await one<{ n: number }>('SELECT count(*)::int n FROM pb_places WHERE watcher_id=$1', [req.watcher.id]);
  if ((n?.n ?? 0) >= 10) return res.status(400).json({ error: 'You can watch up to 10 places.' });
  const row = await one('INSERT INTO pb_places (watcher_id, name, address, lat, lng) VALUES ($1,$2,$3,$4,$5) RETURNING id',
    [req.watcher.id, String(name || 'Place').slice(0, 40), String(address || '').slice(0, 160), lat, lng]);
  res.json({ id: row.id });
}));

r.delete('/places/:id', auth, wrap(async (req, res) => {
  await q('DELETE FROM pb_places WHERE id=$1 AND watcher_id=$2', [Number(req.params.id), req.watcher.id]);
  res.json({ ok: true });
}));

r.put('/prefs', auth, wrap(async (req, res) => {
  const p = req.body?.prefs ?? {};
  const prefs = Object.fromEntries(Object.keys(DEFAULT_PREFS).map((k) => [k, !!p[k]]));
  await q('UPDATE pb_watchers SET prefs=$2, quiet=$3 WHERE id=$1', [req.watcher.id, JSON.stringify(prefs), req.body?.quiet !== false]);
  res.json({ ok: true });
}));

r.post('/push', auth, wrap(async (req, res) => {
  const sub = req.body?.subscription;
  if (sub && (typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint))) return res.status(400).json({ error: 'bad subscription' });
  await q('UPDATE pb_watchers SET push=$2 WHERE id=$1', [req.watcher.id, sub ? JSON.stringify(sub) : null]);
  res.json({ ok: true });
}));

function normPhone(s: string): string | null {
  const d = String(s).replace(/\D/g, '');
  if (d.length === 10) return `+1${d}`;
  if (d.length === 11 && d[0] === '1') return `+${d}`;
  return null;
}
function maskPhone(p: string) { return `(${p.slice(2, 5)}) •••-${p.slice(-4)}`; }
const code = () => String(crypto.randomInt(100000, 1000000));

r.post('/phone', auth, wrap(async (req, res) => {
  if (!channels.sms()) return res.status(503).json({ error: 'Text alerts aren’t switched on yet. Use browser notifications for now.' });
  const phone = normPhone(req.body?.phone ?? '');
  if (!phone) return res.status(400).json({ error: 'Enter a 10-digit US mobile number.' });
  if (throttle(`sms:${req.ip}`, 5, 3600_000) || throttle(`sms:${phone}`, 3, 3600_000)) return res.status(429).json({ error: 'Too many codes. Try again later.' });
  const c = code();
  await q('UPDATE pb_watchers SET phone=$2, phone_ok=false, phone_code=$3 WHERE id=$1', [req.watcher.id, phone, c]);
  await sendSms(phone, `${config.siteName} code: ${c}. Reply STOP to opt out.`);
  res.json({ ok: true });
}));

r.post('/phone/verify', auth, wrap(async (req, res) => {
  const w = req.watcher;
  if (!w.phone_code || String(req.body?.code ?? '') !== w.phone_code) return res.status(400).json({ error: 'That code doesn’t match.' });
  await q('UPDATE pb_watchers SET phone_ok=true, phone_code=NULL WHERE id=$1', [w.id]);
  res.json({ ok: true });
}));

r.post('/email', auth, wrap(async (req, res) => {
  if (!channels.email()) return res.status(503).json({ error: 'Email alerts aren’t switched on yet. Use browser notifications for now.' });
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (throttle(`em:${req.ip}`, 5, 3600_000)) return res.status(429).json({ error: 'Too many codes. Try again later.' });
  const c = code();
  await q('UPDATE pb_watchers SET email=$2, email_ok=false, email_code=$3 WHERE id=$1', [req.watcher.id, email, c]);
  await sendEmail(email, `Your ${config.siteName} code: ${c}`, `Your code is ${c}.\n\nIf you didn't ask for outage alerts, ignore this email.`);
  res.json({ ok: true });
}));

r.post('/email/verify', auth, wrap(async (req, res) => {
  const w = req.watcher;
  if (!w.email_code || String(req.body?.code ?? '') !== w.email_code) return res.status(400).json({ error: 'That code doesn’t match.' });
  await q('UPDATE pb_watchers SET email_ok=true, email_code=NULL WHERE id=$1', [w.id]);
  res.json({ ok: true });
}));

r.post('/channel/:ch/off', auth, wrap(async (req, res) => {
  const ch = req.params.ch;
  if (ch === 'phone') await q('UPDATE pb_watchers SET phone=NULL, phone_ok=false, phone_code=NULL WHERE id=$1', [req.watcher.id]);
  if (ch === 'email') await q('UPDATE pb_watchers SET email=NULL, email_ok=false, email_code=NULL WHERE id=$1', [req.watcher.id]);
  if (ch === 'push') await q('UPDATE pb_watchers SET push=NULL WHERE id=$1', [req.watcher.id]);
  res.json({ ok: true });
}));

r.post('/test', auth, wrap(async (req, res) => {
  if (throttle(`test:${req.watcher.id}`, 3, 600_000)) return res.status(429).json({ error: 'Try again in a few minutes.' });
  const { deliverTest } = await import('./test.ts');
  res.json(await deliverTest(req.watcher));
}));

// Delete everything about this browser's watcher.
r.delete('/', auth, wrap(async (req, res) => {
  await q('DELETE FROM pb_watchers WHERE id=$1', [req.watcher.id]);
  res.json({ ok: true });
}));

export default r;
