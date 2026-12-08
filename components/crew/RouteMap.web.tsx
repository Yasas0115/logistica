import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';
import { c } from '@/constants/crew-theme';
import type { MapPoint } from './RouteMap';

interface Props {
  position: MapPoint | null;
  destination?: (MapPoint & { label?: string }) | null;
  zones?: unknown[];
  onPick?: (p: MapPoint) => void;
  picked?: MapPoint | null;
}

const fmt = (p: MapPoint) => `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`;

/** The browser build has no native map. It shows where the vehicle is as text. */
export function RouteMap({ position, destination }: Props) {
  return (
    <View style={[StyleSheet.absoluteFill, s.box]}>
      <Ionicons name="map-outline" size={40} color={c.sub} />
      <Text style={s.title}>The map shows on the phone</Text>
      <Text style={s.line}>{position ? `You: ${fmt(position)}` : 'Looking for GPS…'}</Text>
      {destination ? <Text style={s.line}>{`Going to ${destination.label ?? 'stop'}: ${fmt(destination)}`}</Text> : null}
    </View>
  );
}

const s = StyleSheet.create({
  box: { backgroundColor: '#E6E8E2', alignItems: 'center', justifyContent: 'center', gap: 6, padding: 20 },
  title: { fontSize: 15, fontWeight: '800', color: c.ink },
  line: { fontSize: 13, color: c.sub },
});
