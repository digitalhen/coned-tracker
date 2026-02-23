import polyline from '@mapbox/polyline';

/**
 * Decode a Google Encoded Polyline point string to [lat, lng].
 * Returns null if decoding fails.
 */
export function decodePoint(encoded: string): [number, number] | null {
  try {
    const points = polyline.decode(encoded);
    if (points.length > 0) {
      return [points[0][0], points[0][1]];
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Decode a Google Encoded Polyline area string to an array of [lat, lng] pairs.
 * Returns null if decoding fails.
 */
export function decodeArea(encoded: string): [number, number][] | null {
  try {
    const points = polyline.decode(encoded);
    return points.length > 0 ? points as [number, number][] : null;
  } catch {
    return null;
  }
}
