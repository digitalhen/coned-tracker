import type { Request } from 'express';
import { mailReady } from '../../alerts/mail.ts';
import { live } from '../../stats/stats.ts';
import { html } from '../html.ts';
import { layout } from '../layout.ts';

export async function watchPage(req: Request): Promise<string> {
  const L = await live();
  const add = typeof req.query.add === 'string' ? req.query.add.slice(0, 160) : '';
  const lat = Number(req.query.lat), lng = Number(req.query.lng);
  const k = typeof req.query.k === 'string' && /^[a-f0-9]{48}$/.test(req.query.k) ? req.query.k : '';
  const hero = html`<span class="kicker">Email alerts</span><h1 style="font-size:30px;margin-top:4px">Watch the places you care about</h1>
    <p>Home, a parent's apartment, the office. We check the utilities' maps every update and email you only when something changes. Free, no password.</p>`;
  const toggles: [string, string, string][] = [
    ['here', 'An outage reaches the address', 'Including whether the utility already knows'],
    ['crew', 'The crew status changes', 'Assigned, on the way, on site'],
    ['etr', 'The estimate moves', 'Only shifts of 30 minutes or more'],
    ['restored', 'Power is back', 'The update after it leaves the map'],
    ['nearby', 'An outage starts nearby', 'Within half a mile, 10+ customers'],
    ['storm', 'A storm is declared', 'When a utility switches its map to storm mode'],
  ];
  const placeFields = (idp: string, withName = true) => html`
    <div class="field" style="position:relative" data-search-lite>
      <label for="${idp}-addr">Address to watch</label>
      <input id="${idp}-addr" type="text" placeholder="Street address or ZIP" autocomplete="off" value="${add}">
      <div class="suggest" hidden style="top:74px"></div>
    </div>
    ${withName ? html`<div class="field"><label for="${idp}-name">Call it</label><input id="${idp}-name" type="text" maxlength="40" placeholder="Home, Mom's place, Office" value="${add ? 'Home' : ''}"></div>` : ''}`;

  const body = html`<main><div class="narrow grid" id="watch" data-k="${k}" data-add="${add}" data-lat="${Number.isFinite(lat) ? lat : ''}" data-lng="${Number.isFinite(lng) ? lng : ''}" data-mail="${mailReady() ? '1' : ''}">

    <section class="card" data-view="start" hidden>
      <h2>Get outage alerts by email</h2>
      <form class="grid" style="gap:10px" data-start>
        ${placeFields('s')}
        <div class="field"><label for="s-email">Your email</label><input id="s-email" type="email" required autocomplete="email" placeholder="you@example.com"></div>
        <button class="btn brand-btn small" type="submit" ${mailReady() ? '' : 'disabled'}>${mailReady() ? 'Email me a confirmation link' : 'Email alerts are not switched on yet'}</button>
        <p class="small" role="status" data-msg></p>
      </form>
      <p class="small muted">Already set up? Enter the same email and we'll send you a link to manage your alerts.</p>
    </section>

    <section class="card" data-view="pending" hidden style="border-left:4px solid var(--brand)">
      <h2>Check your email</h2>
      <p class="soft">We sent a confirmation link to <strong data-email></strong>. Click it to switch on your alerts. It can take a minute; check spam if it doesn't arrive.</p>
      <div class="grid" style="grid-template-columns:1fr 1fr;gap:10px"><button class="btn line small" type="button" data-resend>Send it again</button><button class="btn line small" type="button" data-forget>Use a different email</button></div>
      <p class="small" role="status" data-msg></p>
    </section>

    <div class="grid" data-view="manage" hidden>
      <section class="card flush">
        <div class="head"><h2>Your places</h2><span class="small muted" data-checked></span></div>
        <div data-places></div>
        <form data-addplace class="grid" style="gap:10px;padding:12px 0 8px;border-top:1px solid var(--border-soft)">
          ${placeFields('p')}
          <button class="btn dark small" type="submit">Add place</button>
          <p class="small" data-place-msg role="status"></p>
        </form>
      </section>
      <section class="card flush">
        <h2 style="margin-bottom:4px">Email me when</h2>
        ${toggles.map(([key, t, s]) => html`<label class="toggle"><span class="stack"><span>${t}</span><span class="small muted">${s}</span></span><input type="checkbox" data-pref="${key}"></label>`)}
      </section>
      <section class="card">
        <h2>Email</h2>
        <p class="soft">Alerts go to <strong data-email></strong>. Each email has a link back here and a one-click unsubscribe.</p>
        <div class="grid" style="grid-template-columns:1fr 1fr;gap:10px">
          <button class="btn line small" type="button" data-test>Send a test email</button>
          <button class="btn line small" type="button" data-delete style="color:var(--bad-fg)">Delete my alerts</button>
        </div>
        <p class="small" role="status" data-msg></p>
      </section>
    </div>

    <section class="card soft-card">
      <span class="lbl">What an alert looks like</span>
      <div class="sms"><strong>Crew update: Mom's place</strong><br>Mom's place: A crew is now on site. Estimate 6:00 pm. Outages at this stage are usually fixed in about 1 h 35 m.</div>
      <div class="sms"><strong>Power is back: Mom's place</strong><br>The outage is off the map, so power should be back after about 2 h 05 m. Still dark? Report it to your utility.</div>
      <p class="small muted">At most one email per map update, however many places change. We store only your email, your places and these choices, and delete them all when you unsubscribe.</p>
    </section>
  </div></main>`;
  return layout({ title: 'Power outage email alerts for NYC, Westchester and Long Island · powerback', description: 'Free email alerts when the power goes out at the places you care about, when the crew moves, and when it comes back.',
    path: '/watch', image: '/og/page/watch.png', canonical: '/watch', updatedAt: L.at, hero, body, scripts: ['/static/watch.js'], noindex: !!k });
}

export function confirmPage(ok: boolean, token: string): string {
  return layout({ title: ok ? 'Alerts confirmed · powerback' : 'Link not valid · powerback', path: '/watch/confirm', noindex: true,
    hero: html`<span class="kicker">Email alerts</span><h1 style="font-size:30px;margin-top:4px">${ok ? 'You’re all set' : 'That link didn’t work'}</h1>
      <p>${ok ? 'Your email is confirmed. We’ll email you when something changes at the places you watch.' : 'It may be old or already used. Start again and we’ll send a new one.'}</p>`,
    body: html`<main><div class="narrow grid">
      <a class="btn dark" href="/watch${ok ? `?k=${token}` : ''}">${ok ? 'Manage my alerts' : 'Set up alerts'}</a>
    </div></main>` });
}

export function unsubscribePage(token: string, done: boolean | null): string {
  return layout({ title: 'Unsubscribe · powerback', path: '/watch/unsubscribe', noindex: true,
    hero: html`<span class="kicker">Email alerts</span><h1 style="font-size:30px;margin-top:4px">${done ? 'You’re unsubscribed' : done === false ? 'Nothing to unsubscribe' : 'Stop outage emails?'}</h1>
      <p>${done ? 'Your email, places and choices have been deleted.' : done === false ? 'This link is no longer active.' : 'This deletes your email address, your places and your choices.'}</p>`,
    body: html`<main><div class="narrow grid">${done == null ? html`<form method="post" action="/watch/unsubscribe?k=${token}"><button class="btn dark" type="submit">Unsubscribe and delete</button></form>
      <a class="btn line" href="/watch?k=${token}">Keep them, manage instead</a>` : html`<a class="btn line" href="/">Back to powerback</a>`}</div></main>` });
}
