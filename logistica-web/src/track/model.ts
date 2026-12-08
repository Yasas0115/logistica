export type TrackState = 'awaiting_location' | 'scheduled' | 'on_the_way' | 'arriving' | 'delayed' | 'delivered' | 'cancelled';

/** What GET /public/track/:token returns. Mirrors the server's trackingView. */
export interface Tracking {
  reference: string;
  organization: string;
  customerName: string;
  state: TrackState;
  step: number;
  onBreak: boolean;
  etaMinutes: number | null;
  etaAt: string | null;
  stopsBefore: number | null;
  destination: { lat: number; lng: number; address: string | null; note: string | null } | null;
  proposed: { lat: number; lng: number; address: string | null; note: string | null; at: string } | null;
  vehicle: { plate: string; makeModel: string } | null;
  driver: { firstName: string; initials: string } | null;
  position: { lat: number; lng: number; at: string; stale: boolean } | null;
  updatedAt: string;
  deliveredAt: string | null;
  deliveredNote: string | null;
  feedback: { rating: number; comment: string | null } | null;
}

export const STEP_LABELS = ['Picked up', 'On the way', 'Arriving', 'Delivered'] as const;

export const hhmm = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export interface Headline {
  /** Big line, for example "Arriving at 10:42". */
  title: string;
  /** Smaller line under it. */
  detail: string;
  tone: 'live' | 'delay' | 'done' | 'muted';
  /** Small pill above the title. */
  badge: string;
}

export function headlineOf(t: Tracking): Headline {
  switch (t.state) {
    case 'awaiting_location':
      return { title: 'Where should we deliver?', detail: `${t.organization} asked you to confirm the drop-off spot.`, tone: 'muted', badge: 'Action needed' };
    case 'scheduled': {
      const before = t.stopsBefore ?? 0;
      const rest = 'We will show the time once the driver sets off.';
      return {
        title: t.vehicle ? 'Your delivery is scheduled' : 'We are getting your delivery ready',
        detail: before > 0 ? `${plural(before, 'stop', 'stops')} before yours. ${rest}` : rest,
        tone: 'muted',
        badge: 'Scheduled',
      };
    }
    case 'on_the_way':
    case 'arriving': {
      if (t.onBreak) {
        return { title: 'Driver is on a short break', detail: 'We will update the time when they are moving again.', tone: 'muted', badge: 'Paused' };
      }
      const badge = t.state === 'arriving' ? 'Arriving' : 'Live';
      if (!t.etaAt || t.etaMinutes == null) return { title: 'On the way', detail: 'Waiting for the vehicle’s location.', tone: 'live', badge };
      const before = t.stopsBefore ?? 0;
      const mins = t.state === 'arriving' && t.etaMinutes <= 2 ? 'Less than 2 minutes' : `About ${plural(t.etaMinutes, 'minute', 'minutes')}`;
      return { title: `Arriving at ${hhmm(t.etaAt)}`, detail: before > 0 ? `${mins} · ${plural(before, 'stop', 'stops')} before yours` : mins, tone: 'live', badge };
    }
    case 'delayed':
      return {
        title: 'Running late',
        detail: 'Your driver has been held up. We will show a new time as soon as they are moving again.',
        tone: 'delay',
        badge: 'Delayed',
      };
    case 'delivered':
      return { title: t.deliveredAt ? `Delivered at ${hhmm(t.deliveredAt)}` : 'Delivered', detail: t.deliveredNote ?? '', tone: 'done', badge: 'Delivered' };
    case 'cancelled':
      return { title: 'This delivery was cancelled', detail: `Please contact ${t.organization} if you were not expecting this.`, tone: 'muted', badge: 'Cancelled' };
  }
}

/** The four-step bar: which steps are reached, with the second one relabelled when delayed. */
export function stepsOf(t: Tracking): { label: string; reached: boolean; current: boolean; warn: boolean }[] {
  return STEP_LABELS.map((label, i) => ({
    label: i === 1 && t.state === 'delayed' ? 'Delayed' : label,
    reached: i <= t.step,
    current: i === t.step,
    warn: i === 1 && t.state === 'delayed',
  }));
}

/** Terminal states need no polling. */
export const isFinished = (s: TrackState) => s === 'delivered' || s === 'cancelled';

/** How soon to ask again: quickly while the vehicle moves, slowly while little can change, never when finished. */
export function pollDelayMs(s: TrackState | null): number | null {
  if (s == null) return 5000;
  if (isFinished(s)) return null;
  return s === 'on_the_way' || s === 'arriving' || s === 'delayed' ? 5000 : 15000;
}

export function agoText(nowMs: number, iso: string): string {
  const s = Math.max(0, Math.round((nowMs - Date.parse(iso)) / 1000));
  if (s < 5) return 'just now';
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  return `${Math.floor(s / 3600)} h ago`;
}
