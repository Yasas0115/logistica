import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { BackHeader, Banner, Button, Check, Choice, Eyebrow, Field, Gap, H1, Screen, Sub } from '@/components/crew/ui';
import { c } from '@/constants/crew-theme';
import { insideCircle, haversineM, formatDistance } from '@/lib/geo';
import { messageOf } from '@/lib/errors';
import { useGps } from '@/lib/gps';
import { useShift } from '@/lib/shift';

const FUEL = [{ value: 25, label: '¼' }, { value: 50, label: '½' }, { value: 75, label: '¾' }, { value: 100, label: 'Full' }];
const BAYS = ['Bay 1', 'Bay 2', 'Bay 3', 'Bay 4'];

/** Park and hand over. In a yard this ends the shift. Anywhere else it waits for a manager. */
export default function Handover() {
  const fix = useGps('handover');
  const { detail, places, handover, arrive } = useShift();
  const [bay, setBay] = useState('');
  const [doors, setDoors] = useState(true);
  const [keys, setKeys] = useState(true);
  const [odometer, setOdometer] = useState('');
  const [fuel, setFuel] = useState<number | null>(null);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!detail) return null;
  const { shift, legs } = detail;
  const activeLeg = legs.find((l) => l.status === 'active');

  const yards = places.filter((p) => p.canEndShift);
  const yard = fix ? yards.find((p) => insideCircle(fix.lat, fix.lng, p, fix.accuracyM ?? 0)) ?? null : null;
  const suggested = Math.round(shift.startOdometerKm + shift.distanceKm);
  const odo = Number(odometer || suggested);
  const odoBad = odo < shift.startOdometerKm;
  const awayFromYard = !!fix && !yard;
  const ready = !!fix && fuel != null && !odoBad && (doors || awayFromYard);

  async function confirmHandover() {
    if (!fix || fuel == null) return;
    setBusy(true);
    setError('');
    try {
      await handover({
        lat: fix.lat, lng: fix.lng, accuracyM: fix.accuracyM, odometerKm: odo, fuelPct: fuel, keysHandedOver: keys,
        ...(bay.trim() ? { bay: bay.trim() } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function arriveNow() {
    if (!fix) return;
    setBusy(true);
    try { await arrive({ lat: fix.lat, lng: fix.lng, accuracyM: fix.accuracyM }); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  }

  if (activeLeg) {
    return (
      <Screen>
        <BackHeader title="End shift" />
        <H1>Finish your stop first</H1>
        <Sub>{`You are on the way to ${activeLeg.to.label}. Mark it arrived, then park the vehicle.`}</Sub>
        <Gap />
        {error ? <Banner tone="bad" title="Could not do that">{error}</Banner> : null}
        <Button title="Arrived" icon="flag" onPress={arriveNow} loading={busy} disabled={!fix} />
      </Screen>
    );
  }

  const nearest = yards.length && fix ? yards.map((y) => ({ y, d: haversineM(fix.lat, fix.lng, y.lat, y.lng) })).sort((a, b) => a.d - b.d)[0] : null;

  return (
    <Screen footer={
      <View>
        <Button title={awayFromYard ? 'Park here, ask my manager' : 'Confirm parked, hand over'} icon="checkmark" onPress={confirmHandover} loading={busy} disabled={!ready} />
        <Text style={{ textAlign: 'center', color: c.sub, fontSize: 13, marginTop: 10 }}>
          {awayFromYard ? 'You stay responsible and tracked until your manager accepts.' : 'The owner gets the time and place. Your responsibility ends.'}
        </Text>
      </View>
    }>
      <BackHeader title="End shift" />
      <H1>Park the vehicle</H1>
      <Sub>{`You stay responsible for ${shift.vehicle.plate} until this is done.`}</Sub>
      <Gap />

      {!fix ? <Banner tone="warn" title="Looking for GPS">Wait for your position before handing over.</Banner> : yard ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: c.tealSoft, borderRadius: 14, padding: 14, marginBottom: 14, borderWidth: 1, borderColor: c.teal + '55' }}>
          <Ionicons name="checkmark-circle" size={26} color={c.teal} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '800', color: c.ink, fontSize: 16 }}>{`In ${yard.name}`}</Text>
            <Text style={{ color: c.sub, fontSize: 13 }}>{`GPS accuracy ${fix.accuracyM != null ? Math.round(fix.accuracyM) : '?'} m`}</Text>
          </View>
        </View>
      ) : (
        <Banner tone="warn" title="You are not at a yard">
          {nearest ? `The nearest yard is ${nearest.y.name}, ${formatDistance(nearest.d)} away. ` : ''}
          You can park here instead. Your shift stays open and tracked until your manager accepts.
        </Banner>
      )}

      <Eyebrow>Parking spot</Eyebrow>
      <Choice options={BAYS.map((b) => ({ value: b, label: b }))} value={BAYS.includes(bay) ? bay : null} onChange={setBay} />
      <Field label="Or describe it" value={bay} onChangeText={setBay} autoCapitalize="sentences" placeholder="For example: Street, outside the gate" />

      <Check label="Doors locked, lights off" value={doors} onChange={setDoors} />
      <Check label="Keys handed over" value={keys} onChange={setKeys} />
      <Gap h={8} />

      <Field label="Odometer" value={odometer} onChangeText={(v) => setOdometer(v.replace(/\D/g, ''))} keyboardType="number-pad" suffix="km"
        placeholder={String(suggested)} error={odoBad ? `The shift started at ${shift.startOdometerKm} km` : undefined} />
      <Choice label="Fuel level" options={FUEL} value={fuel} onChange={setFuel} />
      <Field label="Note for your manager (optional)" value={notes} onChangeText={setNotes} autoCapitalize="sentences" multiline />
      {error ? <Banner tone="bad" title="Could not hand over">{error}</Banner> : null}
    </Screen>
  );
}
