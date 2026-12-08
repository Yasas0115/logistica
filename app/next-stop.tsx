import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { BackHeader, Banner, Button, Chip, Choice, Eyebrow, Gap, H1, Screen, Sub } from '@/components/crew/ui';
import { c } from '@/constants/crew-theme';
import { formatDistance, haversineM } from '@/lib/geo';
import { messageOf } from '@/lib/errors';
import { useGps } from '@/lib/gps';
import { useShift } from '@/lib/shift';
import type { LegPurpose } from '@/lib/types';
import { PURPOSES } from '@/lib/ui-helpers';

export default function NextStop() {
  const router = useRouter();
  const fix = useGps('next-stop');
  const { places, deliveries, startLeg } = useShift();
  const [placeId, setPlaceId] = useState<string | null>(null);
  const [deliveryId, setDeliveryId] = useState<string | null>(null);
  const [purpose, setPurpose] = useState<LegPurpose>('delivery');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const rows = useMemo(
    () => places
      .map((p) => ({ p, d: fix ? haversineM(fix.lat, fix.lng, p.lat, p.lng) : null }))
      .sort((a, b) => (a.d ?? 0) - (b.d ?? 0) || a.p.name.localeCompare(b.p.name)),
    [places, fix],
  );

  // Stops from dispatch that are waiting, in the order to drive them.
  const waiting = deliveries.filter((d) => d.status === 'assigned');

  async function go() {
    if (!placeId && !deliveryId) return;
    setBusy(true);
    setError('');
    try {
      await startLeg(deliveryId ? { deliveryId, purpose: 'delivery' } : { toPlaceId: placeId!, purpose });
      router.replace('/home');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen footer={<Button title="Start this stop" icon="navigate" onPress={go} loading={busy} disabled={!placeId && !deliveryId} />}>
      <BackHeader title="Next stop" />
      <H1>Where to next?</H1>
      <Sub>Your yard, a warehouse, the port, a customer. Any saved place works.</Sub>
      <Gap />
      {error ? <Banner tone="bad" title="Could not start the stop">{error}</Banner> : null}

      {waiting.length > 0 ? (
        <>
          <Eyebrow>Your deliveries</Eyebrow>
          <View style={{ gap: 8 }}>
            {waiting.map((d) => {
              const on = d.id === deliveryId;
              return (
                <Pressable key={d.id} accessibilityRole="radio" accessibilityState={{ selected: on }}
                  onPress={() => { setDeliveryId(d.id); setPlaceId(null); }}
                  style={{ backgroundColor: '#fff', borderRadius: 14, padding: 14, borderWidth: 2, borderColor: on ? c.orange : c.line, gap: 4 }}>
                  <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                    <Chip text={d.reference} />
                    <Text style={{ fontSize: 17, fontWeight: '800', color: c.ink, flexShrink: 1 }}>{d.customerName}</Text>
                  </View>
                  {d.address ? <Text style={{ color: c.sub, fontSize: 13 }}>{d.address}</Text> : null}
                  {d.items ? <Text style={{ color: c.sub, fontSize: 13 }}>{d.items}</Text> : null}
                  {d.note ? <Text style={{ color: c.ink, fontSize: 13, fontWeight: '700' }}>{`Note: ${d.note}`}</Text> : null}
                </Pressable>
              );
            })}
          </View>
          <Gap />
        </>
      ) : null}

      {deliveryId ? null : (
        <Choice label="What is this stop for?" options={PURPOSES.map((p) => ({ value: p.value, label: p.label }))} value={purpose} onChange={setPurpose} />
      )}

      <Eyebrow>Places</Eyebrow>
      <View style={{ gap: 8 }}>
        {rows.map(({ p, d }) => {
          const on = p.id === placeId;
          return (
            <Pressable key={p.id} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => { setPlaceId(p.id); setDeliveryId(null); }}
              style={{ backgroundColor: '#fff', borderRadius: 14, padding: 14, borderWidth: 2, borderColor: on ? c.orange : c.line, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={{ fontSize: 17, fontWeight: '800', color: c.ink }}>{p.name}</Text>
                <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                  <Chip text={p.kind} />
                  {p.address ? <Text style={{ color: c.sub, fontSize: 13, flexShrink: 1 }}>{p.address}</Text> : null}
                </View>
              </View>
              {d != null ? <Text style={{ color: c.sub, fontWeight: '700' }}>{formatDistance(d)}</Text> : null}
            </Pressable>
          );
        })}
        {rows.length === 0 ? <Text style={{ color: c.sub }}>No saved places yet. Use the option below.</Text> : null}
      </View>
      <Gap h={14} />
      <Button title="Somewhere else" variant="outline" icon="pin-outline" onPress={() => router.push({ pathname: '/other-stop', params: { purpose } })} />
    </Screen>
  );
}
