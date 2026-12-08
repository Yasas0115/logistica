import { useMemo, useState } from 'react';
import { ApiError, api } from '../session.js';
import type { Place } from '../board/types.js';
import { parseCoordinates, type Delivery } from './model.js';
import { PinMap } from './PinMap.js';
import { CopyField } from './CopyField.js';

type Mode = 'place' | 'pin' | 'paste' | 'ask';
const MODES: { id: Mode; label: string }[] = [
  { id: 'place', label: 'Saved place' },
  { id: 'pin', label: 'Drop a pin' },
  { id: 'paste', label: 'Paste a link' },
  { id: 'ask', label: 'Ask customer' },
];

interface Props {
  places: Place[];
  onCreated: (d: Delivery) => void;
  onClose: () => void;
}

export function NewDelivery({ places, onCreated, onClose }: Props) {
  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  const [items, setItems] = useState('');
  const [address, setAddress] = useState('');
  const [note, setNote] = useState('');
  const [mode, setMode] = useState<Mode>('place');
  const [pin, setPin] = useState<[number, number] | null>(null);
  const [pasted, setPasted] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<{ delivery: Delivery; url: string } | null>(null);

  // Customers' own places first, then the rest by name.
  const sortedPlaces = useMemo(
    () => [...places].sort((a, b) => Number(b.kind === 'customer') - Number(a.kind === 'customer') || a.name.localeCompare(b.name)),
    [places],
  );
  const fallback: [number, number] | null = places[0] ? [places[0].lat, places[0].lng] : null;

  const parsed = mode === 'paste' && pasted.trim() ? parseCoordinates(pasted) : null;
  const point = mode === 'ask' ? null : mode === 'paste' ? (parsed ? ([parsed.lat, parsed.lng] as [number, number]) : null) : pin;
  const ready = customerName.trim().length >= 2 && (mode === 'ask' || point != null);

  function choose(next: Mode) {
    setMode(next);
    setError('');
  }

  async function submit() {
    setBusy(true);
    setError('');
    try {
      const r = await api<{ delivery: Delivery; trackingUrl: string }>('/deliveries', {
        method: 'POST',
        body: JSON.stringify({
          customerName: customerName.trim(),
          ...(phone.trim() ? { customerPhone: phone.trim() } : {}),
          ...(items.trim() ? { items: items.trim() } : {}),
          ...(address.trim() ? { address: address.trim() } : {}),
          ...(note.trim() ? { driverNote: note.trim() } : {}),
          ...(point ? { lat: point[0], lng: point[1] } : {}),
        }),
      });
      onCreated(r.delivery);
      setCreated({ delivery: r.delivery, url: r.trackingUrl });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  if (created) {
    const d = created.delivery;
    return (
      <section className="dl-pane" aria-label="Delivery created">
        <div className="dl-pane-head"><h2>Delivery {d.reference} created</h2><button className="x" onClick={onClose} aria-label="Close">×</button></div>
        <div className="dl-pane-body">
          <div className="banner">
            <b>{d.customerName}</b>
            <div className="muted">{d.status === 'awaiting_location' ? 'Waiting for the customer to share the drop-off spot.' : d.address || 'Drop-off set. Ready to put on a vehicle.'}</div>
          </div>
          <h3>Tracking link</h3>
          <CopyField value={created.url} />
          <p className="muted small">
            Send this to the customer by SMS or WhatsApp. It is shown only now: if it is lost, make a new one from the delivery.
            {d.status === 'awaiting_location' && ' They will be asked to confirm where to deliver, and you approve the spot before a driver is sent.'}
          </p>
        </div>
        <div className="dl-pane-foot"><button className="btn primary wide" onClick={onClose}>Done</button></div>
      </section>
    );
  }

  return (
    <section className="dl-pane" aria-label="New delivery">
      <div className="dl-pane-head"><h2>New delivery</h2><button className="x" onClick={onClose} aria-label="Close">×</button></div>
      <div className="dl-pane-body">
        <label>Customer
          <input value={customerName} onChange={(e) => setCustomerName(e.target.value)} maxLength={120} placeholder="For example: Harbour Pharmacy" autoFocus />
        </label>
        <div className="dl-two">
          <label>Mobile (optional)
            <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="+94 77 123 4567" />
          </label>
          <label>Items (optional)
            <input value={items} onChange={(e) => setItems(e.target.value)} maxLength={300} placeholder="12 cartons" />
          </label>
        </div>

        <h3>Drop-off location</h3>
        <div className="dl-seg" role="tablist" aria-label="How to set the location">
          {MODES.map((m) => (
            <button key={m.id} role="tab" aria-selected={mode === m.id} className={mode === m.id ? 'on' : ''} onClick={() => choose(m.id)}>{m.label}</button>
          ))}
        </div>

        {mode === 'place' && (
          <div className="dl-places" role="listbox" aria-label="Saved places">
            {sortedPlaces.length === 0 && <p className="muted small">No saved places yet. Drop a pin instead.</p>}
            {sortedPlaces.map((p) => {
              const on = pin != null && pin[0] === p.lat && pin[1] === p.lng;
              return (
                <button key={p.id} role="option" aria-selected={on} className={`dl-place ${on ? 'on' : ''}`}
                  onClick={() => { setPin([p.lat, p.lng]); if (!address.trim()) setAddress(p.name); }}>
                  <b>{p.name}</b><span className="muted small">{p.kind}</span>
                </button>
              );
            })}
          </div>
        )}
        {mode === 'pin' && <p className="muted small">Click the map to drop a pin, then drag it to fine-tune.</p>}
        {mode === 'paste' && (
          <>
            <label>Google Maps link or coordinates
              <input value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder="https://maps.google.com/…  or  6.9201, 79.8673" />
            </label>
            {pasted.trim() && !parsed && <div className="error">We could not find a point in that. Paste the full link, or latitude and longitude.</div>}
            {parsed && <p className="muted small">Found {parsed.lat.toFixed(5)}, {parsed.lng.toFixed(5)}.</p>}
          </>
        )}
        {mode === 'ask' && (
          <div className="banner">
            The customer opens the link and drops a pin. You review it before the delivery can go on a vehicle.
          </div>
        )}

        {mode !== 'ask' && (
          <>
            <div className="dl-minimap"><PinMap value={point} fallback={fallback} onChange={mode === 'pin' ? (p) => setPin(p) : undefined} /></div>
            <label>Address or landmark (optional)
              <input value={address} onChange={(e) => setAddress(e.target.value)} maxLength={200} placeholder="14 Mill Road, Dehiwala" />
            </label>
          </>
        )}
        <label>Note for the driver (optional)
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="Back door, ring twice" />
        </label>
        {error && <div className="error" role="alert">{error}</div>}
      </div>
      <div className="dl-pane-foot">
        <button className="btn primary wide" disabled={!ready || busy} onClick={() => void submit()}>
          {busy ? 'Creating…' : mode === 'ask' ? 'Create and get link' : 'Create delivery'}
        </button>
      </div>
    </section>
  );
}
