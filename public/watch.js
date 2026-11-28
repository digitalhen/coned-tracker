// Watch page: email alerts. The watcher token lives in this browser (and in every email's manage link).
(function () {
  'use strict';
  var root = document.getElementById('watch');
  if (!root) return;
  var KEY = 'pb_watch_token';
  var token = null;
  try { token = localStorage.getItem(KEY); } catch (e) {}
  if (root.dataset.k) {
    token = root.dataset.k;
    try { localStorage.setItem(KEY, token); } catch (e) {}
    var u = new URL(location.href); u.searchParams.delete('k'); history.replaceState(null, '', u);
  }
  function save(t) { token = t; try { if (t) localStorage.setItem(KEY, t); else localStorage.removeItem(KEY); } catch (e) {} }

  function api(method, path, body, noAuth) {
    var h = { 'Content-Type': 'application/json' }; if (token && !noAuth) h['X-Watch-Token'] = token;
    return fetch('/api/watch' + path, { method: method, headers: h, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) { var e = new Error(j.error || 'Something went wrong'); e.status = r.status; throw e; } return j; }); });
  }
  function el(tag, attrs, text) { var e = document.createElement(tag); for (var k in attrs || {}) e.setAttribute(k, attrs[k]); if (text != null) e.textContent = text; return e; }
  function show(v) { root.querySelectorAll('[data-view]').forEach(function (s) { s.hidden = s.getAttribute('data-view') !== v; }); }
  function msg(scope, text, ok) { var m = scope.querySelector('[data-msg]'); if (m) { m.textContent = text; m.style.color = ok ? 'var(--good-fg)' : 'var(--bad-fg)'; } }

  // Address suggestions inside a form (same source as the home page search).
  function addressPicker(form) {
    var input = form.querySelector('input[id$=-addr]'), list = form.querySelector('.suggest');
    var state = { picked: null, items: [] }, t;
    if (root.dataset.lat && root.dataset.lng) state.picked = { label: root.dataset.add, lat: Number(root.dataset.lat), lng: Number(root.dataset.lng) };
    input.addEventListener('input', function () {
      state.picked = null; clearTimeout(t);
      var v = input.value.trim(); if (v.length < 3) { list.hidden = true; return; }
      t = setTimeout(function () {
        fetch('/api/geocode?q=' + encodeURIComponent(v)).then(function (r) { return r.json(); }).then(function (d) {
          state.items = d.results || []; list.innerHTML = '';
          state.items.forEach(function (p) {
            var b = el('button', { type: 'button' }, p.label); if (p.sub) b.appendChild(el('small', {}, p.sub));
            b.addEventListener('mousedown', function (e) { e.preventDefault(); state.picked = { label: p.label + (p.sub ? ', ' + p.sub : ''), lat: p.lat, lng: p.lng }; input.value = state.picked.label; list.hidden = true; });
            list.appendChild(b);
          });
          list.hidden = !state.items.length;
        });
      }, 220);
    });
    input.addEventListener('blur', function () { setTimeout(function () { list.hidden = true; }, 150); });
    return function () {
      var p = state.picked || (state.items[0] && { label: state.items[0].label + (state.items[0].sub ? ', ' + state.items[0].sub : ''), lat: state.items[0].lat, lng: state.items[0].lng });
      var nameEl = form.querySelector('input[id$=-name]');
      return p ? { name: (nameEl && nameEl.value.trim()) || 'Home', address: p.label, lat: p.lat, lng: p.lng } : null;
    };
  }

  // Start: email + first place.
  var start = root.querySelector('[data-start]'), startPlace = addressPicker(start);
  start.addEventListener('submit', function (e) {
    e.preventDefault();
    var email = start.querySelector('#s-email').value.trim();
    var place = startPlace();
    if (!place) { msg(start, 'Pick an address from the list.'); return; }
    var btn = start.querySelector('button[type=submit]'); btn.disabled = true;
    api('POST', '/subscribe', { email: email, place: place }, true).then(function (r) {
      if (r.status === 'exists') { msg(start, 'This email already has alerts. We’ve emailed you a link to manage them.', true); return; }
      save(r.token); root.querySelectorAll('[data-email]').forEach(function (n) { n.textContent = email; }); show('pending');
    }).catch(function (err) { msg(start, err.message); }).then(function () { btn.disabled = false; });
  });

  var pending = root.querySelector('[data-view=pending]');
  pending.querySelector('[data-resend]').addEventListener('click', function () {
    api('POST', '/resend').then(function () { msg(pending, 'Sent again.', true); }).catch(function (e) { msg(pending, e.message); });
  });
  pending.querySelector('[data-forget]').addEventListener('click', function () { save(null); show('start'); });

  var STATUS = { out: ['Outage', 'bad'], near: ['Nearby', 'warn'], clear: ['All clear', 'good'] };
  var CREW = { NEW: 'Reported', UNA: 'Not yet assigned', ASN: 'Crew assigned', DSP: 'Crew on the way', ARR: 'Crew on site' };
  function render(d) {
    root.querySelectorAll('[data-email]').forEach(function (n) { n.textContent = d.email || ''; });
    if (!d.email) { show('start'); return; }
    if (!d.emailOk) { show('pending'); return; }
    show('manage');
    var box = root.querySelector('[data-places]'); box.innerHTML = '';
    if (!d.places.length) box.appendChild(el('p', { class: 'small muted', style: 'padding:12px 0' }, 'No places yet. Add one below.'));
    d.places.forEach(function (p) {
      var row = el('div', { class: 'row', style: 'align-items:center' });
      var a = el('a', { href: '/check?lat=' + p.lat + '&lng=' + p.lng + '&label=' + encodeURIComponent(p.address), class: 'stack', style: 'text-decoration:none;color:var(--ink);flex:1' });
      a.appendChild(el('span', { class: 't' }, p.name)); a.appendChild(el('span', { class: 's' }, p.address));
      var st = STATUS[p.status], right = el('span', { class: 'stack right', style: 'gap:4px' });
      right.appendChild(el('span', { class: 'chip ' + st[1] }, st[0]));
      right.appendChild(el('span', { class: 's' }, p.status === 'out' ? (CREW[p.crew] || 'Reported') + ' · ' + p.cust + ' out' : p.status === 'near' ? p.near + ' within ½ mi' : ''));
      var del = el('button', { type: 'button', class: 'btn line small', style: 'width:44px;padding:0;margin-left:10px', 'aria-label': 'Remove ' + p.name }, '×');
      del.addEventListener('click', function () { api('DELETE', '/places/' + p.id).then(load); });
      row.appendChild(a); row.appendChild(right); row.appendChild(del); box.appendChild(row);
    });
    root.querySelectorAll('[data-pref]').forEach(function (c) { c.checked = !!d.prefs[c.getAttribute('data-pref')]; });
    var c = root.querySelector('[data-checked]'); if (c && d.checkedAt) c.textContent = 'Checked ' + new Date(d.checkedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  function load() {
    if (!token) { show('start'); return Promise.resolve(); }
    return api('GET', '/').then(render).catch(function (e) { if (e.status === 401) { save(null); show('start'); } });
  }

  var addForm = root.querySelector('[data-addplace]'), addPlace = addressPicker(addForm), pmsg = addForm.querySelector('[data-place-msg]');
  addForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var p = addPlace(); if (!p) { pmsg.textContent = 'Pick an address from the list.'; return; }
    api('POST', '/places', p).then(function () { pmsg.textContent = 'Added ' + p.name + '.'; pmsg.style.color = 'var(--good-fg)'; addForm.reset(); return load(); })
      .catch(function (err) { pmsg.textContent = err.message; pmsg.style.color = 'var(--bad-fg)'; });
  });
  root.querySelectorAll('[data-pref]').forEach(function (c) {
    c.addEventListener('change', function () {
      var prefs = {}; root.querySelectorAll('[data-pref]').forEach(function (x) { prefs[x.getAttribute('data-pref')] = x.checked; });
      api('PUT', '/prefs', { prefs: prefs });
    });
  });
  var manage = root.querySelector('[data-view=manage]');
  manage.querySelector('[data-test]').addEventListener('click', function () { api('POST', '/test').then(function () { msg(manage, 'Test email sent.', true); }).catch(function (e) { msg(manage, e.message); }); });
  manage.querySelector('[data-delete]').addEventListener('click', function (e) {
    var b = e.target;
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Tap again to delete'; return; }
    api('DELETE', '/').then(function () { save(null); b.dataset.sure = ''; b.textContent = 'Delete my alerts'; show('start'); });
  });

  load();
})();
