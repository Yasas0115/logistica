import { useEffect, useState, type ReactNode } from 'react';
import { sendFeedback, shareLocation } from './api.js';
import { agoText, headlineOf, stepsOf, type Tracking } from './model.js';
import { PickMap, TrackMap } from './TrackMap.js';
import { useTracking } from './useTracking.js';

function useNow(everyMs: number) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}

const errText = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Something went wrong. Please try again.');

export function TrackingPage({ token }: { token: string }) {
  const { data, status, offline, apply } = useTracking(token);
  const [changing, setChanging] = useState(false);
  const now = useNow(1000);

  useEffect(() => {
    document.title = data ? `Track delivery ${data.reference}` : 'Track your delivery';
  }, [data?.reference]);

  if (status === 'loading') return <div className="trk-center muted">Loading your delivery…</div>;
  if (status === 'ended' || !data) {
    return (
      <div className="trk-center">
        <div className="trk-ended">
          <span className="trk-logo" />
          <h1>This tracking link has ended</h1>
          <p className="muted">It may have expired or been replaced. If you are expecting a delivery, ask the sender for a new link.</p>
        </div>
      </div>
    );
  }

  const picking = data.state === 'awaiting_location' || changing;
  const dest = data.destination;
  const pin: [number, number] | null = dest ? [dest.lat, dest.lng] : null;

  return (
    <div className="trk">
      <div className="trk-top">
        <span className="trk-chip"><span className="trk-logo" /> LOGISTICA</span>
        <span className="trk-chip">Order <b className="mono">{data.reference}</b></span>
      </div>
      {offline && <div className="trk-offline" role="status">No connection. Showing the last update.</div>}

      {picking ? (
        <ShareLocation
          key={changing ? 'change' : 'first'}
          t={data}
          token={token}
          onSaved={(t) => { apply(t); setChanging(false); }}
          onCancel={data.state === 'awaiting_location' ? undefined : () => setChanging(false)}
        />
      ) : (
        <>
          <TrackMap
            drop={pin}
            vehicle={data.position ? { at: [data.position.lat, data.position.lng], plate: data.vehicle?.plate ?? '', stale: data.position.stale } : null}
          />
          <div className="trk-sheet">
            <div className="trk-grab" />
            {data.state === 'delivered' ? (
              <Delivered t={data} token={token} onChange={apply} />
            ) : data.state === 'cancelled' ? (
              <Summary t={data}><p className="trk-foot">This tracking link no longer shows a vehicle.</p></Summary>
            ) : (
              <Summary t={data} now={now} onChange={() => setChanging(true)} />
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** Headline, progress, vehicle and where it goes. Used while the delivery is still ahead of the customer. */
function Summary({ t, now, onChange, children }: { t: Tracking; now?: number; onChange?: () => void; children?: ReactNode }) {
  const h = headlineOf(t);
  const steps = stepsOf(t);
  const pos = t.position;
  return (
    <>
      <div className="trk-row">
        <span className={`trk-badge ${h.tone}`}>{h.tone === 'live' && <i className="trk-pulse" />}{h.badge}</span>
        {pos && now != null && (
          <span className="muted small">{pos.stale ? `Last seen ${agoText(now, pos.at)}` : `Updated ${agoText(now, pos.at)}`}</span>
        )}
      </div>
      <h1 className="trk-title">{h.title}</h1>
      {h.detail && <p className="trk-detail">{h.detail}</p>}

      {t.state !== 'cancelled' && (
        <ol className="trk-steps" aria-label="Delivery progress">
          {steps.map((s) => (
            <li key={s.label} className={`${s.reached ? 'on' : ''} ${s.current ? 'now' : ''} ${s.warn ? 'warn' : ''}`}>
              <span className="trk-bar" />
              {s.label}
            </li>
          ))}
        </ol>
      )}

      {t.vehicle && (
        <div className="trk-card">
          <div className="trk-line">
            <span className="trk-plate mono">{t.vehicle.plate}</span>
            <span className="muted small">{t.vehicle.makeModel}</span>
          </div>
          {t.driver && (
            <div className="trk-line top">
              <span className="trk-avatar">{t.driver.initials}</span>
              <span><b>{t.driver.firstName}</b><br /><span className="muted small">Your driver</span></span>
            </div>
          )}
        </div>
      )}

      {t.destination && (
        <div className="trk-card">
          <div className="trk-line">
            <span className="trk-pinicon" aria-hidden>📍</span>
            <span className="grow">
              <b>{t.destination.address || 'Drop-off location'}</b>
              {t.destination.note && <><br /><span className="muted small">{t.destination.note}</span></>}
            </span>
            {onChange && <button className="trk-btn small" onClick={onChange}>Change</button>}
          </div>
          {t.proposed && <p className="trk-pending">Your new spot was sent to {t.organization}. The driver keeps going to the old one until they confirm.</p>}
        </div>
      )}

      {children ?? <p className="trk-foot">The driver&rsquo;s position is shown only while your delivery is on the way.</p>}
    </>
  );
}

function ShareLocation({ t, token, onSaved, onCancel }: { t: Tracking; token: string; onSaved: (t: Tracking) => void; onCancel?: () => void }) {
  const start = t.proposed ?? t.destination;
  const [pin, setPin] = useState<[number, number] | null>(start ? [start.lat, start.lng] : null);
  const [accuracy, setAccuracy] = useState<number | undefined>();
  const [address, setAddress] = useState(start?.address ?? '');
  const [note, setNote] = useState(start?.note ?? '');
  const [focus, setFocus] = useState(0);
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState('');

  function useMyLocation() {
    if (!navigator.geolocation) return setError('This browser cannot share a location. Move the pin on the map instead.');
    setLocating(true);
    setError('');
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setPin([p.coords.latitude, p.coords.longitude]);
        setAccuracy(Math.round(p.coords.accuracy));
        setFocus((n) => n + 1);
        setLocating(false);
      },
      () => {
        setLocating(false);
        setError('We could not get your location. Allow location access, or move the pin on the map instead.');
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 },
    );
  }

  async function confirm() {
    if (!pin) return;
    setBusy(true);
    setError('');
    try {
      onSaved(await shareLocation(token, {
        lat: pin[0], lng: pin[1],
        ...(accuracy != null ? { accuracyM: accuracy } : {}),
        ...(address.trim() ? { address: address.trim() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      }));
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }

  const sent = t.state === 'awaiting_location' && !!t.proposed && !onCancel;
  return (
    <>
      <PickMap value={pin} focus={focus} onChange={(p) => { setPin(p); setAccuracy(undefined); }} />
      <div className="trk-sheet">
      <div className="trk-grab" />
      <h1 className="trk-title">{onCancel ? 'Change the drop-off spot' : 'Where should we deliver?'}</h1>
      <p className="trk-detail">{t.organization} asked you to confirm the drop-off spot for order {t.reference}.</p>

      {sent && (
        <div className="trk-ok" role="status">
          <b>Thanks, we have your spot.</b> {t.organization} will confirm it shortly. You can still move the pin and send it again.
        </div>
      )}

      <button className="trk-btn wide" onClick={useMyLocation} disabled={locating}>
        {locating ? 'Finding you…' : 'Use my current location'}
      </button>
      <p className="trk-hint">{pin ? (accuracy != null ? `Pin set from your phone, within ${accuracy} m. Drag it to adjust.` : 'Drag the pin, or tap the map, to adjust.') : 'Tap the map to drop a pin, or use your current location.'}</p>

      <label className="trk-label">Address or landmark
        <input value={address} onChange={(e) => setAddress(e.target.value)} maxLength={200} placeholder="For example: 14 Mill Road" />
      </label>
      <label className="trk-label">Note for the driver
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="For example: Back door, ring twice" />
      </label>

      {error && <div className="error" role="alert">{error}</div>}
      <button className="trk-btn primary wide" onClick={() => void confirm()} disabled={!pin || busy}>
        {busy ? 'Sending…' : sent ? 'Send again' : 'Confirm location'}
      </button>
      {onCancel && <button className="trk-btn ghost wide" onClick={onCancel}>Keep the current spot</button>}
      <p className="trk-foot">Only {t.organization} and the driver of this delivery can see it. {t.organization} checks it before the driver is sent there.</p>
      </div>
    </>
  );
}

function Delivered({ t, token, onChange }: { t: Tracking; token: string; onChange: (t: Tracking) => void }) {
  const h = headlineOf(t);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function send() {
    setBusy(true);
    setError('');
    try {
      onChange(await sendFeedback(token, { rating, ...(comment.trim() ? { comment: comment.trim() } : {}) }));
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="trk-done">
        <span className="trk-check" aria-hidden>✓</span>
        <div>
          <h1 className="trk-title">{h.title}</h1>
          {h.detail && <p className="trk-detail tight">{h.detail}</p>}
        </div>
      </div>
      {t.vehicle && t.driver && (
        <p className="trk-detail">Delivered by <b>{t.driver.firstName}</b> in <span className="mono">{t.vehicle.plate}</span> for {t.organization}.</p>
      )}

      {t.feedback ? (
        <div className="trk-ok" role="status">
          <b>Thanks for your feedback.</b>
          <div className="trk-stars static" aria-label={`${t.feedback.rating} out of 5`}>{[1, 2, 3, 4, 5].map((n) => <span key={n} className={n <= t.feedback!.rating ? 'on' : ''}>★</span>)}</div>
          {t.feedback.comment && <p className="trk-detail tight">&ldquo;{t.feedback.comment}&rdquo;</p>}
        </div>
      ) : (
        <>
          <h3 className="trk-q">How was your delivery?</h3>
          <div className="trk-stars" role="radiogroup" aria-label="Rating">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} role="radio" aria-checked={rating === n} aria-label={`${n} ${n === 1 ? 'star' : 'stars'}`} className={n <= rating ? 'on' : ''} onClick={() => setRating(n)}>★</button>
            ))}
          </div>
          <label className="trk-label">Add a comment (optional)
            <input value={comment} onChange={(e) => setComment(e.target.value)} maxLength={500} placeholder="For example: Arrived earlier than expected" />
          </label>
          {error && <div className="error" role="alert">{error}</div>}
          <button className="trk-btn primary wide" onClick={() => void send()} disabled={rating === 0 || busy}>{busy ? 'Sending…' : 'Send feedback'}</button>
        </>
      )}
      <p className="trk-foot">Your driver&rsquo;s location is no longer shared.</p>
    </>
  );
}
