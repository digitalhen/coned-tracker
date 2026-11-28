// Watch API. Email is the only channel and the only identity: no passwords. A browser keeps the watcher's secret
// token; the same token is in every email's "manage" and "unsubscribe" links, so any device can get back in.
import crypto from 'node:crypto';
import express, { type Request, type Response, type NextFunction } from 'express';
import { config } from '../config.ts';
import { one, q } from '../db.ts';
import { DEFAULT_PREFS, statusAt } from './alerts.ts';
import { footerHtml, layoutEmail, mailReady, sendMail } from './mail.ts';
import { live } from '../stats/stats.ts';

const r = express.Router();
r.use(express.json({ limit: '16kb' }));

type Req = Request & { watcher?: any };
const wrap = (fn: (req: Req, res: Response) => Promise<unknown>) => (req: Req, res: Response, next: NextFunction) => fn(req, res).catch(next);

const hits = new Map<string, number[]>();
function throttle(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  list.push(now);
  hits.set(key, list);
  return list.length > max;
}

const newToken = () => crypto.randomBytes(24).toString('hex');
const validEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 200;
const validPlace = (p: any) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && p.lat > 40.4 && p.lat < 41.5 && p.lng > -74.4 && p.lng < -71.7;

export async function watcherByToken(token: string) {
  return /^[a-f0-9]{48}$/.test(token) ? one('SELECT * FROM pb_watchers WHERE token=$1', [token]) : undefined;
}

async function auth(req: Req, res: Response, next: NextFunction) {
  req.watcher = await watcherByToken(String(req.get('x-watch-token') ?? ''));
  if (!req.watcher) return res.status(401).json({ error: 'unknown token' });
  next();
}

export async function sendConfirm(w: { token: string; email: string; email_code: string }) {
  const link = `${config.siteUrl}/watch/confirm?k=${w.token}&c=${w.email_code}`;
  await sendMail({
    to: w.email, subject: `Confirm your outage alerts · ${config.siteName}`,
    text: `Confirm your email to start getting power outage alerts:\n${link}\n\nIf you didn't ask for this, ignore this email.`,
    html: layoutEmail({ preheader: 'One click to start your outage alerts.', title: 'Confirm your outage alerts',
      blocks: ['Click below to confirm this address. We’ll email you when an outage reaches a place you watch, when the crew moves, and when power is back.', 'If you didn’t ask for this, ignore this email and nothing will happen.'],
      button: { label: 'Confirm my email', url: link }, footer: `${config.siteName} · independent, not affiliated with Con Edison or PSEG Long Island.` }),
  });
}

async function sendManageLink(w: { token: string; email: string }) {
  const link = `${config.siteUrl}/watch?k=${w.token}`;
  await sendMail({
    to: w.email, subject: `Your outage alerts · ${config.siteName}`,
    text: `Here's the link to manage your outage alerts:\n${link}`,
    html: layoutEmail({ preheader: 'Your link to manage outage alerts.', title: 'Manage your outage alerts',
      blocks: ['Someone (hopefully you) asked to set up alerts for this address, which already has them. Use this link to add places or change what you hear about.'],
      button: { label: 'Manage my alerts', url: link }, footer: footerHtml(link, `${config.siteUrl}/watch/unsubscribe?k=${w.token}`) }),
  });
}

r.get('/config', (_req, res) => res.json({ email: mailReady() }));

