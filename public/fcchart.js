// Forward-looking outage chart: outages started each hour (yesterday and today so far) and the model's
// expected outages for the week ahead, split into a normal-day part and the extra from the weather.
(function () {
  'use strict';
  if (!window.uPlot) return;
  var TZ = 'America/New_York';
  function css(n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim(); }
  function f1(v) { return v == null ? '–' : v >= 10 ? Math.round(v).toString() : v.toFixed(1); }
  function dayLabel(sec) { return new Date(sec * 1000).toLocaleDateString('en-US', { timeZone: TZ, weekday: 'short' }); }
  function hourOf(sec) { return +new Date(sec * 1000).toLocaleString('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' }); }

  document.querySelectorAll('[data-fcchart]').forEach(function (root) {
    var plotEl = root.querySelector('[data-plot]'), legendEl = root.querySelector('[data-legend]');
    var data = null, plot = null, view = root.getAttribute('data-view') || 'week';

    function build() {
      if (plot) { plot.destroy(); plot = null; }
      var all = data.history.slice(-1).concat(data.days), t = [], normal = [], expected = [], actual = [], dayStarts = [];
      all.forEach(function (d) {
        dayStarts.push({ t: d.hours[0].t, d: d });
        d.hours.forEach(function (h) { t.push(h.t); normal.push(h.normal); expected.push(h.expected); actual.push(h.actual); });
      });
      var now = Date.now() / 1000;
      var lo = view === '48h' ? now - 24 * 3600 : t[0], hi = view === '48h' ? now + 48 * 3600 : t[t.length - 1] + 3600;
      var orange = css('--orange'), ink = css('--ink'), track = css('--track'), muted = css('--muted'), border = css('--border');
      var width = plotEl.clientWidth || 600;
      var nowPlugin = { hooks: { draw: function (u) {
        var ctx = u.ctx, top = u.bbox.top, h = u.bbox.height, x = u.valToPos(now, 'x', true);
        // Day boundaries with each day's expected total.
        ctx.save(); ctx.font = (11 * devicePixelRatio) + 'px Instrument Sans, system-ui'; ctx.textBaseline = 'top'; ctx.textAlign = 'left';
        dayStarts.forEach(function (s) {
          var dx = u.valToPos(s.t, 'x', true); if (dx < u.bbox.left - 1 || dx > u.bbox.left + u.bbox.width) return;
          ctx.strokeStyle = border; ctx.lineWidth = devicePixelRatio; ctx.beginPath(); ctx.moveTo(dx, top); ctx.lineTo(dx, top + h); ctx.stroke();
          var w = u.valToPos(s.t + 86400, 'x', true) - dx;
          if (view === '48h' && w > 70 * devicePixelRatio) {
            ctx.fillStyle = s.d.level === 'severe' ? css('--bad-fg') : s.d.level === 'high' ? css('--orange-fg') : muted;
            ctx.fillText(dayLabel(s.t + 43200) + (s.d.observed != null && s.d.partial === false ? ' · ' + s.d.observed + ' started' : ' · ~' + Math.round(s.d.expected) + ' expected'), dx + 4 * devicePixelRatio, top + 3 * devicePixelRatio);
          }
        });
        if (x > u.bbox.left && x < u.bbox.left + u.bbox.width) {
          ctx.strokeStyle = ink; ctx.setLineDash([3 * devicePixelRatio, 3 * devicePixelRatio]); ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, top + h); ctx.stroke(); ctx.setLineDash([]);
          ctx.fillStyle = ink; ctx.textAlign = 'right'; ctx.fillText('now', x - 4 * devicePixelRatio, top + h - 14 * devicePixelRatio);
        }
        ctx.restore();
      } } };
      plot = new uPlot({
        width: width, height: width < 500 ? 190 : 220,
        scales: { x: { time: true, min: lo, max: hi }, n: { auto: true, range: function (u, mn, mx) { return [0, Math.max(4, mx * 1.12)]; } } },
        axes: [
          { stroke: muted, grid: { show: false }, ticks: { stroke: border }, font: '11px Instrument Sans, system-ui', space: 50,
            values: function (u, vals) { return vals.map(function (v) { var h = hourOf(v); return view === '48h' ? (h === 0 ? dayLabel(v) : h === 12 ? 'noon' : (h % 12) + (h < 12 ? 'a' : 'p')) : (h === 12 ? dayLabel(v) : ''); }); },
            splits: function (u, i, mn, mx) { var out = []; var step = view === '48h' ? 6 * 3600 : 86400; var s0 = Math.ceil((mn - (view === '48h' ? 0 : 43200)) / 3600) * 3600; for (var x = s0; x <= mx; x += 3600) { var h = hourOf(x); if (view === '48h' ? h % 6 === 0 : h === 12) out.push(x); } return out; } },
          { scale: 'n', stroke: muted, size: 34, font: '11px Instrument Sans, system-ui', grid: { stroke: border, width: 1 }, ticks: { show: false }, values: function (u, v) { return v.map(function (x) { return Math.round(x); }); } },
        ],
        series: [
          { value: function (u, v) { return v == null ? '–' : new Date(v * 1000).toLocaleString('en-US', { timeZone: TZ, weekday: 'short', hour: 'numeric' }); } },
          { label: 'Normal for that hour', scale: 'n', stroke: track, fill: track, width: 1, points: { show: false }, value: function (u, v) { return f1(v); } },
          { label: 'Expected', scale: 'n', stroke: orange, width: 2.2, points: { show: false }, value: function (u, v) { return f1(v); } },
          { label: 'Started', scale: 'n', stroke: css('--blue') || ink, fill: (css('--blue') || ink) + 'B3', width: 0, paths: uPlot.paths.bars({ size: [0.35, 5] }), points: { show: false }, value: function (u, v) { return v == null ? '–' : v; } },
        ],
        // Solid fill only for the extra above a normal day.
        bands: [{ series: [2, 1], fill: orange }],
        cursor: { drag: { x: false, y: false }, points: { size: 6 } },
        legend: { live: true, mount: function (self, el) { legendEl.innerHTML = ''; legendEl.appendChild(el); } },
        plugins: [nowPlugin],
      }, [t, normal, expected, actual], plotEl);
    }

    root.querySelectorAll('[data-view-btn]').forEach(function (b) {
      b.addEventListener('click', function () {
        view = b.getAttribute('data-view-btn');
        root.querySelectorAll('[data-view-btn]').forEach(function (o) { o.setAttribute('aria-pressed', String(o === b)); });
        if (data) build();
      });
    });
    fetch('/api/forecast.json').then(function (r) { return r.json(); }).then(function (d) { data = d; if (d.days && d.days.length) build(); });
    var tm; window.addEventListener('resize', function () { clearTimeout(tm); tm = setTimeout(function () { if (data && data.days.length) build(); }, 150); });
  });
})();
