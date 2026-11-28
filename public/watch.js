// Watch page: places, preferences and channels. The token lives in this browser only.
(function () {
  'use strict';
  var root = document.getElementById('watch');
  if (!root) return;
  var KEY = 'pb_watch_token';
  var token = null;
  try { token = localStorage.getItem(KEY); } catch (e) {}
  var cfg = {};

  function api(method, path, body) {
    return ensureToken().then(function () {
      return fetch('/api/watch' + path, {
        method: method, headers: { 'Content-Type': 'application/json', 'X-Watch-Token': token },
        body: body ? JSON.stringify(body) : undefined,
      }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || 'Something went wrong'); return j; }); });
    });
  }
  function ensureToken() {
    if (token) return Promise.resolve(token);
    return fetch('/api/watch/new', { method: 'POST' }).then(function (r) { return r.json(); }).then(function (j) {
      token = j.token; try { localStorage.setItem(KEY, token); } catch (e) {} return token;
    });
  }
  function el(tag, attrs, text) { var e = document.createElement(tag); for (var k in attrs || {}) e.setAttribute(k, attrs[k]); if (text != null) e.textContent = text; return e; }

  var STATUS = { out: ['Outage', 'bad'], near: ['Nearby', 'warn'], clear: ['All clear', 'good'] };
  var CREW = { NEW: 'Reported', UNA: 'Not yet assigned', ASN: 'Crew assigned', DSP: 'Crew on the way', ARR: 'Crew on site' };

  function render(d) {
    var box = root.querySelector('[data-places]'); box.innerHTML = '';
    if (!d.places.length) box.appendChild(el('p', { class: 'small muted', style: 'padding:12px 0' }, 'No places yet. Add one below.'));
    d.places.forEach(function (p) {
      var row = el('div', { class: 'row', style: 'align-items:center' });
      var a = el('a', { href: '/check?lat=' + p.lat + '&lng=' + p.lng + '&label=' + encodeURIComponent(p.address), class: 'stack', style: 'text-decoration:none;color:var(--ink);flex:1' });
      a.appendChild(el('span', { class: 't' }, p.name));
      a.appendChild(el('span', { class: 's' }, p.address));
      var st = STATUS[p.status];
      var right = el('span', { class: 'stack right', style: 'gap:4px' });
      right.appendChild(el('span', { class: 'chip ' + st[1] }, st[0]));
      right.appendChild(el('span', { class: 's' }, p.status === 'out' ? (CREW[p.crew] || 'Reported') + ' · ' + p.cust + ' out' : p.status === 'near' ? p.near + ' within ½ mi' : ''));
      var del = el('button', { type: 'button', class: 'btn line small', style: 'width:44px;padding:0;margin-left:10px', 'aria-label': 'Remove ' + p.name }, '×');
      del.addEventListener('click', function () { api('DELETE', '/places/' + p.id).then(load); });
      row.appendChild(a); row.appendChild(right); row.appendChild(del); box.appendChild(row);
    });
    root.querySelectorAll('[data-pref]').forEach(function (c) { c.checked = !!d.prefs[c.getAttribute('data-pref')]; });
    root.querySelector('[data-quiet]').checked = d.quiet !== false;
    var pb = root.querySelector('[data-push]');
    if (pb && cfg.push) pb.textContent = d.push ? 'Turn off' : 'Turn on';
    pb && (pb.dataset.on = d.push ? '1' : '');
    setChannel('phone', d.phone, d.phoneOk);
    setChannel('email', d.email, d.emailOk);
    var c = root.querySelector('[data-checked]'); if (c && d.checkedAt) c.textContent = 'Checked ' + new Date(d.checkedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  function setChannel(ch, value, ok) {
    var f = root.querySelector('[data-channel=' + ch + ']'); if (!f) return;
    var msg = f.querySelector('[data-msg]');
    if (value && ok) { msg.textContent = '✓ On: ' + value; msg.style.color = 'var(--good-fg)'; }
  }
  function load() {
    if (!token) { render({ places: [], prefs: { here: true, crew: true, etr: true, restored: true }, quiet: true }); return Promise.resolve(); }
    return api('GET', '/').then(render).catch(function (e) {
      if (/token/.test(e.message)) { token = null; try { localStorage.removeItem(KEY); } catch (x) {} return load(); }
    });
  }

  // Add place, with the same address suggestions as the home page.
  var form = root.querySelector('[data-addplace]');
  var input = form.querySelector('#p-addr'), list = form.querySelector('.suggest'), msg = form.querySelector('[data-place-msg]');
  var picked = null, items = [], t;
  if (root.dataset.lat && root.dataset.lng) picked = { label: root.dataset.add, lat: Number(root.dataset.lat), lng: Number(root.dataset.lng) };
  input.addEventListener('input', function () {
    picked = null; clearTimeout(t);
    var v = input.value.trim(); if (v.length < 3) { list.hidden = true; return; }
    t = setTimeout(function () {
      fetch('/api/geocode?q=' + encodeURIComponent(v)).then(function (r) { return r.json(); }).then(function (d) {
        items = d.results || []; list.innerHTML = '';
        items.forEach(function (p) {
          var b = el('button', { type: 'button' }, p.label); if (p.sub) b.appendChild(el('small', {}, p.sub));
          b.addEventListener('mousedown', function (e) { e.preventDefault(); picked = { label: p.label + (p.sub ? ', ' + p.sub : ''), lat: p.lat, lng: p.lng }; input.value = picked.label; list.hidden = true; });
          list.appendChild(b);
        });
        list.hidden = !items.length;
      });
    }, 220);
  });
  input.addEventListener('blur', function () { setTimeout(function () { list.hidden = true; }, 150); });
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var p = picked || (items[0] && { label: items[0].label + (items[0].sub ? ', ' + items[0].sub : ''), lat: items[0].lat, lng: items[0].lng });
    if (!p) { msg.textContent = 'Pick an address from the list.'; return; }
    var name = form.querySelector('#p-name').value.trim() || 'Place';
    api('POST', '/places', { name: name, address: p.label, lat: p.lat, lng: p.lng }).then(function () {
      msg.textContent = 'Added ' + name + '.'; msg.style.color = 'var(--good-fg)'; input.value = ''; form.querySelector('#p-name').value = ''; picked = null; return load();
    }).catch(function (err) { msg.textContent = err.message; msg.style.color = 'var(--bad-fg)'; });
  });

  function savePrefs() {
    var prefs = {}; root.querySelectorAll('[data-pref]').forEach(function (c) { prefs[c.getAttribute('data-pref')] = c.checked; });
    api('PUT', '/prefs', { prefs: prefs, quiet: root.querySelector('[data-quiet]').checked });
  }
  root.querySelectorAll('[data-pref], [data-quiet]').forEach(function (c) { c.addEventListener('change', savePrefs); });

  // Web Push.
  function b64(s) { var p = '='.repeat((4 - s.length % 4) % 4); var r = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); var a = new Uint8Array(r.length); for (var i = 0; i < r.length; i++) a[i] = r.charCodeAt(i); return a; }
  var pushBtn = root.querySelector('[data-push]'), pushStatus = root.querySelector('[data-push-status]');
  pushBtn && pushBtn.addEventListener('click', function () {
    if (pushBtn.dataset.on) {
      navigator.serviceWorker.getRegistration().then(function (reg) { return reg && reg.pushManager.getSubscription(); }).then(function (s) { return s && s.unsubscribe(); })
        .then(function () { return api('POST', '/channel/push/off'); }).then(load);
      return;
    }
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) { pushStatus.textContent = 'This browser can’t show notifications. On iPhone, add this site to your home screen first.'; return; }
    pushBtn.disabled = true;
    navigator.serviceWorker.register('/sw.js').then(function () { return navigator.serviceWorker.ready; }).then(function (reg) {
      return Notification.requestPermission().then(function (perm) {
        if (perm !== 'granted') throw new Error('Notifications are blocked for this site in your browser settings.');
        return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(cfg.vapid) });
      });
    }).then(function (sub) { return api('POST', '/push', { subscription: sub.toJSON() }); })
      .then(function () { pushStatus.textContent = '✓ On for this device.'; pushStatus.style.color = 'var(--good-fg)'; return load(); })
      .catch(function (e) { pushStatus.textContent = e.message; pushStatus.style.color = 'var(--bad-fg)'; })
      .then(function () { pushBtn.disabled = false; });
  });

  // Phone and email: first submit sends a code, second confirms it.
  root.querySelectorAll('[data-channel]').forEach(function (f) {
    var ch = f.getAttribute('data-channel'), codeBox = f.querySelector('[data-code]'), m = f.querySelector('[data-msg]'), btn = f.querySelector('button');
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var value = f.querySelector('input').value;
      var p = codeBox.hidden ? api('POST', '/' + ch, ch === 'phone' ? { phone: value } : { email: value }).then(function () {
        codeBox.hidden = false; btn.textContent = 'Confirm code'; m.textContent = 'Code sent.'; m.style.color = 'var(--ink-soft)';
      }) : api('POST', '/' + ch + '/verify', { code: codeBox.querySelector('input').value }).then(function () {
        codeBox.hidden = true; btn.textContent = ch === 'phone' ? 'Text me a code' : 'Email me a code'; return load();
      });
      p.catch(function (err) { m.textContent = err.message; m.style.color = 'var(--bad-fg)'; });
    });
  });

  root.querySelector('[data-test]').addEventListener('click', function (e) {
    var b = e.target;
    api('POST', '/test').then(function (r) { var k = Object.keys(r); b.textContent = k.length ? 'Sent: ' + k.join(', ') : 'Turn on a channel first'; })
      .catch(function (err) { b.textContent = err.message; });
  });
  root.querySelector('[data-forget]').addEventListener('click', function (e) {
    var b = e.target;
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Tap again to delete'; return; }
    api('DELETE', '/').then(function () { try { localStorage.removeItem(KEY); } catch (x) {} token = null; b.textContent = 'Deleted'; b.dataset.sure = ''; load(); });
  });

  fetch('/api/watch/config').then(function (r) { return r.json(); }).then(function (c) { cfg = c; return load(); });
})();
