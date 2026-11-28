import type { Request } from 'express';
import { channels } from '../../alerts/alerts.ts';
import { live } from '../../stats/stats.ts';
import { html } from '../html.ts';
import { layout } from '../layout.ts';

export async function watchPage(req: Request): Promise<string> {
  const L = await live();
  const add = typeof req.query.add === 'string' ? req.query.add.slice(0, 160) : '';
  const lat = Number(req.query.lat), lng = Number(req.query.lng);
  const hero = html`<span class="kicker">Alerts</span><h1 style="font-size:30px;margin-top:4px">Watch the places you care about</h1>
    <p>Home, a parent's apartment, the office. We check the utilities' maps every update and tell you only when something changes.</p>`;
  const toggles: [string, string, string][] = [
    ['here', 'An outage reaches the address', 'Including whether the utility already knows'],
    ['crew', 'The crew status changes', 'Assigned, on the way, on site'],
    ['etr', 'The estimate moves', 'Only shifts of 30 minutes or more'],
    ['restored', 'Power is back', 'The update after it leaves the map'],
    ['nearby', 'An outage starts nearby', 'Within half a mile, 10+ customers'],
    ['storm', 'A storm is declared', 'When a utility switches its map to storm mode'],
  ];
  const body = html`<main><div class="narrow grid" id="watch" data-add="${add}" data-lat="${Number.isFinite(lat) ? lat : ''}" data-lng="${Number.isFinite(lng) ? lng : ''}">
    <section class="card flush">
      <div class="head"><h2>Your places</h2><span class="small muted" data-checked></span></div>
      <div data-places><p class="small muted" style="padding:12px 0">Loading…</p></div>
      <form data-addplace class="grid" style="gap:10px;padding:12px 0 8px;border-top:1px solid var(--border-soft)">
        <div class="field" style="position:relative" data-search-lite>
          <label for="p-addr">Add a place</label>
          <input id="p-addr" type="text" placeholder="Street address or ZIP" autocomplete="off" value="${add}">
          <div class="suggest" hidden style="top:74px"></div>
        </div>
        <div class="field"><label for="p-name">Call it</label><input id="p-name" type="text" maxlength="40" placeholder="Home, Mom's place, Office" value="${add ? 'Home' : ''}"></div>
        <button class="btn dark small" type="submit">Add place</button>
        <p class="small" data-place-msg role="status"></p>
      </form>
    </section>

    <section class="card flush">
      <h2 style="margin-bottom:4px">Tell me when</h2>
      ${toggles.map(([k, t, s]) => html`<label class="toggle"><span class="stack"><span>${t}</span><span class="small muted">${s}</span></span><input type="checkbox" data-pref="${k}"></label>`)}
      <label class="toggle"><span class="stack"><span>Quiet hours, 11 pm to 7 am</span><span class="small muted">Except "an outage reaches the address" and "power is back"</span></span><input type="checkbox" data-quiet></label>
    </section>

    <section class="card">
      <h2>How to reach you</h2>
      <div class="toggle" style="border-bottom:1px solid var(--border-soft)">
        <span class="stack"><span>Notifications on this device</span><span class="small muted" data-push-status>${channels.push() ? 'Free. Works in Chrome, Edge, Firefox and Safari (on iPhone, add this site to your home screen first).' : 'Not available on this server yet.'}</span></span>
        <button class="btn line small" type="button" data-push style="width:auto" ${channels.push() ? '' : 'disabled'}>Turn on</button>
      </div>
      <form class="grid" style="gap:8px" data-channel="phone">
        <div class="field"><label for="ph">Text messages to a US mobile</label><input id="ph" type="tel" inputmode="tel" placeholder="(718) 555-0142" autocomplete="tel-national"></div>
        <div class="field" hidden data-code><label for="ph-code">Code we texted you</label><input id="ph-code" inputmode="numeric" maxlength="6" autocomplete="one-time-code"></div>
        <button class="btn line small" type="submit" ${channels.sms() ? '' : 'disabled'}>${channels.sms() ? 'Text me a code' : 'Texts coming soon'}</button>
        <p class="small" role="status" data-msg></p>
      </form>
      <form class="grid" style="gap:8px" data-channel="email">
        <div class="field"><label for="em">Email</label><input id="em" type="email" placeholder="you@example.com" autocomplete="email"></div>
        <div class="field" hidden data-code><label for="em-code">Code we emailed you</label><input id="em-code" inputmode="numeric" maxlength="6" autocomplete="one-time-code"></div>
        <button class="btn line small" type="submit" ${channels.email() ? '' : 'disabled'}>${channels.email() ? 'Email me a code' : 'Email coming soon'}</button>
        <p class="small" role="status" data-msg></p>
      </form>
      <p class="small muted">No account or password. This browser keeps a private key to your list; texts and emails need a code to confirm. Reply STOP to any text to stop them.</p>
      <div class="grid" style="grid-template-columns:1fr 1fr;gap:10px">
        <button class="btn line small" type="button" data-test>Send a test</button>
        <button class="btn line small" type="button" data-forget style="color:var(--bad-fg)">Delete my alerts</button>
      </div>
    </section>

    <section class="card soft-card">
      <span class="lbl">What an alert looks like</span>
      <div class="sms">powerback: Mom's place: A crew is now on site. Estimate 6:00 pm. Outages at this stage are usually fixed in about 1 h 35 m.</div>
      <div class="sms">powerback: Mom's place: the outage is off the map, so power should be back after about 2 h 05 m. Still dark? Report it to your utility.</div>
    </section>
  </div></main>`;
  return layout({ title: 'Outage alerts · powerback', description: 'Get told when the power goes out at the places you care about, when the crew moves, and when it comes back.',
    path: '/watch', updatedAt: L.at, hero, body, scripts: ['/static/watch.js'] });
}
