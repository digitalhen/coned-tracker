// Data explorer: scatter, binned trend, rank correlation, choropleth map and table. No framework.
(function () {
  'use strict';
  var root = document.getElementById('explore');
  if (!root) return;
  var st = { geo: root.dataset.geo, x: root.dataset.x, y: root.dataset.y, map: root.dataset.map, region: root.dataset.region };
  var meta = null, rows = [], geom = {}, map = null, mapReady = false;
  var COLORS = { Manhattan: '#1D5BD6', Bronx: '#B44A12', Brooklyn: '#7A5AC8', Queens: '#2E8B7A', 'Staten Island': '#B08A1E', Westchester: '#C04D7A' };

  function def(k) { return meta.vars[k] || meta.outcomes[k]; }
  function fmt(k, v) {
    if (v == null || !isFinite(v)) return '–';
    var f = def(k).fmt;
    if (f === 'money') return '$' + Math.round(v / 1000) + 'k';
    if (f === 'pct') return Math.round(v * 100) + '%';
    if (f === 'year') return String(Math.round(v));
    if (f === 'hours') { var m = Math.round(v * 60); return m < 60 ? m + ' m' : Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') + ' m'; }
    if (f === 'rate') return v.toFixed(1);
    return v >= 100 ? Math.round(v).toLocaleString('en-US') : v.toFixed(2);
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function css(n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim(); }

  function visible() {
    return rows.filter(function (r) { return r[st.x] != null && r[st.y] != null && (st.region === 'all' || r.region === st.region); });
  }
  function rank(a) {
    var idx = a.map(function (v, i) { return [v, i]; }).sort(function (p, q) { return p[0] - q[0]; });
    var r = new Array(a.length), i = 0;
    while (i < idx.length) { var j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++; for (var k = i; k <= j; k++) r[idx[k][1]] = (i + j) / 2; i = j + 1; }
    return r;
  }
  function pearson(a, b) {
    var n = a.length, ma = 0, mb = 0; for (var i = 0; i < n; i++) { ma += a[i]; mb += b[i]; } ma /= n; mb /= n;
    var sab = 0, sa = 0, sb = 0; for (i = 0; i < n; i++) { sab += (a[i] - ma) * (b[i] - mb); sa += (a[i] - ma) ** 2; sb += (b[i] - mb) ** 2; }
    return sab / Math.sqrt(sa * sb);
  }
  function useLog(k) { return k === 'density' || k === 'custHoursPer' || k === 'rate'; }

  function scatter() {
    var data = visible(), box = root.querySelector('[data-scatter]');
    if (data.length < 3) { box.innerHTML = '<p class="small muted">Not enough places with both measures.</p>'; return; }
    var W = 560, H = 380, pl = 52, pb = 34, pt = 10, pr = 10;
    var lx = useLog(st.x), ly = useLog(st.y);
    var tx = function (v) { return lx ? Math.log10(Math.max(v, 0) + 1) : v; }, ty = function (v) { return ly ? Math.log10(Math.max(v, 0) + 1) : v; };
    var ix = function (t) { return lx ? Math.pow(10, t) - 1 : t; }, iy = function (t) { return ly ? Math.pow(10, t) - 1 : t; };
    var xs = data.map(function (r) { return tx(r[st.x]); }), ys = data.map(function (r) { return ty(r[st.y]); });
    var sx = xs.slice().sort(function (a, b) { return a - b; }), sy = ys.slice().sort(function (a, b) { return a - b; });
    var x0 = sx[Math.floor(sx.length * 0.005)], x1 = sx[Math.ceil(sx.length * 0.995) - 1], y0 = Math.min(sy[0], 0), y1 = sy[Math.ceil(sy.length * 0.99) - 1];
    if (x1 === x0) x1 = x0 + 1; if (y1 === y0) y1 = y0 + 1;
    var X = function (v) { return pl + (Math.min(Math.max(v, x0), x1) - x0) / (x1 - x0) * (W - pl - pr); };
    var Y = function (v) { return pt + (1 - (Math.min(Math.max(v, y0), y1) - y0) / (y1 - y0)) * (H - pt - pb); };
    var maxHu = Math.max.apply(null, data.map(function (r) { return r.hu; }));
    var s = '';
    for (var g = 0; g <= 4; g++) {
      var vy = y0 + (y1 - y0) * g / 4, vx = x0 + (x1 - x0) * g / 4;
      s += '<line x1="' + pl + '" x2="' + (W - pr) + '" y1="' + Y(vy) + '" y2="' + Y(vy) + '" stroke="var(--border)"/>';
      s += '<text x="' + (pl - 6) + '" y="' + (Y(vy) + 4) + '" text-anchor="end">' + fmt(st.y, iy(vy)) + '</text>';
      s += '<text x="' + X(vx) + '" y="' + (H - 12) + '" text-anchor="middle">' + fmt(st.x, ix(vx)) + '</text>';
    }
    data.forEach(function (r, i) {
      var rad = st.geo === 'tract' ? 2 + 4 * Math.sqrt(r.hu / maxHu) : 4 + 8 * Math.sqrt(r.hu / maxHu);
      s += '<circle cx="' + X(xs[i]).toFixed(1) + '" cy="' + Y(ys[i]).toFixed(1) + '" r="' + rad.toFixed(1) + '" fill="' + (COLORS[r.region] || '#888') + '" fill-opacity=".55" data-i="' + i + '"/>';
    });
    // Binned trend: median y in 10 equal-count bins of x.
    var order = xs.map(function (v, i) { return i; }).sort(function (a, b) { return xs[a] - xs[b]; });
    var pts = [];
    for (var b = 0; b < 10; b++) {
      var part = order.slice(Math.floor(b * order.length / 10), Math.floor((b + 1) * order.length / 10));
      if (!part.length) continue;
      var mx = part.map(function (i) { return xs[i]; }).sort(function (a, c) { return a - c; })[Math.floor(part.length / 2)];
      var my = part.map(function (i) { return ys[i]; }).sort(function (a, c) { return a - c; })[Math.floor(part.length / 2)];
      pts.push(X(mx).toFixed(1) + ',' + Y(my).toFixed(1));
    }
    s += '<polyline points="' + pts.join(' ') + '" fill="none" stroke="var(--ink)" stroke-width="2.5" stroke-linejoin="round"/>';
    s += '<text x="' + (W - pr) + '" y="' + (H - 0) + '" text-anchor="end" font-weight="600">' + esc(def(st.x).label) + (lx ? ' (log scale)' : '') + ' →</text>';
    box.innerHTML = '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Scatter plot">' + s + '</svg><div class="ex-tip" hidden></div>';
    var tip = box.querySelector('.ex-tip'), svg = box.querySelector('svg');
    svg.addEventListener('mousemove', function (e) {
      var c = e.target.closest('circle'); if (!c) { tip.hidden = true; return; }
      var r = data[+c.getAttribute('data-i')];
      tip.innerHTML = '<strong>' + esc(r.name) + '</strong> · ' + esc(r.region) + '<br>' + esc(def(st.x).label) + ': ' + fmt(st.x, r[st.x]) + '<br>' + esc(def(st.y).label) + ': ' + fmt(st.y, r[st.y]) + '<br><span class="muted">' + r.n + ' outages · ' + Math.round(r.hu).toLocaleString() + ' homes</span>';
      var bb = box.getBoundingClientRect(); tip.hidden = false;
      tip.style.left = Math.min(e.clientX - bb.left + 12, bb.width - 220) + 'px'; tip.style.top = (e.clientY - bb.top + 12) + 'px';
    });
    svg.addEventListener('mouseleave', function () { tip.hidden = true; });
    svg.addEventListener('click', function (e) {
      var c = e.target.closest('circle'); if (!c) return;
      var r = data[+c.getAttribute('data-i')];
      if (meta.link[st.geo]) location.href = meta.link[st.geo] + encodeURIComponent(r.id);
    });
    var rho = pearson(rank(xs), rank(ys));
    var word = Math.abs(rho) < 0.1 ? 'no clear link' : Math.abs(rho) < 0.3 ? 'a weak link' : Math.abs(rho) < 0.5 ? 'a moderate link' : 'a strong link';
    root.querySelector('[data-stat]').textContent = data.length + ' places · correlation ' + rho.toFixed(2) + ' (' + word + ')';
    root.querySelector('[data-note]').textContent = 'Dots sized by number of homes and coloured by area. The black line follows the middle value across ten equal groups along the x axis.';
    var regs = Object.keys(COLORS).filter(function (k) { return data.some(function (r) { return r.region === k; }); });
    root.querySelector('[data-legend]').innerHTML = regs.map(function (k) { return '<span><i class="sw" style="background:' + COLORS[k] + ';border-radius:50%"></i>' + k + '</span>'; }).join('');
  }

  function table() {
    var data = visible().slice().sort(function (a, b) { return b[st.y] - a[st.y]; });
    var link = meta.link[st.geo];
    function row(r) {
      var name = link ? '<a href="' + link + encodeURIComponent(r.id) + '">' + esc(r.name) + '</a>' : esc(r.name);
      return '<tr><td>' + name + '<br><span class="small muted">' + esc(r.region) + '</span></td><td class="r num">' + fmt(st.y, r[st.y]) + '</td><td class="r muted">' + fmt(st.x, r[st.x]) + '</td></tr>';
    }
    var head = '<thead><tr><th></th><th class="r">' + esc(def(st.y).label) + '</th><th class="r">' + esc(def(st.x).label) + '</th></tr></thead>';
    var top = data.slice(0, 6).map(row).join(''), bot = data.slice(-6).reverse().map(row).join('');
    root.querySelector('[data-table]').innerHTML = '<table class="tbl compact">' + head + '<tbody><tr class="grp"><td colspan="3">Highest</td></tr>' + top +
      '<tr class="grp"><td colspan="3">Lowest</td></tr>' + bot + '</tbody></table>';
  }

  function decode(s) {
    var i = 0, lat = 0, lng = 0, out = [];
    while (i < s.length) { for (var k = 0; k < 2; k++) { var sh = 0, r = 0, b; do { b = s.charCodeAt(i++) - 63; r |= (b & 31) << sh; sh += 5; } while (b >= 32); var d = r & 1 ? ~(r >> 1) : r >> 1; if (k === 0) lat += d; else lng += d; } out.push([lng / 1e5, lat / 1e5]); }
    return out;
  }

  function mapUpdate() {
    if (!map || !mapReady) return;
    var key = st.map === 'x' ? st.x : st.y;
    var data = visible().filter(function (r) { return r[key] != null && geom[r.id]; });
    var vals = data.map(function (r) { return r[key]; }).sort(function (a, b) { return a - b; });
    var breaks = [0.2, 0.4, 0.6, 0.8].map(function (p) { return vals[Math.floor(p * (vals.length - 1))]; });
    var ramp = ['--heat-1', '--heat-2', '--heat-3', '--heat-4', '--heat-5'].map(css);
    var fc = { type: 'FeatureCollection', features: data.map(function (r) {
      var cls = 0; while (cls < 4 && r[key] > breaks[cls]) cls++;
      return { type: 'Feature', properties: { name: r.name, region: r.region, v: fmt(key, r[key]), c: ramp[cls], id: r.id }, geometry: { type: 'MultiPolygon', coordinates: geom[r.id].map(function (ring) { return [decode(ring)]; }) } };
    }) };
    map.getSource('ex').setData(fc);
    var b = [180, 90, -180, -90];
    fc.features.forEach(function (f) { f.geometry.coordinates.forEach(function (p) { p[0].forEach(function (c) { b[0] = Math.min(b[0], c[0]); b[1] = Math.min(b[1], c[1]); b[2] = Math.max(b[2], c[0]); b[3] = Math.max(b[3], c[1]); }); }); });
    if (fc.features.length) map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 16, duration: 0 });
    var lo = vals[0], labels = [lo].concat(breaks);
    root.querySelector('[data-maplegend]').innerHTML = '<span class="lbl">' + esc(def(key).label) + '</span>' + ramp.map(function (c, i) { return '<span><i class="sw" style="background:' + c + '"></i>' + fmt(key, labels[i]) + '+</span>'; }).join('');
  }

  function initMap() {
    if (!window.maplibregl) return;
    var dark = (document.documentElement.getAttribute('data-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark';
    map = new maplibregl.Map({ container: root.querySelector('[data-exmap]'), style: 'https://tiles.openfreemap.org/styles/' + (dark ? 'dark' : 'positron'), center: [-73.9, 40.72], zoom: 9.3, attributionControl: { compact: true } });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    map.scrollZoom.disable(); map.on('click', function () { map.scrollZoom.enable(); });
    map.on('load', function () {
      map.addSource('ex', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({ id: 'ex', type: 'fill', source: 'ex', paint: { 'fill-color': ['get', 'c'], 'fill-opacity': 0.82, 'fill-outline-color': 'rgba(0,0,0,0.12)' } });
      var pop = new maplibregl.Popup({ closeButton: false, maxWidth: '240px' });
      map.on('mousemove', 'ex', function (e) { var p = e.features[0].properties; pop.setLngLat(e.lngLat).setHTML('<strong>' + esc(p.name) + '</strong><br>' + esc(p.region) + ' · ' + esc(p.v)).addTo(map); });
      map.on('mouseleave', 'ex', function () { pop.remove(); });
      map.on('click', 'ex', function (e) { var id = e.features[0].properties.id; if (meta.link[st.geo]) location.href = meta.link[st.geo] + encodeURIComponent(id); });
      mapReady = true; mapUpdate();
    });
  }

  function render() {
    root.querySelector('[data-title]').textContent = def(st.y).label + ' vs ' + def(st.x).label.toLowerCase();
    root.querySelector('[data-desc]').textContent = 'Across: ' + def(st.x).desc + '. Up: ' + def(st.y).desc + '.' + ((meta.vars[st.x] && meta.vars[st.x].nycOnly) || (meta.vars[st.y] && meta.vars[st.y].nycOnly) ? ' Vote data covers NYC only.' : '');
    root.querySelectorAll('[data-mapk]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.mapk === st.map)); });
    scatter(); table(); mapUpdate();
    var u = new URL(location.href); ['geo', 'x', 'y', 'map', 'region'].forEach(function (k) { u.searchParams.set(k, st[k]); }); history.replaceState(null, '', u);
  }

  function load() {
    root.querySelector('[data-scatter]').innerHTML = '<p class="small muted">Loading…</p>';
    return Promise.all([fetch('/api/explore.json?geo=' + st.geo).then(function (r) { return r.json(); }), fetch('/api/explore-geo.json?geo=' + st.geo).then(function (r) { return r.json(); })])
      .then(function (res) { meta = res[0].meta; rows = res[0].rows; geom = res[1]; render(); });
  }

  root.querySelectorAll('select[data-k]').forEach(function (s) {
    s.addEventListener('change', function () { var k = s.dataset.k; st[k] = s.value; if (k === 'geo') load(); else render(); });
  });
  root.querySelectorAll('[data-mapk]').forEach(function (b) { b.addEventListener('click', function () { st.map = b.dataset.mapk; render(); }); });
  root.querySelector('[data-csv]').addEventListener('click', function () {
    var keys = ['id', 'name', 'region', 'hu', 'pop', 'n'].concat(Object.keys(meta.vars), Object.keys(meta.outcomes));
    var lines = [keys.join(',')].concat(rows.map(function (r) { return keys.map(function (k) { var v = r[k]; return v == null ? '' : /[",]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : v; }).join(','); }));
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' })); a.download = 'powerback-' + st.geo + '.csv'; a.click();
  });

  initMap();
  load();
})();
