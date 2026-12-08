import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Banner, Button, Card, Choice, Eyebrow, Field, Gap, H1, Plate, Row, Screen, Sub } from '@/components/crew/ui';
import { c } from '@/constants/crew-theme';
import { ApiError } from '@/lib/api';
import { messageOf } from '@/lib/errors';
import { gps, useGps } from '@/lib/gps';
import { provider } from '@/lib/locationProvider';
import { api } from '@/lib/runtime';
import { useAuth, useShift } from '@/lib/shift';
import type { StartOptions } from '@/lib/types';

const FUEL = [{ value: 25, label: '¼' }, { value: 50, label: '½' }, { value: 75, label: '¾' }, { value: 100, label: 'Full' }];

export default function StartShift() {
  const auth = useAuth();
  const { startShift } = useShift();
  const fix = useGps('start');
  const [permission, setPermission] = useState<string>('undetermined');
  const [options, setOptions] = useState<StartOptions | null>(null);
  const [online, setOnline] = useState<boolean | null>(null);
  const [vehicleId, setVehicleId] = useState<string | null>(null);
  const [helperId, setHelperId] = useState<string | null>(null);
  const [odometer, setOdometer] = useState('');
  const [fuel, setFuel] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [needsPlace, setNeedsPlace] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const o = await api.get<StartOptions>('/shifts/start-options');
      setOptions(o);
      setOnline(true);
      setVehicleId((id) => id ?? (o.vehicles.length === 1 ? o.vehicles[0]!.id : null));
    } catch { setOnline(false); }
  }, []);

  useEffect(() => { void load(); provider.permission().then(setPermission); }, [load]);

  const vehicle = options?.vehicles.find((v) => v.id === vehicleId) ?? null;
  useEffect(() => { if (vehicle) setOdometer(String(vehicle.odometerKm)); }, [vehicle?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function allow() {
    setPermission(await provider.request());
    gps.retry();
  }

  const accuracy = fix?.accuracyM ?? null;
  const gpsGood = fix != null && (accuracy == null || accuracy <= 50);
  const odo = Number(odometer);
  const ready = permission === 'granted' && gpsGood && vehicle && fuel != null && Number.isFinite(odo) && odo >= (vehicle?.odometerKm ?? 0);

  async function start() {
    if (!fix || !vehicle || fuel == null) return;
    setBusy(true);
    setError('');
    setNeedsPlace('');
    try {
      await startShift({ vehicleId: vehicle.id, helperId, lat: fix.lat, lng: fix.lng, accuracyM: fix.accuracyM, odometerKm: odo, fuelPct: fuel });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'not_at_start_place') setNeedsPlace(e.message);
      else setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  const name = auth.status === 'signedIn' ? auth.user.name : '';
  const today = new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <Screen footer={
      <View>
        <Button title="Start shift" icon="location" onPress={start} loading={busy} disabled={!ready} />
        <Text style={{ textAlign: 'center', color: c.sub, fontSize: 13, marginTop: 10 }}>
          Your position is shared with your owner until you end the shift.
        </Text>
      </View>
    }>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Pressable onPress={() => void api.logout()} accessibilityRole="button"><Text style={{ color: c.sub, fontWeight: '700' }}>Sign out</Text></Pressable>
        <Text style={{ fontWeight: '800', color: c.ink }}>{name}</Text>
      </View>
      <Gap h={14} />
      <Eyebrow>{today}</Eyebrow>
      <H1>Start your shift</H1>
      <Sub>Pick your vehicle and check the readings. Start from the yard or depot.</Sub>
      <Gap />

      {needsPlace ? <Banner tone="bad" title="Location required">{needsPlace}</Banner> : null}
      {error ? <Banner tone="bad" title="Could not start">{error}</Banner> : null}

      <Eyebrow>Your vehicle today</Eyebrow>
      {options && options.vehicles.length === 0 ? (
        <Banner tone="warn" title="No vehicle free">Every vehicle is on a shift or out of service. Ask your dispatcher.</Banner>
      ) : null}
      <View style={{ gap: 10 }}>
        {options?.vehicles.map((v) => {
          const on = v.id === vehicleId;
          return (
            <Pressable key={v.id} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => setVehicleId(v.id)}
              style={{ backgroundColor: c.card, borderRadius: 16, padding: 14, borderWidth: 2, borderColor: on ? c.orange : c.line, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Ionicons name="bus-outline" size={26} color={c.ink} />
              <View style={{ flex: 1, gap: 4 }}>
                <Plate>{v.plate}</Plate>
                <Text style={{ color: c.sub, fontSize: 13 }}>{`${v.makeModel} · ${v.odometerKm.toLocaleString()} km`}</Text>
              </View>
              {on ? <Ionicons name="checkmark-circle" size={24} color={c.orange} /> : null}
            </Pressable>
          );
        })}
      </View>

      {options && options.helpers.length > 0 ? (
        <>
          <Gap />
          <Choice label="Helper (optional)" value={helperId ?? ''} onChange={(v) => setHelperId(v || null)}
            options={[{ value: '', label: 'None' }, ...options.helpers.map((h) => ({ value: h.id, label: h.name }))]} />
        </>
      ) : null}

      <Gap />
      <Field label="Odometer" value={odometer} onChangeText={(v) => setOdometer(v.replace(/\D/g, ''))} keyboardType="number-pad" suffix="km"
        error={vehicle && Number.isFinite(odo) && odo < vehicle.odometerKm ? `The vehicle was last recorded at ${vehicle.odometerKm} km` : undefined} />
      <Choice label="Fuel level" options={FUEL} value={fuel} onChange={setFuel} />

      <Card>
        <Row icon="location-outline" label="Location" tone={permission === 'granted' ? 'ok' : 'bad'}
          value={permission === 'granted' ? 'Allowed' : 'Not allowed'} />
        <Row icon="locate-outline" label="GPS signal" tone={gpsGood ? 'ok' : 'warn'}
          value={!fix ? 'Looking…' : accuracy == null ? 'Good' : accuracy <= 50 ? `Good, within ${Math.round(accuracy)} m` : `Weak, ${Math.round(accuracy)} m`} />
        <Row icon="cellular-outline" label="Data connection" tone={online === false ? 'bad' : online ? 'ok' : undefined}
          value={online === false ? 'No connection' : online ? 'Connected' : 'Checking…'} />
      </Card>
      {permission !== 'granted' ? (
        <>
          <Gap h={10} />
          <Banner tone="warn" title="Allow location">Logistica needs your location while you are on shift, so your owner can see the vehicle.</Banner>
          <Button title="Allow location" variant="outline" onPress={allow} />
        </>
      ) : null}
      {online === false ? <><Gap h={10} /><Button title="Try again" variant="outline" onPress={load} /></> : null}
    </Screen>
  );
}
