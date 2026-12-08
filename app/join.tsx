import { useState } from 'react';
import { BackHeader, Banner, Button, Field, Gap, H1, Screen, Sub } from '@/components/crew/ui';
import { messageOf } from '@/lib/errors';
import { api } from '@/lib/runtime';

export default function Join() {
  const [identifier, setIdentifier] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const mismatch = again.length > 0 && again !== password;
  const tooShort = password.length > 0 && password.length < 8;

  async function submit() {
    setBusy(true);
    setError('');
    try {
      await api.join(identifier.trim(), code.trim().toUpperCase(), password);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen footer={<Button title="Create my account" onPress={submit} loading={busy}
      disabled={!identifier.trim() || code.trim().length < 4 || password.length < 8 || password !== again} />}>
      <BackHeader title="Join your team" />
      <H1>Use your invite</H1>
      <Sub>Your owner sent you a short code. Enter it with the phone number or email it was sent to.</Sub>
      <Gap h={20} />
      <Field label="Phone or email" value={identifier} onChangeText={setIdentifier} keyboardType="email-address" />
      <Field label="Invite code" value={code} onChangeText={(v) => setCode(v.toUpperCase())} autoCapitalize="characters" placeholder="ABCD2345" />
      <Field label="Choose a password" value={password} onChangeText={setPassword} secure error={tooShort ? 'Use at least 8 characters' : undefined} />
      <Field label="Password again" value={again} onChangeText={setAgain} secure error={mismatch ? 'Passwords do not match' : undefined} />
      {error ? <Banner tone="bad" title="Could not join">{error}</Banner> : null}
    </Screen>
  );
}
