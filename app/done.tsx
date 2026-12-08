import { Ionicons } from '@expo/vector-icons';
import { Text, View } from 'react-native';
import { Button, Card, Gap, H1, Screen, Sub } from '@/components/crew/ui';
import { c } from '@/constants/crew-theme';
import { useShift } from '@/lib/shift';

export default function Done() {
  const { lastClosed, dismissSummary } = useShift();
  const s = lastClosed;
  const h = s?.handover;
  return (
    <Screen footer={<Button title="Back to start" onPress={dismissSummary} />}>
      <Gap h={30} />
      <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: c.tealSoft, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="checkmark" size={40} color={c.teal} />
      </View>
      <Gap h={14} />
      <H1>Shift complete</H1>
      <Sub>{h?.parkedInYard === false ? 'Your manager accepted the handover. Thank you.' : 'The vehicle is parked and handed over. Thank you.'}</Sub>
      <Gap />
      {s ? (
        <Card>
          <Line k="Vehicle" v={s.vehicle.plate} />
          <Line k="Driven today" v={`${s.distanceKm.toFixed(1)} km`} />
          <Line k="Stops done" v={String(s.legsDone)} />
          {h ? <Line k="Parked at" v={h.bay || (h.parkedInYard ? 'The yard' : 'Away from the yard')} /> : null}
          {h ? <Line k="Final odometer" v={`${h.odometerKm.toLocaleString()} km`} /> : null}
        </Card>
      ) : null}
    </Screen>
  );
}

const Line = ({ k, v }: { k: string; v: string }) => (
  <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 7 }}>
    <Text style={{ color: c.sub }}>{k}</Text>
    <Text style={{ fontWeight: '800', color: c.ink }}>{v}</Text>
  </View>
);
