import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { c } from '@/constants/crew-theme';
import { api } from '@/lib/runtime';
import { ShiftProvider, useAuth, useShift } from '@/lib/shift';

/**
 * Which screens exist for the person right now: signed out, no shift, on a shift, or waiting for a manager.
 * Protected routes make the router move to a screen that is allowed whenever this changes.
 */
function Routes() {
  const auth = useAuth();
  const { detail, lastClosed } = useShift();

  const signedIn = auth.status === 'signedIn';
  const isDriver = signedIn && auth.user.role === 'driver';
  const loading = auth.status === 'loading' || (isDriver && detail === undefined);
  const known = isDriver && detail !== undefined;
  const idle = known && detail === null;
  const pending = known && detail?.shift.status === 'pending_acceptance';
  const active = known && !!detail && detail.shift.status === 'active';

  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg }, animation: 'fade' }}>
      <Stack.Protected guard={loading}>
        <Stack.Screen name="index" />
      </Stack.Protected>
      <Stack.Protected guard={auth.status === 'signedOut'}>
        <Stack.Screen name="login" />
        <Stack.Screen name="join" />
      </Stack.Protected>
      <Stack.Protected guard={signedIn && !isDriver}>
        <Stack.Screen name="not-driver" />
      </Stack.Protected>
      <Stack.Protected guard={idle && !lastClosed}>
        <Stack.Screen name="start" />
      </Stack.Protected>
      <Stack.Protected guard={idle && !!lastClosed}>
        <Stack.Screen name="done" />
      </Stack.Protected>
      <Stack.Protected guard={pending}>
        <Stack.Screen name="waiting" />
      </Stack.Protected>
      <Stack.Protected guard={active}>
        <Stack.Screen name="home" />
        <Stack.Screen name="next-stop" />
        <Stack.Screen name="other-stop" />
        <Stack.Screen name="status" />
        <Stack.Screen name="event" />
        <Stack.Screen name="handover" />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  useEffect(() => { void api.restore(); }, []);
  return (
    <ShiftProvider>
      <StatusBar style="dark" />
      <Routes />
    </ShiftProvider>
  );
}
