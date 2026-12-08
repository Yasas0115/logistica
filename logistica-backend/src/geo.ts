const R = 6_371_000;
const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in metres. */
export function haversineM(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const dLat = rad(bLat - aLat);
  const dLng = rad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Is a point inside a place's circle? GPS drifts, so the reported accuracy
 * (capped at 100 m) is added to the radius.
 */
export function insideCircle(
  lat: number, lng: number, place: { lat: number; lng: number; radius_m: number }, accuracyM = 0,
): boolean {
  return haversineM(lat, lng, place.lat, place.lng) <= place.radius_m + Math.min(Math.max(accuracyM, 0), 100);
}
