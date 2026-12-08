import { useEffect, useRef } from 'react';
import { StyleSheet } from 'react-native';
import MapView, { Circle, Marker, Polyline, type MapPressEvent } from 'react-native-maps';
import { c } from '@/constants/crew-theme';

export interface MapPoint { lat: number; lng: number }
interface Props {
  position: MapPoint | null;
  destination?: (MapPoint & { label?: string }) | null;
  zones?: (MapPoint & { radiusM: number; name: string })[];
  /** Tap the map to drop a pin (used to choose a stop that is not a saved place). */
  onPick?: (p: MapPoint) => void;
  picked?: MapPoint | null;
}

export function RouteMap({ position, destination, zones = [], onPick, picked }: Props) {
  const ref = useRef<MapView>(null);
  const key = `${destination?.lat},${destination?.lng},${position ? 1 : 0}`;

  // Frame the vehicle and where it is going, when either changes (not on every GPS fix).
  useEffect(() => {
    const pts = [position, destination, picked].filter(Boolean).map((p) => ({ latitude: p!.lat, longitude: p!.lng }));
    if (pts.length === 0) return;
    if (pts.length === 1) ref.current?.animateToRegion({ ...pts[0]!, latitudeDelta: 0.01, longitudeDelta: 0.01 }, 400);
    else ref.current?.fitToCoordinates(pts, { edgePadding: { top: 80, right: 60, bottom: 80, left: 60 }, animated: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, picked?.lat, picked?.lng]);

  return (
    <MapView
      ref={ref}
      style={StyleSheet.absoluteFill}
      initialRegion={{ latitude: position?.lat ?? 7.8731, longitude: position?.lng ?? 80.7718, latitudeDelta: position ? 0.02 : 3, longitudeDelta: position ? 0.02 : 3 }}
      showsUserLocation
      showsMyLocationButton={false}
      onPress={onPick ? (e: MapPressEvent) => onPick({ lat: e.nativeEvent.coordinate.latitude, lng: e.nativeEvent.coordinate.longitude }) : undefined}
    >
      {zones.map((z) => (
        <Circle key={z.name + z.lat} center={{ latitude: z.lat, longitude: z.lng }} radius={z.radiusM}
          strokeColor={c.blue} fillColor="rgba(29,78,216,0.08)" strokeWidth={1.5} />
      ))}
      {position && destination ? (
        <Polyline coordinates={[{ latitude: position.lat, longitude: position.lng }, { latitude: destination.lat, longitude: destination.lng }]}
          strokeColor={c.blue} strokeWidth={4} lineDashPattern={[8, 6]} />
      ) : null}
      {destination ? <Marker coordinate={{ latitude: destination.lat, longitude: destination.lng }} title={destination.label} pinColor={c.orange} /> : null}
      {picked ? <Marker coordinate={{ latitude: picked.lat, longitude: picked.lng }} pinColor={c.orange} /> : null}
    </MapView>
  );
}
