// Maps: live outages and hotspots. MapLibre with OpenFreeMap tiles.
(function () {
  'use strict';
  if (!window.maplibregl) return;

  function dark() {
    var t = document.documentElement.getAttribute('data-theme');
    return t ? t === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
  function fmt(n) { return Math.round(n).toLocaleString('en-US'); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  // Encoded polyline (1e5) → [[lng, lat], ...]
  function decode(s) {
    var i = 0, lat = 0, lng = 0, out = [];
    while (i < s.length) {
      for (var k = 0; k < 2; k++) {
        var sh = 0, r = 0, b;
        do { b = s.charCodeAt(i++) - 63; r |= (b & 31) << sh; sh += 5; } while (b >= 32);
        var d = r & 1 ? ~(r >> 1) : r >> 1;
        if (k === 0) lat += d; else lng += d;
      }
      out.push([lng / 1e5, lat / 1e5]);
    }
    return out;
  }

  var CREW = { NEW: 'Reported', UNA: 'Not yet assigned', UNF: 'Reported', ASN: 'Crew assigned', DSP: 'Crew on the way', ARR: 'Crew on site' };

  document.querySelectorAll('[data-map]').forEach(function (el) {
    var mode = el.getAttribute('data-map');
    var src = el.getAttribute('data-src');
    var center = (el.getAttribute('data-center') || '-73.93,40.73').split(',').map(Number);
    var zoom = Number(el.getAttribute('data-zoom') || 9.6);
    var map = new maplibregl.Map({
      container: el, style: 'https://tiles.openfreemap.org/styles/' + (dark() ? 'dark' : 'positron'),
      center: center, zoom: zoom, attributionControl: { compact: true }, cooperativeGestures: window.innerWidth < 700,
    });
    var isStatic = el.hasAttribute('data-static');
    if (isStatic) { map.dragPan.disable(); map.touchZoomRotate.disable(); map.doubleClickZoom.disable(); map.keyboard.disable(); }
    else map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    // Let the page scroll past the map; wheel-zoom turns on once someone clicks into it.
    map.scrollZoom.disable();
    map.on('click', function () { map.scrollZoom.enable(); });
    if (el.hasAttribute('data-marker')) {
      new maplibregl.Marker({ color: '#15171C' }).setLngLat(center).addTo(map);
    }

    map.on('load', function () {
      fetch(src).then(function (r) { return r.json(); }).then(function (data) {
        if (mode === 'live') live(map, data, el); else hot(map, data, el);
      });
    });

    function live(map, data, el) {
      var util = el.getAttribute('data-utility') || 'all';
      var pts = { type: 'FeatureCollection', features: [] }, areas = { type: 'FeatureCollection', features: [] };
      data.outages.forEach(function (o) {
        if (util !== 'all' && o.utility !== util) return;
        var props = { id: o.id, cust: o.cust, crew: o.crew || 'NEW', etr: o.etr, since: o.since, utility: o.utility, where: o.where, cluster: 0 };
        pts.features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [o.lng, o.lat] }, properties: props });
        if (o.area) areas.features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [decode(o.area)] }, properties: props });
      });
      (data.clusters || []).forEach(function (c) {
        if (util !== 'all' && c.utility !== util) return;
        pts.features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [c.lng, c.lat] }, properties: { cust: c.cust, crew: 'CL', cluster: 1, n: c.n_out, utility: c.utility } });
      });
      var orange = css('--orange') || '#B44A12', blue = css('--blue') || '#1D5BD6';
      map.addSource('areas', { type: 'geojson', data: areas });
      map.addSource('pts', { type: 'geojson', data: pts });
      map.addLayer({ id: 'areas-fill', type: 'fill', source: 'areas', paint: { 'fill-color': orange, 'fill-opacity': 0.22 } });
      map.addLayer({ id: 'areas-line', type: 'line', source: 'areas', paint: { 'line-color': orange, 'line-width': 1.2 } });
      map.addLayer({
        id: 'pts', type: 'circle', source: 'pts',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['sqrt', ['get', 'cust']], 1, 4, 10, 9, 40, 20, 120, 34],
          // Crew on site in blue, everything else in orange (colour-blind-safe pair).
          'circle-color': ['match', ['get', 'crew'], 'ARR', blue, orange],
          'circle-opacity': 0.78, 'circle-stroke-color': dark() ? '#0F1115' : '#ffffff', 'circle-stroke-width': 1.2,
        },
      });
      var popup = new maplibregl.Popup({ closeButton: true, maxWidth: '260px' });
      map.on('click', 'pts', function (e) {
        var p = e.features[0].properties;
        var html = p.cluster ? '<strong>' + fmt(p.cust) + ' customers out</strong><br>' + (p.n || 'Several') + ' outages grouped by the utility'
          : '<strong>' + fmt(p.cust) + ' customer' + (p.cust == 1 ? '' : 's') + ' out</strong><br>' + esc(p.where || '') + '<br>' + esc(CREW[p.crew] || p.crew) +
            (p.since ? ' · since ' + esc(p.since) : '') + (p.etr && p.etr !== 'null' ? '<br>Estimate ' + esc(p.etr) : '') +
            '<br><a href="/outage/' + p.id + '">Outage record →</a>';
        popup.setLngLat(e.lngLat).setHTML(html).addTo(map);
      });
      map.on('mouseenter', 'pts', function () { map.getCanvas().style.cursor = 'pointer'; });
      map.on('mouseleave', 'pts', function () { map.getCanvas().style.cursor = ''; });
      var b = (window.innerWidth <= 640 && el.getAttribute('data-bounds-mobile')) || el.getAttribute('data-bounds');
      // On phones the bottom of the hero map sits under the headline, so frame the city in the top part.
      var pad = window.innerWidth <= 640 && el.hasAttribute('data-static') ? { top: 50, left: 10, right: 10, bottom: Math.round(el.clientHeight * 0.45) } : 30;
      if (b) { var v = b.split(',').map(Number); map.fitBounds([[v[0], v[1]], [v[2], v[3]]], { padding: pad, duration: 0 }); }
    }

    function hot(map, data, el) {
      var cells = { type: 'FeatureCollection', features: data.cells.map(function (c) {
        var h = data.cell / 2;
        return { type: 'Feature', properties: c, geometry: { type: 'Polygon', coordinates: [[[c.lng - h, c.lat - h], [c.lng + h, c.lat - h], [c.lng + h, c.lat + h], [c.lng - h, c.lat + h], [c.lng - h, c.lat - h]]] } };
      }) };
      map.addSource('cells', { type: 'geojson', data: cells });
      map.addLayer({
        id: 'cells', type: 'fill', source: 'cells',
        paint: {
          'fill-color': ['step', ['get', 'days'], css('--heat-1'), 6, css('--heat-2'), 12, css('--heat-3'), 20, css('--heat-4'), 35, css('--heat-5')],
          'fill-opacity': 0.85, 'fill-outline-color': 'rgba(0,0,0,0.15)',
        },
      });
      if (data.outline) {
        map.addSource('outline', { type: 'geojson', data: { type: 'Feature', geometry: { type: 'MultiLineString', coordinates: data.outline.map(decode) } } });
        map.addLayer({ id: 'outline', type: 'line', source: 'outline', paint: { 'line-color': css('--ink') || '#16191F', 'line-width': 1.6, 'line-dasharray': [2, 1] } });
      }
      var popup = new maplibregl.Popup({ maxWidth: '260px' });
      map.on('click', 'cells', function (e) {
        var p = e.features[0].properties;
        popup.setLngLat(e.lngLat).setHTML('<strong>Out on ' + p.days + ' days</strong><br>' + p.n + ' outages, typical length ' + esc(p.medText) +
          '<br>' + esc(p.where || '') + '<br>Last: ' + esc(p.lastText)).addTo(map);
      });
      map.on('mouseenter', 'cells', function () { map.getCanvas().style.cursor = 'pointer'; });
      map.on('mouseleave', 'cells', function () { map.getCanvas().style.cursor = ''; });
      var b = el.getAttribute('data-bounds');
      if (b) { var v = b.split(',').map(Number); map.fitBounds([[v[0], v[1]], [v[2], v[3]]], { padding: 30, duration: 0 }); }
    }
  });
})();
