import { ActivityIndicator, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { c } from '@/constants/crew-theme';
import { API_URL, api } from '@/lib/runtime';
import { useAuth, useShift } from '@/lib/shift';
import { Button } from '@/components/crew/ui';

/** Shown while the app finds out who is signed in and whether a shift is running. */
export default function Splash() {
  const auth = useAuth();
  const { offline, refresh } = useShift();
  return (
    <View style={{ flex: 1, backgroundColor: c.orange, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 14 }}>
      <View style={{ width: 84, height: 84, borderRadius: 24, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="navigate" size={44} color={c.orange} />
      </View>
      <Text style={{ fontSize: 34, fontWeight: '900', color: '#fff', letterSpacing: 1 }}>LOGISTICA</Text>
      <Text style={{ color: '#fff', opacity: 0.9, fontSize: 16 }}>Crew</Text>
      {offline ? (
        <View style={{ gap: 10, alignItems: 'center', marginTop: 20 }}>
          <Text style={{ color: '#fff', textAlign: 'center' }}>{`Cannot reach the server at ${API_URL}.`}</Text>
          <Button title="Try again" variant="outline" onPress={() => { void api.restore(); void refresh(); }} />
        </View>
      ) : (
        <ActivityIndicator color="#fff" style={{ marginTop: 20 }} size={auth.status === 'loading' ? 'large' : 'small'} />
      )}
    </View>
  );
}
