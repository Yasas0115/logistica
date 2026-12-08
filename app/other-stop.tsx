import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Platform, View } from 'react-native';
import { BackHeader, Banner, Button, Field, Gap, H1, Screen, Sub } from '@/components/crew/ui';
import { RouteMap } from '@/components/crew/RouteMap';
import { messageOf } from '@/lib/errors';
import { useGps } from '@/lib/gps';
import { useShift } from '@/lib/shift';
import type { LegPurpose } from '@/lib/types';

/** A stop that is not a saved place: a customer's gate, a roadside job. Tap the map to place the pin. */
export default function OtherStop() {
  const router = useRouter();
  const params = useLocalSearchParams<{ purpose?: string }>();
  const purpose = (params.purpose as LegPurpose) || 'other';
  const fix = useGps('other-stop');
  const { startLeg } = useShift();
  const [label, setLabel] = useState('');
  const [pin, setPin] = useState<{ lat: number; lng: number } | null>(null);
  const [latText, setLatText] = useState('');
  const [lngText, setLngText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const web = Platform.OS === 'web';
  const point = web ? (Number.isFinite(parseFloat(latText)) && Number.isFinite(parseFloat(lngText)) ? { lat: parseFloat(latText), lng: parseFloat(lngText) } : null) : pin;
  const valid = !!point && Math.abs(point.lat) <= 90 && Math.abs(point.lng) <= 180 && label.trim().length >= 2;

  async function go() {
    if (!point) return;
    setBusy(true);
    setError('');
    try {
      await startLeg({ toLat: point.lat, toLng: point.lng, toLabel: label.trim(), purpose });
      router.replace('/home');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen footer={<Button title="Start this stop" icon="navigate" onPress={go} loading={busy} disabled={!valid} />}>
      <BackHeader title="Somewhere else" />
      <H1>Name the stop</H1>
      <Sub>{web ? 'Enter the coordinates of the stop.' : 'Give it a name, then tap the map where you are going.'}</Sub>
      <Gap />
      {error ? <Banner tone="bad" title="Could not start the stop">{error}</Banner> : null}
      <Field label="Name" value={label} onChangeText={setLabel} autoCapitalize="words" placeholder="For example: Customer gate, Galle Road" />
      {web ? (
        <View>
          <Field label="Latitude" value={latText} onChangeText={setLatText} keyboardType="numeric" />
          <Field label="Longitude" value={lngText} onChangeText={setLngText} keyboardType="numeric" />
        </View>
      ) : (
        <View style={{ height: 320, borderRadius: 18, overflow: 'hidden' }}>
          <RouteMap position={fix ? { lat: fix.lat, lng: fix.lng } : null} picked={pin} onPick={setPin} />
        </View>
      )}
    </Screen>
  );
}
