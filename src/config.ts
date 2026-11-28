export const config = {
  port: Number(process.env.PORT || 3001),
  databaseUrl: process.env.DATABASE_URL || 'postgresql://localhost:5432/coned',
  pollMs: Number(process.env.POLL_INTERVAL_MS || 60_000),
  poller: process.env.POLLER !== '0',           // set POLLER=0 to run the site without ingesting
  alerts: process.env.ALERTS !== '0',
  siteUrl: (process.env.SITE_URL || 'http://localhost:3001').replace(/\/$/, ''),
  siteName: process.env.SITE_NAME || 'powerback',
  // An outage that disappears and reappears at the same place within this gap is the same outage.
  episodeGapMs: 45 * 60_000,
  vapidPublic: process.env.VAPID_PUBLIC_KEY || '',
  vapidPrivate: process.env.VAPID_PRIVATE_KEY || '',
  vapidSubject: process.env.VAPID_SUBJECT || 'mailto:alerts@example.com',
  twilioSid: process.env.TWILIO_ACCOUNT_SID || '',
  twilioToken: process.env.TWILIO_AUTH_TOKEN || '',
  twilioFrom: process.env.TWILIO_FROM || '',
  resendKey: process.env.RESEND_API_KEY || '',
  emailFrom: process.env.EMAIL_FROM || '',
};

export const UA = 'Mozilla/5.0 (compatible; powerback/2.0; outage tracker)';
