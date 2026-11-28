// Geometry helpers: Google encoded polylines (1e5), point-in-polygon, distances.

export type LatLng = [number, number];

export function decodePolyline(s: string): LatLng[] {
  const out: LatLng[] = [];
  let i = 0, lat = 0, lng = 0;
  while (i < s.length) {
    for (let k = 0; k < 2; k++) {
      let shift = 0, result = 0, b: number;
      do {
        b = s.charCodeAt(i++) - 63;
        result |= (b & 31) << shift;
        shift += 5;
      } while (b >= 32);
      const d = result & 1 ? ~(result >> 1) : result >> 1;
      if (k === 0) lat += d; else lng += d;
    }
    out.push([lat / 1e5, lng / 1e5]);
  }
  return out;
}

export function encodePolyline(pts: LatLng[]): string {
  let out = '', pl = 0, pg = 0;
  const enc = (v: number) => {
    v = v < 0 ? ~(v << 1) : v << 1;
    while (v >= 0x20) { out += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; }
    out += String.fromCharCode(v + 63);
  };
  for (const [la, ln] of pts) {
    const a = Math.round(la * 1e5), b = Math.round(ln * 1e5);
    enc(a - pl); enc(b - pg); pl = a; pg = b;
  }
  return out;
}

export function decodePoint(s: string): LatLng | null {
  const pts = decodePolyline(s);
  return pts.length ? pts[0] : null;
}

/** Even-odd test across all rings, so holes and multipolygons both work. */
export function insideRings(pt: LatLng, rings: LatLng[][]): boolean {
  const [y, x] = pt;
  let c = false;
  for (const r of rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [yi, xi] = r[i];
      const [yj, xj] = r[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
  }
  return c;
}

export function bboxOf(rings: LatLng[][]): [number, number, number, number] {
  let a = 90, b = -90, c = 180, d = -180;
  for (const r of rings) for (const [y, x] of r) {
    if (y < a) a = y; if (y > b) b = y; if (x < c) c = x; if (x > d) d = x;
  }
  return [a, b, c, d];
}

/** Metres between two points (haversine). */
export function distanceM(a: LatLng, b: LatLng): number {
  const R = 6371000, toR = Math.PI / 180;
  const dLat = (b[0] - a[0]) * toR, dLng = (b[1] - a[1]) * toR;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * toR) * Math.cos(b[0] * toR) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Distance from a point to the nearest edge of a polygon, in metres (approximate, local projection). */
export function distanceToRingsM(pt: LatLng, rings: LatLng[][]): number {
  if (insideRings(pt, rings)) return 0;
  const k = Math.cos(pt[0] * Math.PI / 180) * 111320, m = 110540;
  let best = Infinity;
  for (const r of rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const ax = (r[j][1] - pt[1]) * k, ay = (r[j][0] - pt[0]) * m;
      const bx = (r[i][1] - pt[1]) * k, by = (r[i][0] - pt[0]) * m;
      const dx = bx - ax, dy = by - ay;
      const len = dx * dx + dy * dy;
      const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
      const d = Math.hypot(ax + t * dx, ay + t * dy);
      if (d < best) best = d;
    }
  }
  return best;
}

/** Web-mercator quadkey for a point at a zoom level. */
export function quadkey(lat: number, lng: number, z: number): string {
  const x = (lng + 180) / 360;
  const s = Math.sin(lat * Math.PI / 180);
  const y = 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
  const n = 2 ** z;
  const tx = Math.floor(x * n), ty = Math.floor(y * n);
  let q = '';
  for (let i = z; i > 0; i--) {
    let d = 0;
    const m = 1 << (i - 1);
    if (tx & m) d += 1;
    if (ty & m) d += 2;
    q += d;
  }
  return q;
}

/** Hotspot grid cell, about 250 m across. */
export const CELL_DEG = 0.0025;
export function cellOf(lat: number, lng: number): string {
  return `${Math.floor(lat / CELL_DEG)}:${Math.floor(lng / CELL_DEG)}`;
}
export function cellCenter(cell: string): LatLng {
  const [a, b] = cell.split(':').map(Number);
  return [(a + 0.5) * CELL_DEG, (b + 0.5) * CELL_DEG];
}
