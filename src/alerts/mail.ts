// Email, the only alert channel. nodemailer over SMTP_URL (Resend), the same setup as the other cleartextlabs apps.
import nodemailer from 'nodemailer';
import { config } from '../config.ts';
import { esc } from '../web/html.ts';

let transport: nodemailer.Transporter | null = null;
export const mailReady = () => !!config.smtpUrl;

function tx() {
  if (!transport) transport = nodemailer.createTransport(config.smtpUrl);
  return transport;
}

export type Mail = { to: string; subject: string; text: string; html: string; unsubscribe?: string };

export async function sendMail(m: Mail): Promise<void> {
  if (!mailReady()) throw new Error('Email is not configured (SMTP_URL)');
  await tx().sendMail({
    from: config.mailFrom, replyTo: config.mailReplyTo || undefined, to: m.to, subject: m.subject, text: m.text, html: m.html,
    headers: m.unsubscribe ? { 'List-Unsubscribe': `<${m.unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : undefined,
  });
}

/** A plain, readable email in the site's colours. `blocks` are paragraphs (already-escaped HTML allowed via {html}). */
export function layoutEmail(o: { preheader: string; title: string; blocks: (string | { html: string })[]; button?: { label: string; url: string }; footer: string }): string {
  const p = (b: string | { html: string }) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.5;color:#16191F">${typeof b === 'string' ? esc(b) : b.html}</p>`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(o.title)}</title></head>
<body style="margin:0;background:#F7F8FA;font-family:-apple-system,'Segoe UI',Helvetica,Arial,sans-serif">
<span style="display:none;max-height:0;overflow:hidden">${esc(o.preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F7F8FA"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
<tr><td style="background:#15171C;border-radius:14px 14px 0 0;padding:18px 24px;font-size:20px;font-weight:700;color:#F6F4EF">power<span style="color:#F7D44C">back</span></td></tr>
<tr><td style="background:#FFFFFF;border:1px solid #E5E7EB;border-top:0;border-radius:0 0 14px 14px;padding:24px">
<h1 style="margin:0 0 14px;font-size:22px;line-height:1.25;color:#16191F">${esc(o.title)}</h1>
${o.blocks.map(p).join('')}
${o.button ? `<p style="margin:20px 0 8px"><a href="${esc(o.button.url)}" style="display:inline-block;background:#F7D44C;color:#15171C;font-weight:600;text-decoration:none;padding:12px 18px;border-radius:10px">${esc(o.button.label)}</a></p>` : ''}
</td></tr>
<tr><td style="padding:16px 8px;font-size:12px;line-height:1.5;color:#626975">${o.footer}</td></tr>
</table></td></tr></table></body></html>`;
}

export function footerHtml(manageUrl: string, unsubUrl: string): string {
  return `You get this because you asked ${esc(config.siteName)} to watch places for power outages. <a href="${esc(manageUrl)}" style="color:#1446A8">Manage your alerts</a> · <a href="${esc(unsubUrl)}" style="color:#1446A8">Unsubscribe</a><br>${esc(config.siteName)} is independent and not affiliated with Con Edison or PSEG Long Island. In an emergency call 911.`;
}
