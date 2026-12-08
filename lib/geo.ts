const R = 6_371_000;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversineM(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const dLat = rad(bLat - aLat);
  const dLng = rad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Same rule as the server: the GPS accuracy (up to 100 m) widens the circle. */
export function insideCircle(
  lat: number, lng: number, place: { lat: number; lng: number; radiusM: number }, accuracyM = 0,
): boolean {
  return haversineM(lat, lng, place.lat, place.lng) <= place.radiusM + Math.min(Math.max(accuracyM, 0), 100);
}

export function nearestPlace<T extends { lat: number; lng: number }>(lat: number, lng: number, places: T[]): T | null {
  let best: T | null = null;
  let bestD = Infinity;
  for (const p of places) {
    const d = haversineM(lat, lng, p.lat, p.lng);
    if (d < bestD) { best = p; bestD = d; }
  }
  return best;
}

export function formatDistance(m: number): string {
  return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;
}
