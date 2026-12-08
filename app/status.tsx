import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { BackHeader, Banner, Button, Gap, H1, Screen, Sub } from '@/components/crew/ui';
import { c } from '@/constants/crew-theme';
import { useGps } from '@/lib/gps';
import { useShift } from '@/lib/shift';
import { messageOf } from '@/lib/errors';
import { useState } from 'react';

type Tile = { kind: string; title: string; sub: string; icon: keyof typeof Ionicons.glyphMap; danger?: boolean; note?: string };
const TILES: Tile[] = [
  { kind: 'fuel', title: 'Fuel fill', sub: 'Litres and receipt', icon: 'speedometer-outline' },
  { kind: 'breakdown', title: 'Breakdown', sub: 'Report a problem', icon: 'construct-outline', danger: true },
  { kind: 'garage', title: 'At garage', sub: 'Repair under way', icon: 'home-outline' },
  { kind: 'delay', title: 'Traffic delay', sub: 'Tell the office', icon: 'time-outline' },
  { kind: 'rest', title: 'Break', sub: 'Pause the trip', icon: 'pause-outline' },
  { kind: 'delay', title: 'Customer not there', sub: 'Cannot hand over', icon: 'person-outline', note: 'Customer not there' },
];

export default function Status() {
  const router = useRouter();
  const fix = useGps('status');
  const { detail, addEvent } = useShift();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const onHold = detail?.onHold;

  async function resume() {
    setBusy(true);
    setError('');
    try { await addEvent({ kind: 'resume', lat: fix?.lat, lng: fix?.lng }); router.replace('/home'); }
    catch (e) { setError(messageOf(e)); }
    finally { setBusy(false); }
  }

  return (
    <Screen>
      <BackHeader title="Update status" />
      <H1>Update status</H1>
      <Sub>Your location and the time are added automatically.</Sub>
      <Gap />
      {error ? <Banner tone="bad" title="Could not update">{error}</Banner> : null}
      {onHold ? <Banner tone="warn" title="You are stopped" action={<Button title="Back on the road" icon="play" onPress={resume} loading={busy} />}>Mark yourself moving again when you set off.</Banner> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        {TILES.map((t) => (
          <Pressable key={t.title} accessibilityRole="button"
            onPress={() => router.push({ pathname: '/event', params: { kind: t.kind, title: t.title, note: t.note ?? '' } })}
            style={{ width: '47.5%', backgroundColor: '#fff', borderRadius: 16, padding: 16, borderWidth: 1.5, borderColor: t.danger ? c.red : c.line, gap: 4, minHeight: 112 }}>
            <Ionicons name={t.icon} size={28} color={t.danger ? c.red : c.ink} />
            <Text style={{ fontSize: 17, fontWeight: '800', color: t.danger ? c.red : c.ink, marginTop: 8 }}>{t.title}</Text>
            <Text style={{ color: c.sub, fontSize: 13 }}>{t.sub}</Text>
          </Pressable>
        ))}
      </View>
    </Screen>
  );
}
