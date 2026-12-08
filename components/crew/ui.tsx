import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { type ReactNode } from 'react';
import {
  ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
  type KeyboardTypeOptions, type StyleProp, type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { c, toneColors, type Tone } from '@/constants/crew-theme';

type IconName = keyof typeof Ionicons.glyphMap;

export const mono = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'ui-monospace, Menlo, Consolas, monospace' });

/** A page. Scrolls by default; `footer` stays pinned to the bottom (the main action). */
export function Screen({ children, footer, scroll = true, style }: {
  children: ReactNode; footer?: ReactNode; scroll?: boolean; style?: StyleProp<ViewStyle>;
}) {
  return (
    <SafeAreaView style={s.screen}>
      {scroll ? (
        <ScrollView contentContainerStyle={[s.content, style]} keyboardShouldPersistTaps="handled">{children}</ScrollView>
      ) : (
        <View style={[s.content, { flex: 1 }, style]}>{children}</View>
      )}
      {footer ? <View style={s.footer}>{footer}</View> : null}
    </SafeAreaView>
  );
}

export function BackHeader({ title, onBack }: { title: string; onBack?: () => void }) {
  const router = useRouter();
  return (
    <View style={s.backRow}>
      <Pressable accessibilityLabel="Back" style={s.backBtn} onPress={onBack ?? (() => router.back())}>
        <Ionicons name="arrow-back" size={22} color={c.ink} />
      </Pressable>
      <Text style={s.backTitle}>{title.toUpperCase()}</Text>
      <View style={{ width: 44 }} />
    </View>
  );
}

export const H1 = ({ children }: { children: ReactNode }) => <Text style={s.h1}>{children}</Text>;
export const Eyebrow = ({ children }: { children: ReactNode }) => <Text style={s.eyebrow}>{String(children).toUpperCase()}</Text>;
export const Sub = ({ children, style }: { children: ReactNode; style?: object }) => <Text style={[s.sub, style]}>{children}</Text>;
export const Gap = ({ h = 16 }: { h?: number }) => <View style={{ height: h }} />;

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[s.card, style]}>{children}</View>;
}

export function Button({ title, onPress, variant = 'primary', disabled, loading, icon }: {
  title: string; onPress?: () => void; variant?: 'primary' | 'outline' | 'danger' | 'ghost'; disabled?: boolean; loading?: boolean; icon?: IconName;
}) {
  const fg = variant === 'primary' ? '#fff' : variant === 'danger' ? c.red : c.ink;
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        s.btn,
        variant === 'primary' && { backgroundColor: pressed ? c.orangeDark : c.orange },
        variant === 'outline' && { borderWidth: 1.5, borderColor: c.ink, backgroundColor: c.card },
        variant === 'danger' && { borderWidth: 1.5, borderColor: c.red, backgroundColor: c.card },
        variant === 'ghost' && { backgroundColor: 'transparent', minHeight: 44 },
        (disabled || loading) && { opacity: 0.45 },
      ]}
    >
      {loading ? <ActivityIndicator color={fg} /> : (
        <>
          {icon ? <Ionicons name={icon} size={20} color={fg} style={{ marginRight: 8 }} /> : null}
          <Text style={[s.btnText, { color: fg }]}>{title}</Text>
        </>
      )}
    </Pressable>
  );
}

export function Chip({ text, tone = 'neutral', icon }: { text: string; tone?: Tone; icon?: IconName }) {
  const t = toneColors[tone];
  return (
    <View style={[s.chip, { backgroundColor: t.bg }]}>
      {icon ? <Ionicons name={icon} size={13} color={t.fg} style={{ marginRight: 4 }} /> : null}
      <Text style={[s.chipText, { color: t.fg }]}>{text}</Text>
    </View>
  );
}

export function Banner({ tone = 'info', title, children, action }: { tone?: Tone; title?: string; children?: ReactNode; action?: ReactNode }) {
  const t = toneColors[tone];
  return (
    <View style={[s.banner, { backgroundColor: t.bg, borderColor: t.fg + '33' }]}>
      {title ? <Text style={[s.bannerTitle, { color: t.fg }]}>{title}</Text> : null}
      {children ? <Text style={[s.bannerText, { color: c.ink }]}>{children}</Text> : null}
      {action}
    </View>
  );
}

export function Field({ label, value, onChangeText, placeholder, keyboardType, suffix, error, secure, autoCapitalize = 'none', multiline, autoFocus }: {
  label: string; value: string; onChangeText: (v: string) => void; placeholder?: string; keyboardType?: KeyboardTypeOptions;
  suffix?: string; error?: string; secure?: boolean; autoCapitalize?: 'none' | 'words' | 'characters' | 'sentences'; multiline?: boolean; autoFocus?: boolean;
}) {
  return (
    <View style={{ marginBottom: 14 }}>
      <Text style={s.fieldLabel}>{label}</Text>
      <View style={[s.input, error ? { borderColor: c.red } : null]}>
        <TextInput
          accessibilityLabel={label}
          style={[s.inputText, multiline && { minHeight: 70, textAlignVertical: 'top' }]}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor="#9AA1AC"
          keyboardType={keyboardType}
          secureTextEntry={secure}
          autoCapitalize={autoCapitalize}
          autoCorrect={false}
          multiline={multiline}
          autoFocus={autoFocus}
        />
        {suffix ? <Text style={s.suffix}>{suffix}</Text> : null}
      </View>
      {error ? <Text style={s.error}>{error}</Text> : null}
    </View>
  );
}

