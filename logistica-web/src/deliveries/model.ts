export type DeliveryStatus = 'awaiting_location' | 'unassigned' | 'assigned' | 'on_the_way' | 'delivered' | 'cancelled';

/** One delivery as dispatch sees it (the server's deliveryView). */
export interface Delivery {
  id: string;
  reference: string;
  status: DeliveryStatus;
  customerName: string;
  customerPhone: string | null;
  items: string | null;
  address: string | null;
  location: { lat: number; lng: number } | null;
  driverNote: string | null;
  proposed: { lat: number; lng: number; accuracyM: number | null; address: string | null; note: string | null; at: string } | null;
  shift: { id: string; driverName: string; plate: string; makeModel: string } | null;
  stopSeq: number | null;
  linkOpenedAt: string | null;
  onTheWayAt: string | null;
  deliveredAt: string | null;
  deliveredNote: string | null;
  rating: number | null;
  feedback: string | null;
  createdAt: string;
}

export type Tone = 'ok' | 'info' | 'warn' | 'muted';

export const STATUS: Record<DeliveryStatus, { label: string; tone: Tone }> = {
  awaiting_location: { label: 'Waiting for customer', tone: 'warn' },
  unassigned: { label: 'Needs a vehicle', tone: 'warn' },
  assigned: { label: 'Scheduled', tone: 'muted' },
  on_the_way: { label: 'On the way', tone: 'info' },
  delivered: { label: 'Delivered', tone: 'ok' },
  cancelled: { label: 'Cancelled', tone: 'muted' },
};

export const isOpen = (d: Delivery) => d.status !== 'delivered' && d.status !== 'cancelled';

/** Something dispatch has to do: a spot to confirm, a customer to wait for, or a delivery with no vehicle. */
export const needsAttention = (d: Delivery) => isOpen(d) && (d.proposed != null || d.status === 'awaiting_location' || d.status === 'unassigned');

export type Filter = 'attention' | 'open' | 'road' | 'delivered' | 'cancelled';
export const FILTERS: { id: Filter; label: string }[] = [
  { id: 'open', label: 'Open' },
  { id: 'attention', label: 'Needs attention' },
  { id: 'road', label: 'On the road' },
  { id: 'delivered', label: 'Delivered' },
  { id: 'cancelled', label: 'Cancelled' },
];

const matchers: Record<Filter, (d: Delivery) => boolean> = {
  open: isOpen,
  attention: needsAttention,
  road: (d) => d.status === 'assigned' || d.status === 'on_the_way',
  delivered: (d) => d.status === 'delivered',
  cancelled: (d) => d.status === 'cancelled',
};

export function counts(list: Delivery[]): Record<Filter, number> {
  const out = {} as Record<Filter, number>;
  for (const f of FILTERS) out[f.id] = list.filter(matchers[f.id]).length;
  return out;
}

/** Search matches the reference, customer, address, driver and plate, ignoring case and spaces at the ends. */
export function filterDeliveries(list: Delivery[], filter: Filter, query: string): Delivery[] {
  const q = query.trim().toLowerCase();
  return list.filter((d) => {
    if (!matchers[filter](d)) return false;
    if (!q) return true;
    return [d.reference, d.customerName, d.address, d.shift?.driverName, d.shift?.plate, d.items]
      .some((v) => v?.toLowerCase().includes(q));
  });
}

/** Newest first. Replaces the delivery with the same id, or adds it. */
export function upsert(list: Delivery[], d: Delivery): Delivery[] {
  const rest = list.filter((x) => x.id !== d.id);
  return [d, ...rest].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.reference.localeCompare(a.reference, undefined, { numeric: true }));
}

/** The time worth showing in the table: when it was delivered, when it set off, or when it was created. */
export function whenOf(d: Delivery): { label: string; iso: string } {
  if (d.status === 'delivered' && d.deliveredAt) return { label: 'Delivered', iso: d.deliveredAt };
  if (d.status === 'on_the_way' && d.onTheWayAt) return { label: 'Left', iso: d.onTheWayAt };
  return { label: 'Created', iso: d.createdAt };
}

/**
 * Pull a point out of what dispatch pastes: "6.9201, 79.8673", a Google Maps link with @lat,lng, ?q=lat,lng
 * or !3dlat!4dlng, or "lat lng". Returns null when it is not clearly a point on Earth.
 */
export function parseCoordinates(text: string): { lat: number; lng: number } | null {
  const s = decodeURIComponent(text.trim().replace(/%(?![0-9a-f]{2})/gi, '%25'));
  const num = '(-?\\d{1,3}(?:\\.\\d+)?)';
  const patterns = [
    new RegExp(`!3d${num}!4d${num}`),
    new RegExp(`@${num},\\s*${num}`),
    new RegExp(`[?&](?:q|ll|query|destination)=${num}[,+ ]\\s*${num}`),
    new RegExp(`^${num}\\s*[,;\\s]\\s*${num}$`),
  ];
  for (const re of patterns) {
    const m = re.exec(s);
    if (!m) continue;
    const lat = Number(m[1]);
    const lng = Number(m[2]);
    if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng };
  }
  return null;
}
