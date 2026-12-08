import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { BackHeader, Banner, Button, Field, Gap, H1, Screen, Sub } from '@/components/crew/ui';
import { messageOf } from '@/lib/errors';
import { useGps } from '@/lib/gps';
import { useShift } from '@/lib/shift';
import type { EventKind } from '@/lib/types';

const HELP: Record<string, string> = {
  fuel: 'How much did you put in?',
  breakdown: 'Your owner is told straight away. Say what is wrong if you can.',
  garage: 'Your owner sees the vehicle is at a garage.',
  delay: 'Let the office know why you are late.',
  rest: 'The trip pauses until you mark yourself moving again.',
};

export default function EventScreen() {
  const router = useRouter();
  const p = useLocalSearchParams<{ kind: string; title?: string; note?: string }>();
  const kind = p.kind as EventKind;
  const fix = useGps('event');
  const { addEvent, detail } = useShift();
  const [liters, setLiters] = useState('');
  const [amount, setAmount] = useState('');
  const [odometer, setOdometer] = useState('');
  const [note, setNote] = useState(p.note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const isFuel = kind === 'fuel';
  const l = Number(liters);
  const valid = isFuel ? Number.isFinite(l) && l > 0 : true;

  async function save() {
    setBusy(true);
    setError('');
    try {
      await addEvent({
        kind,
        lat: fix?.lat, lng: fix?.lng,
        ...(isFuel ? { liters: l, ...(amount ? { amount: Number(amount) } : {}), ...(odometer ? { odometerKm: Number(odometer) } : {}) } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      router.replace('/home');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen footer={<Button title={isFuel ? 'Save fuel fill' : 'Send update'} icon="checkmark" onPress={save} loading={busy} disabled={!valid} />}>
      <BackHeader title="Update status" />
      <H1>{p.title || 'Update'}</H1>
      <Sub>{HELP[kind] ?? ''}</Sub>
      <Gap />
      {error ? <Banner tone="bad" title="Could not save">{error}</Banner> : null}
      {isFuel ? (
        <>
          <Field label="Litres" value={liters} onChangeText={(v) => setLiters(v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" suffix="L" autoFocus />
          <Field label="Amount paid (optional)" value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" />
          <Field label="Odometer (optional)" value={odometer} onChangeText={(v) => setOdometer(v.replace(/\D/g, ''))} keyboardType="number-pad" suffix="km"
            error={odometer && detail && Number(odometer) < detail.shift.startOdometerKm ? `The shift started at ${detail.shift.startOdometerKm} km` : undefined} />
        </>
      ) : null}
      <Field label={isFuel ? 'Note (optional)' : 'What is happening? (optional)'} value={note} onChangeText={setNote} autoCapitalize="sentences" multiline />
    </Screen>
  );
}
