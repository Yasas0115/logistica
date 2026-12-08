export const fmtKm = (km: number) => `${km.toFixed(1)} km`;

export function ago(now: number, iso: string): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min ago`;
}

export const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export const HOLD_LABEL: Record<string, string> = { breakdown: 'Breakdown', garage: 'At garage', rest: 'Resting' };
export const PURPOSE_LABEL: Record<string, string> = {
  delivery: 'Delivery', pickup: 'Pickup', transfer: 'Transfer', return: 'Return', other: 'Trip',
};
export const EVENT_LABEL: Record<string, string> = {
  fuel: 'Fuel stop', breakdown: 'Breakdown', garage: 'Garage', delay: 'Delay', rest: 'Rest', resume: 'Back on the road',
};
