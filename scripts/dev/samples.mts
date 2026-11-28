// Sends sample emails (confirmation + alerts) built by the production code.
import { pool, q } from '../../src/db.ts';
import { alertEmail, diff } from '../../src/alerts/alerts.ts';
import { sendConfirm } from '../../src/alerts/api.ts';
import { sendMail } from '../../src/alerts/mail.ts';
const to = process.argv[2];
const ep = (await q(`SELECT id, cust_now, etr_now, first_seen, crew FROM pb_episodes WHERE ended_at IS NULL AND missing_since IS NULL AND utility='coned' ORDER BY cust_now DESC LIMIT 1`))[0];
const token = '0'.repeat(48);
const placeUrl = `/check?lat=40.89204&lng=-73.90242&label=${encodeURIComponent('Example block, Riverdale, Bronx')}`;
const base = { ep: ep.id, crew: 'DSP', etr: ep.etr_now?.toISOString() ?? null, cust: ep.cust_now, since: ep.first_seen.toISOString(), near: [], storm: false, util: 'coned' };
// 1. Confirmation
await sendConfirm({ token, email: to, email_code: 'sample' });
// 2. Outage starts
const started = await diff("Mom's place", { ep: null, near: [], storm: false } as any, base, placeUrl);
await sendMail(alertEmail({ token, email: to }, started.map((e) => ({ ...e, place: "Mom's place" }))));
// 3. Crew on site + estimate moved, then power back at another place (one email)
const crew = await diff("Mom's place", { ...base, etr: new Date(Date.now() + 3600_000).toISOString() }, { ...base, crew: 'ARR', etr: new Date(Date.now() + 3 * 3600_000).toISOString() }, placeUrl);
const back = await diff('Home', { ...base, since: new Date(Date.now() - 2 * 3600_000 - 5 * 60_000).toISOString() }, { ...base, ep: null, crew: null, etr: null }, placeUrl);
await sendMail(alertEmail({ token, email: to }, [...back.map((e) => ({ ...e, place: 'Home' })), ...crew.map((e) => ({ ...e, place: "Mom's place" }))]));
console.log('sent 3 samples:', started.length, crew.length + back.length, 'events');
await pool.end();
