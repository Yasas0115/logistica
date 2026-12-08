import { useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Banner, Button, Field, Gap, H1, Screen, Sub } from '@/components/crew/ui';
import { ApiError } from '@/lib/api';
import { messageOf } from '@/lib/errors';
import { API_URL, api } from '@/lib/runtime';

export default function Login() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError('');
    try {
      await api.login(identifier.trim(), password);
    } catch (e) {
      setError(e instanceof ApiError && e.isNetwork ? `Cannot reach the server at ${API_URL}.` : messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen
      footer={
        <View style={{ gap: 8 }}>
          <Button title="Sign in" onPress={submit} loading={busy} disabled={!identifier.trim() || !password} />
          <Button title="I have an invite code" variant="ghost" onPress={() => router.push('/join')} />
        </View>
      }
    >
      <Gap h={40} />
      <H1>Welcome back</H1>
      <Sub>Sign in with the phone number or email your owner gave you.</Sub>
      <Gap h={24} />
      <Field label="Phone or email" value={identifier} onChangeText={setIdentifier} keyboardType="email-address" autoFocus />
      <Field label="Password" value={password} onChangeText={setPassword} secure />
      {error ? <Banner tone="bad" title="Could not sign in">{error}</Banner> : null}
    </Screen>
  );
}