/** Start alerts: an email plus (optionally) the first place. Sends a confirmation link. */
r.post('/subscribe', wrap(async (req, res) => {
  if (!mailReady()) return res.status(503).json({ error: 'Email alerts aren’t switched on yet.' });
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  if (!validEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (throttle(`sub:${req.ip}`, 8, 3600_000) || throttle(`sub:${email}`, 3, 3600_000)) return res.status(429).json({ error: 'Too many tries. Try again in an hour.' });
  const existing = await one('SELECT * FROM pb_watchers WHERE email=$1 ORDER BY email_ok DESC, id LIMIT 1', [email]);
  if (existing?.email_ok) {
    await sendManageLink(existing);
    return res.json({ status: 'exists' });
  }
  const w = existing ?? await one('INSERT INTO pb_watchers (token, email, prefs) VALUES ($1,$2,$3) RETURNING *', [newToken(), email, JSON.stringify(DEFAULT_PREFS)]);
  const code = crypto.randomBytes(12).toString('hex');
  await q('UPDATE pb_watchers SET email_code=$2 WHERE id=$1', [w.id, code]);
  const p = req.body?.place;
  if (validPlace(p)) {
    const n = await one<{ n: number }>('SELECT count(*)::int n FROM pb_places WHERE watcher_id=$1', [w.id]);
    if ((n?.n ?? 0) < 10) await q('INSERT INTO pb_places (watcher_id, name, address, lat, lng) VALUES ($1,$2,$3,$4,$5)', [w.id, String(p.name || 'Home').slice(0, 40), String(p.address || '').slice(0, 160), p.lat, p.lng]);
  }
  await sendConfirm({ token: w.token, email, email_code: code });
  res.json({ status: 'sent', token: w.token });
}));

r.post('/resend', auth, wrap(async (req, res) => {
  const w = req.watcher;
  if (!w.email || w.email_ok) return res.json({ ok: true });
  if (throttle(`resend:${w.id}`, 3, 3600_000)) return res.status(429).json({ error: 'Try again later.' });
  const code = w.email_code ?? crypto.randomBytes(12).toString('hex');
  await q('UPDATE pb_watchers SET email_code=$2 WHERE id=$1', [w.id, code]);
  await sendConfirm({ token: w.token, email: w.email, email_code: code });
  res.json({ ok: true });
}));

r.get('/', auth, wrap(async (req, res) => {
  const w = req.watcher;
  const places = await q('SELECT id, name, address, lat, lng FROM pb_places WHERE watcher_id=$1 ORDER BY id', [w.id]);
  const L = await live();
  res.json({
    email: w.email, emailOk: w.email_ok, prefs: { ...DEFAULT_PREFS, ...w.prefs },
    places: places.map((p) => {
      const s = statusAt([p.lat, p.lng], L);
      return { ...p, status: s.ep ? 'out' : s.near.length ? 'near' : 'clear', crew: s.crew, cust: s.cust, near: s.near.length, ep: s.ep };
    }),
    checkedAt: L.at,
  });
}));

r.post('/places', auth, wrap(async (req, res) => {
  const p = req.body ?? {};
  if (!validPlace(p)) return res.status(400).json({ error: 'That place is outside the area we track.' });
  const n = await one<{ n: number }>('SELECT count(*)::int n FROM pb_places WHERE watcher_id=$1', [req.watcher.id]);
  if ((n?.n ?? 0) >= 10) return res.status(400).json({ error: 'You can watch up to 10 places.' });
  const row = await one('INSERT INTO pb_places (watcher_id, name, address, lat, lng) VALUES ($1,$2,$3,$4,$5) RETURNING id',
    [req.watcher.id, String(p.name || 'Place').slice(0, 40), String(p.address || '').slice(0, 160), p.lat, p.lng]);
  res.json({ id: row.id });
}));

r.delete('/places/:id', auth, wrap(async (req, res) => {
  await q('DELETE FROM pb_places WHERE id=$1 AND watcher_id=$2', [Number(req.params.id), req.watcher.id]);
  res.json({ ok: true });
}));

r.put('/prefs', auth, wrap(async (req, res) => {
  const p = req.body?.prefs ?? {};
  const prefs = Object.fromEntries(Object.keys(DEFAULT_PREFS).map((k) => [k, !!p[k]]));
  await q('UPDATE pb_watchers SET prefs=$2 WHERE id=$1', [req.watcher.id, JSON.stringify(prefs)]);
  res.json({ ok: true });
}));

r.post('/test', auth, wrap(async (req, res) => {
  const w = req.watcher;
  if (!w.email_ok) return res.status(400).json({ error: 'Confirm your email first.' });
  if (throttle(`test:${w.id}`, 3, 600_000)) return res.status(429).json({ error: 'Try again in a few minutes.' });
  const manage = `${config.siteUrl}/watch?k=${w.token}`, unsub = `${config.siteUrl}/watch/unsubscribe?k=${w.token}`;
  await sendMail({
    to: w.email, subject: `Test alert · ${config.siteName}`, unsubscribe: unsub,
    text: `This is a test. Real alerts look like this: "Home: A crew is now on site. Estimate 6:00 pm."\n\nManage: ${manage}`,
    html: layoutEmail({ preheader: 'A test of your outage alerts.', title: 'Test alert', blocks: ['This is a test. A real alert reads like: “Home: A crew is now on site. Estimate 6:00 pm. Outages at this stage are usually fixed in about 1 h 35 m.”'],
      button: { label: 'Manage my alerts', url: manage }, footer: footerHtml(manage, unsub) }),
  });
  res.json({ ok: true });
}));

r.delete('/', auth, wrap(async (req, res) => {
  await q('DELETE FROM pb_watchers WHERE id=$1', [req.watcher.id]);
  res.json({ ok: true });
}));

export default r;

// Page routes for links in emails.
export async function confirmWatcher(token: string, code: string): Promise<'ok' | 'bad'> {
  const w = await watcherByToken(token);
  if (!w) return 'bad';
  if (w.email_ok) return 'ok';
  if (!w.email_code || w.email_code !== code) return 'bad';
  await q('UPDATE pb_watchers SET email_ok=true, email_code=NULL WHERE id=$1', [w.id]);
  // Baseline every place now so the first alert is a real change.
  await q(`UPDATE pb_places SET state='{}' WHERE watcher_id=$1`, [w.id]);
  return 'ok';
}

export async function unsubscribe(token: string): Promise<boolean> {
  const w = await watcherByToken(token);
  if (!w) return false;
  await q('DELETE FROM pb_watchers WHERE id=$1', [w.id]);
  return true;
}
