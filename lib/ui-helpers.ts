import { Alert, Linking, Platform } from 'react-native';

/** A yes/no question that works on the phone and in the browser. */
export function confirm(title: string, message: string, yes: string): Promise<boolean> {
  if (Platform.OS === 'web') return Promise.resolve(window.confirm(`${title}\n\n${message}`));
  return new Promise((resolve) =>
    Alert.alert(title, message, [
      { text: 'Not now', style: 'cancel', onPress: () => resolve(false) },
      { text: yes, style: 'destructive', onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) }),
  );
}

/** Hand the destination to the phone's maps app for turn-by-turn directions. */
export function navigateTo(lat: number, lng: number) {
  return Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`);
}

export function elapsed(since: string, now: number): string {
  const s = Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`;
}

export const PURPOSES = [
  { value: 'delivery', label: 'Delivery' }, { value: 'pickup', label: 'Pickup' },
  { value: 'transfer', label: 'Transfer' }, { value: 'return', label: 'Return' }, { value: 'other', label: 'Other' },
] as const;

export const PURPOSE_LABEL: Record<string, string> = Object.fromEntries(PURPOSES.map((p) => [p.value, p.label]));
