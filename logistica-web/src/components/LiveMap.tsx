import { useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import { Circle, MapContainer, Marker, Polyline, TileLayer, Tooltip, useMap } from 'react-leaflet';
import { urgencyOf } from '../board/reducer.js';
import type { BoardShift, Place } from '../board/types.js';
import { statusOf } from './ShiftList.js';

const TONE_COLOR: Record<string, string> = { ok: '#16a34a', warn: '#d97706', alert: '#dc2626', muted: '#6b7280' };

function icon(s: BoardShift, now: number, selected: boolean) {
  const color = TONE_COLOR[statusOf(s, now).tone]!;
  return L.divIcon({
    className: 'vehicle-icon',
    iconSize: [0, 0],
    html: `<div class="vehicle-pin ${selected ? 'sel' : ''}" style="--c:${color}"><span class="vehicle-dot"></span><span class="vehicle-plate">${escapeHtml(s.vehicle.plate)}</span></div>`,
  });
}

const escapeHtml = (v: string) =>
  v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Frames all vehicles the first time any appear, and follows the selected one. */
function Camera({ shifts, selected }: { shifts: BoardShift[]; selected: string | null }) {
  const map = useMap();
  const framed = useRef(false);
  const last = useRef<string | null>(null);

  useEffect(() => {
    const pts = shifts.filter((s) => s.position).map((s) => [s.position!.lat, s.position!.lng] as [number, number]);
    if (!framed.current && pts.length) {
      framed.current = true;
      map.fitBounds(L.latLngBounds(pts).pad(0.3), { maxZoom: 15 });
    }
  }, [shifts, map]);

  useEffect(() => {
    if (selected && selected !== last.current) {
      const p = shifts.find((s) => s.id === selected)?.position;
      if (p) map.flyTo([p.lat, p.lng], Math.max(map.getZoom(), 14), { duration: 0.6 });
    }
    last.current = selected;
  }, [selected, shifts, map]);

  return null;
}

function FitButton({ shifts }: { shifts: BoardShift[] }) {
  const map = useMap();
  return (
    <button
      className="map-btn"
      onClick={() => {
        const pts = shifts.filter((s) => s.position).map((s) => [s.position!.lat, s.position!.lng] as [number, number]);
        if (pts.length) map.fitBounds(L.latLngBounds(pts).pad(0.3), { maxZoom: 15 });
      }}
    >
      Show all vehicles
    </button>
  );
}

interface Props {
  shifts: BoardShift[]; places: Place[]; trails: Record<string, [number, number][]>; now: number;
  selected: string | null; onSelect: (id: string) => void;
}

// Sri Lanka, until the first vehicle appears.
const DEFAULT_CENTER: [number, number] = [7.8731, 80.7718];

export function LiveMap({ shifts, places, trails, now, selected, onSelect }: Props) {
  const trail = selected ? trails[selected] : undefined;
  const sel = useMemo(() => shifts.find((s) => s.id === selected), [shifts, selected]);
  return (
    <MapContainer center={DEFAULT_CENTER} zoom={8} className="map" zoomControl>
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        maxZoom={19}
      />
      <Camera shifts={shifts} selected={selected} />

      {places.filter((p) => p.canStartShift || p.canEndShift).map((p) => (
        <Circle key={p.id} center={[p.lat, p.lng]} radius={p.radiusM} pathOptions={{ color: '#2563eb', weight: 1.5, fillOpacity: 0.08 }}>
          <Tooltip sticky>{p.name}</Tooltip>
        </Circle>
      ))}

      {trail && trail.length > 1 && <Polyline positions={trail} pathOptions={{ color: '#2563eb', weight: 4, opacity: 0.7 }} />}

      {shifts.filter((s) => s.position).map((s) => (
        <Marker
          key={s.id}
          position={[s.position!.lat, s.position!.lng]}
          icon={icon(s, now, s.id === selected)}
          zIndexOffset={s.id === selected ? 1000 : urgencyOf(s, now) === 'ok' ? 0 : 500}
          eventHandlers={{ click: () => onSelect(s.id) }}
        />
      ))}
      {sel?.handover && !sel.handover.parkedInYard && (
        <Circle center={[sel.handover.lat, sel.handover.lng]} radius={30} pathOptions={{ color: '#dc2626', dashArray: '4' }} />
      )}
      <FitButton shifts={shifts} />
    </MapContainer>
  );
}
