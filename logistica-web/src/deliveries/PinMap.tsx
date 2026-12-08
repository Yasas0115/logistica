import { useEffect } from 'react';
import L from 'leaflet';
import { Circle, MapContainer, Marker, TileLayer, useMap, useMapEvents } from 'react-leaflet';

type Pt = [number, number];

const icon = (cls: string) => L.divIcon({ className: 'dl-icon', iconSize: [0, 0], html: `<div class="dl-pin ${cls}"><span></span></div>` });
const dropIcon = icon('drop');
const proposedIcon = icon('proposed');

/** Frames the points whenever the set of points changes, not on every redraw. */
function Frame({ points, fallback }: { points: Pt[]; fallback: Pt | null }) {
  const map = useMap();
  const key = points.map((p) => p.join(',')).join('|');
  useEffect(() => {
    if (points.length === 1) map.setView(points[0]!, Math.max(map.getZoom(), 16));
    else if (points.length > 1) map.fitBounds(L.latLngBounds(points).pad(0.4), { maxZoom: 17 });
    else if (fallback) map.setView(fallback, 13);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return null;
}

function Keep() {
  const map = useMap();
  useEffect(() => {
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(map.getContainer());
    return () => ro.disconnect();
  }, [map]);
  return null;
}

function Clicks({ onPick }: { onPick: (p: Pt) => void }) {
  useMapEvents({ click: (e) => onPick([e.latlng.lat, e.latlng.lng]) });
  return null;
}

interface Props {
  /** The drop-off point. */
  value: Pt | null;
  /** A point the customer shared, drawn differently. */
  proposed?: Pt | null;
  /** When given, the map can be clicked and the pin dragged. */
  onChange?: (p: Pt) => void;
  /** Used to centre the map while there is no point yet. */
  fallback?: Pt | null;
  radiusM?: number;
}

export function PinMap({ value, proposed, onChange, fallback = null, radiusM }: Props) {
  const points = [value, proposed].filter((p): p is Pt => !!p);
  return (
    <MapContainer center={value ?? proposed ?? fallback ?? [7.8731, 80.7718]} zoom={value || proposed ? 16 : 8} className="dl-map">
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        maxZoom={19}
      />
      <Keep />
      <Frame points={points} fallback={fallback} />
      {onChange && <Clicks onPick={onChange} />}
      {value && radiusM && <Circle center={value} radius={radiusM} pathOptions={{ color: '#f26a1b', weight: 1.5, dashArray: '4 4', fillOpacity: 0.1 }} />}
      {value && (
        <Marker
          position={value}
          icon={dropIcon}
          draggable={!!onChange}
          interactive={!!onChange}
          eventHandlers={onChange ? { dragend: (e) => { const p = (e.target as L.Marker).getLatLng(); onChange([p.lat, p.lng]); } } : {}}
        />
      )}
      {proposed && <Marker position={proposed} icon={proposedIcon} interactive={false} />}
    </MapContainer>
  );
}
