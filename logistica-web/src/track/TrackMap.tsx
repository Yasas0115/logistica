import { useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import { MapContainer, Marker, Polyline, TileLayer, useMap, useMapEvents } from 'react-leaflet';

type Pt = [number, number];

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const dropIcon = L.divIcon({
  className: 'trk-icon',
  iconSize: [0, 0],
  html: '<div class="trk-drop"><span></span></div>',
});

const vehicleIcon = (plate: string, stale: boolean) =>
  L.divIcon({
    className: 'trk-icon',
    iconSize: [0, 0],
    html: `<div class="trk-veh ${stale ? 'stale' : ''}"><span class="trk-veh-plate">${esc(plate)}</span><span class="trk-veh-dot"></span></div>`,
  });

/** Frames the drop-off and the vehicle. Re-frames only when the vehicle leaves the view, so panning is never fought. */
function Frame({ drop, vehicle }: { drop: Pt | null; vehicle: Pt | null }) {
  const map = useMap();
  const framedFor = useRef('');
  const key = `${drop?.join(',') ?? ''}|${vehicle ? 'v' : ''}`;
  useEffect(() => {
    const pts = [drop, vehicle].filter((p): p is Pt => !!p);
    if (pts.length === 0) return;
    const fresh = framedFor.current !== key;
    if (fresh || (vehicle && !map.getBounds().pad(-0.1).contains(vehicle))) {
      framedFor.current = key;
      if (pts.length === 1) map.setView(pts[0]!, 16);
      else map.fitBounds(L.latLngBounds(pts).pad(0.35), { maxZoom: 16, paddingBottomRight: [0, 40] });
    }
  }, [key, drop, vehicle, map]);
  return null;
}

/** The sheet below the map changes height, so the map is told whenever its own box changes. */
function KeepSized() {
  const map = useMap();
  useEffect(() => {
    const el = map.getContainer();
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(el);
    return () => ro.disconnect();
  }, [map]);
  return null;
}

const Tiles = () => (
  <TileLayer
    attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
    maxZoom={19}
  />
);

/** Where the delivery goes and, while it is on its way, where the vehicle is. */
export function TrackMap({ drop, vehicle }: { drop: Pt | null; vehicle: { at: Pt; plate: string; stale: boolean } | null }) {
  const icon = useMemo(() => (vehicle ? vehicleIcon(vehicle.plate, vehicle.stale) : null), [vehicle?.plate, vehicle?.stale]);
  return (
    <MapContainer center={drop ?? [7.8731, 80.7718]} zoom={drop ? 16 : 8} className="trk-map" zoomControl={false} attributionControl>
      <Tiles />
      <KeepSized />
      <Frame drop={drop} vehicle={vehicle?.at ?? null} />
      {drop && vehicle && <Polyline positions={[vehicle.at, drop]} pathOptions={{ color: '#1d4ed8', weight: 5, opacity: 0.8, dashArray: '2 10', lineCap: 'round' }} />}
      {drop && <Marker position={drop} icon={dropIcon} interactive={false} />}
      {vehicle && icon && <Marker position={vehicle.at} icon={icon} interactive={false} />}
    </MapContainer>
  );
}

/** A map where the customer places or drags the delivery pin. */
export function PickMap({ value, focus, onChange }: { value: Pt | null; focus: number; onChange: (p: Pt) => void }) {
  return (
    <MapContainer center={value ?? [7.8731, 80.7718]} zoom={value ? 17 : 8} className="trk-map" zoomControl={false}>
      <Tiles />
      <KeepSized />
      <Picker value={value} focus={focus} onChange={onChange} />
    </MapContainer>
  );
}

function Picker({ value, focus, onChange }: { value: Pt | null; focus: number; onChange: (p: Pt) => void }) {
  const map = useMap();
  useMapEvents({ click: (e) => onChange([e.latlng.lat, e.latlng.lng]) });
  // `focus` changes when the position was set from outside (the phone's GPS), so the map follows it.
  useEffect(() => {
    if (value && focus > 0) map.setView(value, Math.max(map.getZoom(), 17));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);
  if (!value) return null;
  return (
    <Marker
      position={value}
      icon={dropIcon}
      draggable
      eventHandlers={{
        dragend: (e) => {
          const p = (e.target as L.Marker).getLatLng();
          onChange([p.lat, p.lng]);
        },
      }}
    />
  );
}