export function Choice<T extends string | number>({ options, value, onChange, label }: {
  options: { value: T; label: string }[]; value: T | null; onChange: (v: T) => void; label?: string;
}) {
  return (
    <View style={{ marginBottom: 14 }}>
      {label ? <Text style={s.fieldLabel}>{label}</Text> : null}
      <View style={s.choiceRow}>
        {options.map((o) => {
          const on = o.value === value;
          return (
            <Pressable key={String(o.value)} accessibilityRole="button" accessibilityState={{ selected: on }}
              onPress={() => onChange(o.value)} style={[s.choice, on && s.choiceOn]}>
              <Text style={[s.choiceText, on && { color: '#fff' }]}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function Check({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: value }} onPress={() => onChange(!value)} style={s.checkRow}>
      <View style={[s.box, value && s.boxOn]}>{value ? <Ionicons name="checkmark" size={16} color="#fff" /> : null}</View>
      <Text style={s.checkText}>{label}</Text>
    </Pressable>
  );
}

export function Row({ icon, label, value, tone }: { icon: IconName; label: string; value: string; tone?: Tone }) {
  const color = tone ? toneColors[tone].fg : c.ink;
  return (
    <View style={s.infoRow}>
      <Ionicons name={icon} size={18} color={c.sub} />
      <Text style={s.infoLabel}>{label}</Text>
      <Text style={[s.infoValue, { color }]}>{value}</Text>
      {tone === 'ok' ? <Ionicons name="checkmark" size={18} color={c.teal} style={{ marginLeft: 8 }} /> : null}
      {tone === 'bad' || tone === 'warn' ? <Ionicons name="alert-circle" size={18} color={color} style={{ marginLeft: 8 }} /> : null}
    </View>
  );
}

export function Plate({ children }: { children: string }) {
  return <View style={s.plate}><Text style={s.plateText}>{children}</Text></View>;
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.bg },
  content: { padding: 20, paddingBottom: 28 },
  footer: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 16, backgroundColor: c.bg },
  backRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  backBtn: { width: 44, height: 44, borderRadius: 22, backgroundColor: c.card, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: c.line },
  backTitle: { fontSize: 13, fontWeight: '700', letterSpacing: 1, color: c.sub },
  h1: { fontSize: 32, fontWeight: '800', color: c.ink, letterSpacing: -0.5, lineHeight: 36 },
  eyebrow: { fontSize: 12, fontWeight: '700', letterSpacing: 1, color: c.sub, marginBottom: 6 },
  sub: { fontSize: 15, color: c.sub, marginTop: 4, lineHeight: 21 },
  card: { backgroundColor: c.card, borderRadius: 18, padding: 16, borderWidth: 1, borderColor: c.line },
  btn: { minHeight: 56, borderRadius: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18 },
  btnText: { fontSize: 17, fontWeight: '800' },
  chip: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, alignSelf: 'flex-start' },
  chipText: { fontSize: 12, fontWeight: '700' },
  banner: { borderRadius: 14, padding: 14, borderWidth: 1, gap: 6, marginBottom: 14 },
  bannerTitle: { fontSize: 15, fontWeight: '800' },
  bannerText: { fontSize: 14, lineHeight: 20 },
  fieldLabel: { fontSize: 13, fontWeight: '700', color: c.ink, marginBottom: 6 },
  input: { flexDirection: 'row', alignItems: 'center', backgroundColor: c.card, borderRadius: 14, borderWidth: 1.5, borderColor: c.line, paddingHorizontal: 14 },
  inputText: { flex: 1, fontSize: 18, color: c.ink, paddingVertical: 14, fontWeight: '600' },
  suffix: { fontSize: 14, color: c.sub, marginLeft: 8 },
  error: { color: c.red, fontSize: 13, marginTop: 4 },
  choiceRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: { minHeight: 46, paddingHorizontal: 18, borderRadius: 999, backgroundColor: c.card, borderWidth: 1.5, borderColor: c.line, alignItems: 'center', justifyContent: 'center' },
  choiceOn: { backgroundColor: c.ink, borderColor: c.ink },
  choiceText: { fontSize: 15, fontWeight: '700', color: c.ink },
  checkRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, gap: 12 },
  box: { width: 26, height: 26, borderRadius: 7, borderWidth: 2, borderColor: c.ink, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: c.ink },
  checkText: { fontSize: 16, fontWeight: '700', color: c.ink, flex: 1 },
  infoRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 11, gap: 10 },
  infoLabel: { fontSize: 15, fontWeight: '700', color: c.ink, flex: 1 },
  infoValue: { fontSize: 14, color: c.sub },
  plate: { borderWidth: 1.5, borderColor: c.ink, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 3, backgroundColor: c.card },
  plateText: { fontFamily: mono, fontSize: 18, fontWeight: '800', color: c.ink, letterSpacing: 1 },
});
