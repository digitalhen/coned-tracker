// Forecast page map: expected outages by area for the chosen day, shaded by how far above normal.
(function () {
  'use strict';
  var el = document.querySelector('[data-fcmap]');
  if (!el || !window.maplibregl) return;
  function css(n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim(); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function decode(s) {
    var i = 0, lat = 0, lng = 0, out = [];
    while (i < s.length) { for (var k = 0; k < 2; k++) { var sh = 0, r = 0, b; do { b = s.charCodeAt(i++) - 63; r |= (b & 31) << sh; sh += 5; } while (b >= 32); var d = r & 1 ? ~(r >> 1) : r >> 1; if (k === 0) lat += d; else lng += d; } out.push([lng / 1e5, lat / 1e5]); }
    return out;
  }
  var dark = (document.documentElement.getAttribute('data-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark';
  var map = new maplibregl.Map({ container: el, style: 'https://tiles.openfreemap.org/styles/' + (dark ? 'dark' : 'positron'), center: [-73.88, 40.75], zoom: 9, attributionControl: { compact: true } });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
  var BREAKS = [0.9, 1.25, 1.6, 2.5], LABELS = ['Below normal', 'Normal', '1.25×+', '1.6×+', '2.5×+'];
  var ramp = ['--track-soft', '--heat-1', '--heat-2', '--heat-3', '--heat-4'].map(css);
  var legend = document.querySelector('[data-fclegend]');
  if (legend) legend.innerHTML = '<span class="lbl">vs a normal day</span>' + ramp.map(function (c, i) { return '<span><i class="sw" style="background:' + c + ';border:1px solid var(--border)"></i>' + LABELS[i] + '</span>'; }).join('');
  map.on('load', function () {
    Promise.all([fetch('/api/forecast.json?day=' + encodeURIComponent(el.dataset.day) + (el.dataset.asof ? '&asof=' + encodeURIComponent(el.dataset.asof) : '')).then(function (r) { return r.json(); }), fetch('/api/forecast-geo.json').then(function (r) { return r.json(); })]).then(function (res) {
      var areas = res[0].areas, geo = res[1];
      var fc = { type: 'FeatureCollection', features: areas.filter(function (a) { return geo[a.key]; }).map(function (a) {
        var cls = 0; while (cls < 4 && a.ratio >= BREAKS[cls]) cls++;
        return { type: 'Feature', properties: { name: a.name, e: a.expected, r: a.ratio, c: ramp[cls], href: '/area/' + a.layer + '/' + a.id }, geometry: { type: 'MultiPolygon', coordinates: geo[a.key].map(function (ring) { return [decode(ring)]; }) } };
      }) };
      map.addSource('fc', { type: 'geojson', data: fc });
      map.addLayer({ id: 'fc', type: 'fill', source: 'fc', paint: { 'fill-color': ['get', 'c'], 'fill-opacity': 0.8, 'fill-outline-color': 'rgba(0,0,0,0.15)' } });
      var pop = new maplibregl.Popup({ closeButton: false, maxWidth: '240px' });
      map.on('mousemove', 'fc', function (e) { var p = e.features[0].properties; map.getCanvas().style.cursor = 'pointer';
        pop.setLngLat(e.lngLat).setHTML('<strong>' + esc(p.name) + '</strong><br>~' + (p.e >= 10 ? Math.round(p.e) : (+p.e).toFixed(1)) + ' outages expected · ' + (+p.r).toFixed(1) + '× normal').addTo(map); });
      map.on('mouseleave', 'fc', function () { map.getCanvas().style.cursor = ''; pop.remove(); });
      map.on('click', 'fc', function (e) { location.href = e.features[0].properties.href; });
      var b = [180, 90, -180, -90];
      fc.features.forEach(function (f) { f.geometry.coordinates.forEach(function (p) { p[0].forEach(function (c) { b[0] = Math.min(b[0], c[0]); b[1] = Math.min(b[1], c[1]); b[2] = Math.max(b[2], c[0]); b[3] = Math.max(b[3], c[1]); }); }); });
      if (fc.features.length) map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 12, duration: 0 });
    });
  });
})();

// Hourly chart tooltip.
(function () {
  'use strict';
  document.querySelectorAll('[data-fchover]').forEach(function (box) {
    var tip = box.querySelector('.fc-tip'), svg = box.querySelector('svg'), on = null;
    function show(r) {
      if (on) on.classList.remove('on'); on = r; r.classList.add('on');
      var d = r.dataset, e = +d.e, n = +d.n, extra = Math.max(0, e - n);
      tip.innerHTML = '<b>' + d.t + '</b>' +
        '<span><i style="background:var(--orange)"></i>Expected <b>' + e.toFixed(1) + '</b></span>' +
        '<span><i style="background:var(--track)"></i>Normal ' + n.toFixed(1) + (extra > 0.05 ? ' · +' + extra.toFixed(1) + ' from the weather' : '') + '</span>' +
        (d.a != null ? '<span><i style="background:var(--blue)"></i>Started <b>' + d.a + '</b></span>' : '');
      tip.hidden = false;
      var br = box.getBoundingClientRect(), rr = r.getBoundingClientRect();
      var x = rr.left - br.left + rr.width / 2, tw = tip.offsetWidth;
      tip.style.left = Math.max(0, Math.min(br.width - tw, x - tw / 2)) + 'px';
    }
    svg.addEventListener('mousemove', function (ev) { if (ev.target.classList && ev.target.classList.contains('hit')) show(ev.target); });
    svg.addEventListener('touchstart', function (ev) { var t = document.elementFromPoint(ev.touches[0].clientX, ev.touches[0].clientY); if (t && t.classList.contains('hit')) show(t); }, { passive: true });
    svg.addEventListener('mouseleave', function () { tip.hidden = true; if (on) on.classList.remove('on'); on = null; });
  });
})();
