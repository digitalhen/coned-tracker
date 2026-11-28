// Interactive outage chart: stock-style ranges, crosshair with a live legend, drag to zoom (double-click resets),
// optional layers on their own axes, and shaded bands for weather warnings and storm mode.
(function () {
  'use strict';
  if (!window.uPlot) return;

  function css(n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim(); }
  function fmtInt(v) { return v == null ? '–' : Math.round(v).toLocaleString('en-US'); }
  var TZ = 'America/New_York';

  // Layer catalogue: which scale/axis each uses, colour and formatting.
  var LAYERS = {
    coned:   { label: 'Con Edison customers out', scale: 'cust', color: '--orange', width: 2, fill: true, fmt: fmtInt },
    pseg:    { label: 'PSEG Long Island customers out', scale: 'cust', color: '--blue', width: 2, fmt: fmtInt },
    usual:   { label: 'Usual for that hour (Con Edison)', scale: 'cust', color: '--usual', width: 2, dash: [5, 4], fmt: fmtInt },
    outages: { label: 'Outages on the maps', scale: 'n', color: '#7A5AC8', width: 1.5, fmt: fmtInt, unit: 'outages' },
    temp:    { label: 'Temperature (Central Park)', scale: 'f', color: '#C04D7A', width: 1.6, fmt: function (v) { return v == null ? '–' : Math.round(v) + '°F'; }, unit: '°F' },
    feels:   { label: 'Feels like', scale: 'f', color: '#E0789F', width: 1.2, dash: [3, 3], fmt: function (v) { return v == null ? '–' : Math.round(v) + '°F'; }, unit: '°F' },
    precip:  { label: 'Rain (in)', scale: 'in', color: '#2E8B9A', width: 0, bars: true, fmt: function (v) { return v == null ? '–' : v.toFixed(2) + '"'; }, unit: 'in' },
    snow:    { label: 'Snow (in)', scale: 'in', color: '#8FA8C8', width: 0, bars: true, fmt: function (v) { return v == null ? '–' : v.toFixed(1) + '"'; }, unit: 'in' },
    gust:    { label: 'Wind gusts', scale: 'mph', color: '#2E8B7A', width: 1.3, fmt: function (v) { return v == null ? '–' : Math.round(v) + ' mph'; }, unit: 'mph' },
    load_nyc:{ label: 'NYC electricity demand (NYISO)', scale: 'mw', color: '#B08A1E', width: 1.6, fmt: function (v) { return v == null ? '–' : fmtInt(v) + ' MW'; }, unit: 'MW' },
    load_li: { label: 'Long Island demand (NYISO)', scale: 'mw', color: '#D4B25A', width: 1.2, dash: [4, 3], fmt: function (v) { return v == null ? '–' : fmtInt(v) + ' MW'; }, unit: 'MW' },
  };
  var BAND = { storm: 'rgba(192,50,43,.14)', flood: 'rgba(46,139,154,.14)', heat: 'rgba(240,138,75,.16)', winter: 'rgba(120,150,200,.16)', cold: 'rgba(120,150,200,.12)', wind: 'rgba(46,139,122,.12)', tropical: 'rgba(122,90,200,.14)', stormmode: 'rgba(192,50,43,.22)' };
  var BAND_NAME = { storm: 'Thunderstorm/tornado warning', flood: 'Flood', heat: 'Heat', winter: 'Winter storm', cold: 'Cold', wind: 'Wind', tropical: 'Tropical', stormmode: 'Utility storm mode' };

  function fmtTime(sec, bucket) {
    var d = new Date(sec * 1000);
    var o = bucket >= 86400 ? { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' } : { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
    return d.toLocaleString('en-US', o);
  }

  function bandsPlugin(getBands, showBands) {
    return {
      hooks: {
        drawClear: function (u) {
          if (!showBands()) return;
          var ctx = u.ctx, top = u.bbox.top, h = u.bbox.height;
          getBands().forEach(function (b) {
            var x0 = u.valToPos(b.s, 'x', true), x1 = u.valToPos(b.e, 'x', true);
            if (x1 < u.bbox.left || x0 > u.bbox.left + u.bbox.width) return;
            x0 = Math.max(x0, u.bbox.left); x1 = Math.min(x1, u.bbox.left + u.bbox.width);
            ctx.fillStyle = BAND[b.kind] || 'rgba(0,0,0,.08)';
            ctx.fillRect(x0, top, Math.max(1, x1 - x0), h);
          });
        },
      },
    };
  }

  document.querySelectorAll('[data-chart]').forEach(function (root) {
    var plotEl = root.querySelector('[data-plot]'), legendEl = root.querySelector('[data-legend]'), noteEl = root.querySelector('[data-bands]');
    var st = { range: root.getAttribute('data-range') || '2d', layers: (root.getAttribute('data-layers') || 'coned,usual').split(','), bands: root.hasAttribute('data-show-bands') };
    var data = null, plot = null, full = root.hasAttribute('data-full');

    function bandsInView() {
      if (!data || !plot) return [];
      var lo = plot.scales.x.min, hi = plot.scales.x.max;
      return data.bands.filter(function (b) { return b.e >= lo && b.s <= hi; });
    }

    function build() {
      if (plot) { plot.destroy(); plot = null; }
      var keys = st.layers.filter(function (k) { return LAYERS[k] && data[k] && (k !== 'usual' || data.bucket < 86400); });
      var cols = [data.t].concat(keys.map(function (k) { return data[k]; }));
      var scales = { x: { time: true } };
      var axes = [{ stroke: css('--muted'), grid: { stroke: css('--border'), width: 1 }, ticks: { stroke: css('--border') }, font: '11px Instrument Sans, system-ui',
        values: function (u, vals) { return vals.map(function (v) { var d = new Date(v * 1000); return data.bucket >= 86400 || (u.scales.x.max - u.scales.x.min) > 4 * 86400 ? d.toLocaleDateString('en-US', { timeZone: TZ, month: 'short', day: 'numeric' }) : d.toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric' }).replace(' ', '').toLowerCase(); }); } }];
      var usedScales = [];
      keys.forEach(function (k) { var s = LAYERS[k].scale; if (usedScales.indexOf(s) < 0) usedScales.push(s); });
      usedScales.forEach(function (s, i) {
        scales[s] = { auto: true, range: function (u, min, max) { return [s === 'f' ? Math.floor(Math.min(min, 30) / 10) * 10 : 0, max > 0 ? max * 1.08 : 1]; } };
        var firstKey = keys.filter(function (k) { return LAYERS[k].scale === s; })[0];
        var unit = LAYERS[firstKey].unit;
        axes.push({ scale: s, side: i === 0 ? 3 : 1, stroke: i === 0 ? css('--muted') : css(LAYERS[firstKey].color) || LAYERS[firstKey].color, size: i === 0 ? 56 : 52, font: '11px Instrument Sans, system-ui',
          grid: { show: i === 0, stroke: css('--border'), width: 1 }, ticks: { show: false },
          values: function (u, vals) { return vals.map(function (v) { return v >= 10000 ? Math.round(v / 1000) + 'k' : v >= 1000 ? (v / 1000).toFixed(1) + 'k' : (unit === 'in' ? v.toFixed(1) : Math.round(v)); }); } });
      });
      var series = [{ value: function (u, v) { return v == null ? '–' : fmtTime(v, data.bucket); } }].concat(keys.map(function (k) {
        var L = LAYERS[k], color = L.color.startsWith('--') ? css(L.color) : L.color;
        var s = { label: L.label, scale: L.scale, stroke: color, width: L.width || 1.5, spanGaps: false, points: { show: false }, value: function (u, v) { return L.fmt(v); } };
        if (L.dash) s.dash = L.dash;
        if (L.fill) s.fill = color + '22';
        if (L.bars) { s.paths = uPlot.paths.bars({ size: [0.9, 30] }); s.fill = color + 'AA'; s.width = 0; }
        return s;
      }));
      var width = plotEl.clientWidth || 600;
      plot = new uPlot({
        width: width, height: full ? 420 : (width < 500 ? 200 : 240), scales: scales, axes: axes, series: series,
        cursor: { drag: { x: true, y: false, setScale: true }, points: { size: 6 } },
        legend: { live: true, mount: function (self, el) { legendEl.innerHTML = ''; legendEl.appendChild(el); } },
        plugins: [bandsPlugin(bandsInView, function () { return st.bands; })],
        hooks: { setScale: [function (u, key) { if (key === 'x') listBands(); }] },
      }, cols, plotEl);
      listBands();
    }

    function listBands() {
      if (!noteEl) return;
      if (!st.bands) { noteEl.innerHTML = ''; return; }
      var bs = bandsInView();
      if (!bs.length) { noteEl.innerHTML = '<span class="muted">No weather warnings or storm mode in this range.</span>'; return; }
      var kinds = {}; bs.forEach(function (b) { kinds[b.kind] = (kinds[b.kind] || 0) + 1; });
      var sw = Object.keys(kinds).map(function (k) { return '<span><i class="sw" style="background:' + BAND[k] + ';border:1px solid var(--border)"></i>' + BAND_NAME[k] + ' (' + kinds[k] + ')</span>'; }).join('');
      var list = bs.filter(function (b) { return b.sig === 'W'; }).sort(function (a, b) { return b.s - a.s; }).slice(0, 8).map(function (b) {
        return '<li>' + new Date(b.s * 1000).toLocaleString('en-US', { timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' · ' + b.label.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</li>';
      }).join('');
      noteEl.innerHTML = '<div class="legend">' + sw + '</div>' + (full && list ? '<ul class="bandlist">' + list + '</ul>' : '');
    }

    function load() {
      plotEl.classList.add('loading');
      root.querySelectorAll('[data-range-btn]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-range-btn') === st.range)); });
      return fetch('/api/series.json?range=' + st.range).then(function (r) { return r.json(); }).then(function (d) { data = d; build(); plotEl.classList.remove('loading'); });
    }

    root.querySelectorAll('[data-range-btn]').forEach(function (b) {
      b.addEventListener('click', function () { st.range = b.getAttribute('data-range-btn'); sync(); load(); });
    });
    root.querySelectorAll('[data-layer]').forEach(function (c) {
      c.checked = st.layers.indexOf(c.getAttribute('data-layer')) >= 0;
      c.addEventListener('change', function () {
        st.layers = Array.prototype.filter.call(root.querySelectorAll('[data-layer]'), function (x) { return x.checked; }).map(function (x) { return x.getAttribute('data-layer'); });
        sync(); if (data) build();
      });
    });
    var bandBox = root.querySelector('[data-bandtoggle]');
    if (bandBox) { bandBox.checked = st.bands; bandBox.addEventListener('change', function () { st.bands = bandBox.checked; sync(); if (plot) { plot.redraw(); listBands(); } }); }
    function sync() {
      if (!full) return;
      var u = new URL(location.href); u.searchParams.set('range', st.range); u.searchParams.set('layers', st.layers.join(',')); u.searchParams.set('bands', st.bands ? '1' : '0'); history.replaceState(null, '', u);
    }
    var t; window.addEventListener('resize', function () { clearTimeout(t); t = setTimeout(function () { if (plot) plot.setSize({ width: plotEl.clientWidth, height: plot.height }); }, 150); });
    load();
  });
})();
