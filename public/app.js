// powerback: address search, location, theme. No framework.
(function () {
  'use strict';

  function debounce(fn, ms) { var t; return function () { var a = arguments, s = this; clearTimeout(t); t = setTimeout(function () { fn.apply(s, a); }, ms); }; }

  document.querySelectorAll('[data-search]').forEach(function (form) {
    var input = form.querySelector('input[name=q]');
    var list = form.querySelector('.suggest');
    var lat = form.querySelector('input[name=lat]'), lng = form.querySelector('input[name=lng]'), label = form.querySelector('input[name=label]');
    var items = [], sel = -1, seq = 0;

    function clearPick() { lat.value = ''; lng.value = ''; label.value = ''; }
    function close() { list.hidden = true; sel = -1; input.setAttribute('aria-expanded', 'false'); }
    function pick(i) {
      var p = items[i]; if (!p) return;
      input.value = p.label + (p.sub ? ', ' + p.sub : '');
      lat.value = p.lat; lng.value = p.lng; label.value = p.label + (p.sub ? ', ' + p.sub : '');
      close(); form.submit();
    }
    function show() {
      list.innerHTML = '';
      items.forEach(function (p, i) {
        var b = document.createElement('button');
        b.type = 'button'; b.setAttribute('role', 'option'); b.setAttribute('aria-selected', i === sel ? 'true' : 'false');
        b.textContent = p.label;
        if (p.sub) { var s = document.createElement('small'); s.textContent = p.sub; b.appendChild(s); }
        b.addEventListener('mousedown', function (e) { e.preventDefault(); pick(i); });
        list.appendChild(b);
      });
      list.hidden = !items.length; input.setAttribute('aria-expanded', items.length ? 'true' : 'false');
    }
    var lookup = debounce(function () {
      var v = input.value.trim(); var my = ++seq;
      if (v.length < 3) { items = []; show(); return; }
      fetch('/api/geocode?q=' + encodeURIComponent(v)).then(function (r) { return r.json(); }).then(function (d) {
        if (my !== seq) return; items = d.results || []; sel = -1; show();
      }).catch(function () {});
    }, 220);
    input.addEventListener('input', function () { clearPick(); lookup(); });
    input.addEventListener('blur', function () { setTimeout(close, 150); });
    input.addEventListener('keydown', function (e) {
      if (list.hidden) return;
      if (e.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); show(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); show(); e.preventDefault(); }
      else if (e.key === 'Enter' && sel >= 0) { e.preventDefault(); pick(sel); }
      else if (e.key === 'Escape') close();
    });
    form.addEventListener('submit', function () { if (!lat.value && items[0]) { lat.value = items[0].lat; lng.value = items[0].lng; label.value = items[0].label + (items[0].sub ? ', ' + items[0].sub : ''); } });

    var loc = form.querySelector('[data-locate]');
    if (loc) loc.addEventListener('click', function () {
      if (!navigator.geolocation) return;
      var lm = form.querySelector('[data-locate-msg]');
      loc.disabled = true; if (lm) lm.textContent = 'Finding you…';
      navigator.geolocation.getCurrentPosition(function (pos) {
        location.href = '/check?lat=' + pos.coords.latitude.toFixed(5) + '&lng=' + pos.coords.longitude.toFixed(5) + '&label=' + encodeURIComponent('Your location');
      }, function () { loc.disabled = false; if (lm) lm.textContent = 'Couldn\u2019t get your location. Type an address instead.'; }, { enableHighAccuracy: true, timeout: 10000 });
    });
  });

  // Live "time since" counters: <span data-since="ISO">.
  function tick() {
    var now = Date.now();
    document.querySelectorAll('[data-since]').forEach(function (el) {
      var ms = now - Date.parse(el.getAttribute('data-since')); if (!(ms >= 0)) return;
      var m = Math.floor(ms / 60000), h = Math.floor(m / 60);
      el.textContent = h ? h + ' h ' + String(m % 60).padStart(2, '0') + ' m' : m + ' m';
    });
    document.querySelectorAll('[data-left]').forEach(function (el) {
      var end = Date.parse(el.getAttribute('data-left')); var ms = end - now;
      var bar = el.parentElement.querySelector('[data-left-bar]');
      var total = Number(el.getAttribute('data-total')) || 1;
      if (ms <= 0) { el.textContent = 'Past the safe window'; if (bar) bar.style.width = '100%'; return; }
      var m = Math.floor(ms / 60000), h = Math.floor(m / 60);
      el.textContent = h + ' h ' + String(m % 60).padStart(2, '0') + ' m';
      if (bar) bar.style.width = Math.min(100, Math.max(2, 100 - (ms / total) * 100)) + '%';
    });
  }
  tick(); setInterval(tick, 30000);

  // Share buttons.
  document.querySelectorAll('[data-share]').forEach(function (b) {
    // Native share sheet where there is one (phones); otherwise copy the link.
    if (!navigator.share && b.classList.contains('share-b')) { b.hidden = true; return; }
    b.addEventListener('click', function () {
      var data = { title: b.getAttribute('data-share-text') || document.title, text: b.getAttribute('data-share-text') || undefined, url: b.getAttribute('data-share') || location.href };
      if (navigator.share) navigator.share(data).catch(function () {});
      else if (navigator.clipboard) navigator.clipboard.writeText(data.url).then(function () { b.textContent = 'Link copied'; });
    });
  });
  document.querySelectorAll('[data-copy]').forEach(function (b) {
    b.addEventListener('click', function () {
      var url = b.getAttribute('data-copy');
      (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(function () { b.textContent = 'Copied'; setTimeout(function () { b.textContent = 'Copy link'; }, 2000); })
        .catch(function () { window.prompt('Copy this link', url); });
    });
  });

  // Pages that show live numbers reload themselves when a new utility update lands.
  var liveEl = document.querySelector('[data-autorefresh]');
  if (liveEl && window.EventSource) {
    var es = new EventSource('/api/events');
    es.addEventListener('update', function () { setTimeout(function () { if (!document.querySelector('.suggest:not([hidden])')) location.reload(); }, 4000); });
  }
})();
