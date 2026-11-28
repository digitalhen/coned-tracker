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
  smtpUrl: process.env.SMTP_URL || '',
  mailFrom: process.env.MAIL_FROM || 'powerback <noreply@cleartextlabs.com>',
  mailReplyTo: process.env.MAIL_REPLY_TO || '',
};

export const UA = 'Mozilla/5.0 (compatible; powerback/2.0; outage tracker)';
