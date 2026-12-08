import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Banner, Button, Card, Chip, Eyebrow, Gap, Plate } from '@/components/crew/ui';
import { RouteMap } from '@/components/crew/RouteMap';
import { c } from '@/constants/crew-theme';
import { messageOf } from '@/lib/errors';
import { useGps } from '@/lib/gps';
import { useShift } from '@/lib/shift';
import { PURPOSE_LABEL, confirm, elapsed, navigateTo } from '@/lib/ui-helpers';

const HOLD_TEXT = { breakdown: 'Breakdown', garage: 'At the garage', rest: 'On a break' } as const;

export default function Home() {
  const router = useRouter();
  const fix = useGps('home');
  const { detail, places, offline, arrive, cancelLeg, addEvent } = useShift();
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);

  if (!detail) return null;
  const { shift, legs, onHold } = detail;
  const leg = legs.find((l) => l.status === 'active') ?? null;
  const sentBack = shift.rejectReason && !shift.handover;

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await fn(); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  }

  const arrived = () => run(async () => {
    if (!fix) throw new Error('no fix');
    await arrive({ lat: fix.lat, lng: fix.lng, accuracyM: fix.accuracyM });
  });
  const resume = () => run(() => addEvent({ kind: 'resume', lat: fix?.lat, lng: fix?.lng }));
  const cancel = async () => {
    if (await confirm('Cancel this stop?', 'The distance you have driven stays recorded.', 'Cancel stop')) await run(cancelLeg);
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={{ flex: 1, minHeight: 200 }}>
        <RouteMap
          position={fix ? { lat: fix.lat, lng: fix.lng } : null}
          destination={leg ? { lat: leg.to.lat, lng: leg.to.lng, label: leg.to.label } : null}
          zones={places.filter((p) => p.canStartShift || p.canEndShift).map((p) => ({ lat: p.lat, lng: p.lng, radiusM: p.radiusM, name: p.name }))}
        />
        <SafeAreaView edges={['top']} style={s.overlay} pointerEvents="none">
          <View style={s.pillDark}><View style={s.dot} /><Text style={s.pillText}>On shift</Text><Text style={[s.pillText, s.timer]}>{elapsed(shift.startedAt, now)}</Text></View>
          <View style={s.pillLight}><Text style={{ fontWeight: '700', color: c.teal, fontSize: 12 }}>{offline ? 'Offline, saving' : 'Sharing live'}</Text></View>
        </SafeAreaView>
      </View>

      <SafeAreaView edges={['bottom']} style={s.sheet}>
        <ScrollView style={{ maxHeight: 460 }} contentContainerStyle={{ padding: 18 }} keyboardShouldPersistTaps="handled">
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 }}>
            <Plate>{shift.vehicle.plate}</Plate>
            <Text style={{ color: c.sub, flex: 1 }}>{shift.vehicle.makeModel}</Text>
            {onHold ? <Chip tone="warn" text={HOLD_TEXT[onHold]} icon="pause" /> : <Chip tone="info" text={leg ? 'Out for delivery' : 'Between stops'} icon="navigate" />}
          </View>

          {offline ? <Banner tone="warn" title="No connection">Your trip is still recorded and will sync when the signal returns.</Banner> : null}
          {sentBack ? <Banner tone="bad" title="Your manager sent the handover back">{shift.rejectReason}</Banner> : null}
          {onHold ? (
            <Banner tone="warn" title={HOLD_TEXT[onHold]} action={<Button title="Back on the road" icon="play" onPress={resume} loading={busy} />}>
              Your owner can see you are stopped.
            </Banner>
          ) : null}
          {error ? <Banner tone="bad" title="Could not do that">{error === 'no fix' ? 'Waiting for your GPS position. Try again in a moment.' : error}</Banner> : null}

          <View style={{ flexDirection: 'row', gap: 10, marginBottom: 12 }}>
            <Card style={{ flex: 1, padding: 12 }}><Eyebrow>Driven today</Eyebrow><Text style={s.big}>{`${shift.distanceKm.toFixed(1)} km`}</Text></Card>
            <Card style={{ flex: 1, padding: 12 }}><Eyebrow>Stops done</Eyebrow><Text style={s.big}>{String(shift.legsDone)}</Text></Card>
          </View>

          {leg ? (
            <View style={s.legCard}>
              <Eyebrow>{`${PURPOSE_LABEL[leg.purpose] ?? 'Stop'} · ${leg.from.label} to`}</Eyebrow>
              <Text style={s.dest}>{leg.to.label}</Text>
              <Gap h={12} />
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <View style={{ flex: 1 }}><Button title="Navigate" variant="outline" icon="navigate-outline" onPress={() => void navigateTo(leg.to.lat, leg.to.lng)} /></View>
                <View style={{ flex: 1 }}><Button title="Arrived" icon="flag" onPress={arrived} loading={busy} disabled={!fix} /></View>
              </View>
              <Button title="Cancel this stop" variant="ghost" onPress={cancel} disabled={busy} />
            </View>
          ) : (
            <View style={s.legCard}>
              <Eyebrow>No stop in progress</Eyebrow>
              <Text style={{ color: c.sub, marginBottom: 12 }}>Choose where you are going next. It can be any place, not only the next customer.</Text>
              <Button title="Choose next stop" icon="add" onPress={() => router.push('/next-stop')} disabled={!!onHold} />
            </View>
          )}

          <Gap h={12} />
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}><Button title="Update status" variant="outline" icon="options-outline" onPress={() => router.push('/status')} /></View>
            <View style={{ flex: 1 }}><Button title="End shift" variant="danger" icon="stop-outline" onPress={() => router.push('/handover')} /></View>
          </View>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const s = StyleSheet.create({
  overlay: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', justifyContent: 'space-between', padding: 14 },
  pillDark: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: c.ink, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 9 },
  pillText: { color: '#fff', fontWeight: '800', fontSize: 14 },
  timer: { fontVariant: ['tabular-nums'] },
  dot: { width: 9, height: 9, borderRadius: 5, backgroundColor: c.orange },
  pillLight: { backgroundColor: '#fff', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 9, alignSelf: 'flex-start' },
  sheet: { backgroundColor: c.bg, borderTopLeftRadius: 26, borderTopRightRadius: 26, marginTop: -22, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 14, elevation: 12 },
  big: { fontSize: 24, fontWeight: '800', color: c.ink },
  legCard: { backgroundColor: '#fff', borderRadius: 18, borderWidth: 1, borderColor: c.line, padding: 16 },
  dest: { fontSize: 26, fontWeight: '800', color: c.ink, letterSpacing: -0.3 },
});
