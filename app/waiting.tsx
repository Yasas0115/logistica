import { ActivityIndicator, Text, View } from 'react-native';
import { useEffect } from 'react';
import { Banner, Card, Gap, H1, Screen, Sub } from '@/components/crew/ui';
import { c } from '@/constants/crew-theme';
import { useShift } from '@/lib/shift';

/** Parked away from a yard. Tracking continues until a manager accepts. */
export default function Waiting() {
  const { detail, refresh } = useShift();
  // Check more often than the usual 15 seconds while the driver is waiting on an answer.
  useEffect(() => { const t = setInterval(() => { void refresh(); }, 5000); return () => clearInterval(t); }, [refresh]);
  if (!detail) return null;
  const h = detail.shift.handover;
  return (
    <Screen>
      <Gap h={30} />
      <ActivityIndicator color={c.orange} size="large" />
      <Gap />
      <H1>Waiting for your manager</H1>
      <Sub>{`You parked ${detail.shift.vehicle.plate} away from a yard. Your manager has to accept the handover. Until then you are still responsible and tracked.`}</Sub>
      <Gap />
      {h ? (
        <Card>
          <Line k="Spot" v={h.bay || 'Not given'} />
          <Line k="Odometer" v={`${h.odometerKm.toLocaleString()} km`} />
          <Line k="Fuel" v={`${h.fuelPct}%`} />
          <Line k="Keys" v={h.keysHandedOver ? 'Handed over' : 'Still with you'} />
          {h.notes ? <Line k="Note" v={h.notes} /> : null}
        </Card>
      ) : null}
      <Gap />
      <Banner tone="info">If your manager sends it back you will see why, and you can park somewhere else.</Banner>
    </Screen>
  );
}

const Line = ({ k, v }: { k: string; v: string }) => (
  <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6 }}>
    <Text style={{ color: c.sub }}>{k}</Text>
    <Text style={{ fontWeight: '800', color: c.ink, flexShrink: 1, textAlign: 'right' }}>{v}</Text>
  </View>
);
