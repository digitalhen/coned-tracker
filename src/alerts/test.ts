import webpush from 'web-push';
import { config } from '../config.ts';
import { channels, sendEmail, sendSms } from './alerts.ts';

/** Send a test message on every channel this watcher has turned on. */
export async function deliverTest(w: any) {
  const out: Record<string, string> = {};
  const text = `${config.siteName}: test alert. This is what an outage alert will look like.`;
  if (w.push && channels.push()) {
    webpush.setVapidDetails(config.vapidSubject, config.vapidPublic, config.vapidPrivate);
    try { await webpush.sendNotification(w.push, JSON.stringify({ title: config.siteName, body: 'Test alert. This is what an outage alert will look like.', url: `${config.siteUrl}/watch` })); out.push = 'sent'; }
    catch (e) { out.push = `failed: ${(e as Error).message}`; }
  }
  if (w.phone_ok && channels.sms()) { try { await sendSms(w.phone, text); out.sms = 'sent'; } catch (e) { out.sms = `failed: ${(e as Error).message}`; } }
  if (w.email_ok && channels.email()) { try { await sendEmail(w.email, `Test alert · ${config.siteName}`, text); out.email = 'sent'; } catch (e) { out.email = `failed: ${(e as Error).message}`; } }
  return out;
}
