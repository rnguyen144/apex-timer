import React, { createContext, useContext, useEffect, useReducer } from 'react';
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';

export const C = {
  bg: '#0b0d10', card: '#15191f', raised: '#212730', line: '#2c343f', text: '#eef2f6', dim: '#929dab',
  accent: '#ff7a1a', good: '#36d17c', bad: '#ff5a5a', warn: '#ffc53d', blue: '#4ea8ff',
};
/** Colours for things being compared, in order. */
export const SERIES = ['#e8691a', '#3987e5', '#199e70', '#c566d9'];

/** False for screens covered by another one. */
export const VisibleCtx = createContext(true);
/** Redraw `fps` times a second: live screens read the engine directly. */
export function useTick(fps = 10) {
  const on = useContext(VisibleCtx);
  const [, bump] = useReducer((x: number) => x + 1, 0);
  useEffect(() => { if (!on) return; const t = setInterval(bump, 1000 / fps); return () => clearInterval(t); }, [fps, on]);
}
export const useBump = () => useReducer((x: number) => x + 1, 0)[1];

// ---- navigation: a stack of screens on top of the tabs
export interface Nav { push: (title: string, node: React.ReactNode) => void; pop: () => void; tab: (i: number) => void }
export const NavCtx = createContext<Nav>({ push() {}, pop() {}, tab() {} });
export const useNav = () => useContext(NavCtx);

export function say(title: string, msg = '') { if (Platform.OS === 'web') window.alert(msg ? `${title}\n${msg}` : title); else Alert.alert(title, msg); }
export function confirm(title: string, msg: string, yes: string, act: () => void) {
  if (Platform.OS === 'web') { if (window.confirm(`${title}\n${msg}`)) act(); }
  else Alert.alert(title, msg, [{ text: 'Cancel', style: 'cancel' }, { text: yes, style: 'destructive', onPress: act }]);
}
/** Run something that can fail and show why if it does. */
export async function attempt(what: string, f: () => unknown) { try { await f(); } catch (e: any) { say(what, String(e?.message ?? e)); } }

/** The phone lies on its side: little height, much width. */
export const useLow = () => { const w = useWindowDimensions(); return w.width > w.height && w.height < 520; };
export function Page({ children }: { children: React.ReactNode }) {
  return <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 12, paddingBottom: 48 }} keyboardShouldPersistTaps="handled">{children}</ScrollView>;
}
export function Card({ title, right, children, style }: { title?: string; right?: React.ReactNode; children?: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[s.card, style]}>
      {title || right ? <View style={s.head}><Text style={s.cardTitle}>{title}</Text>{right}</View> : null}
      {children}
    </View>
  );
}
export const Row = ({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) => <View style={[s.row, style]}>{children}</View>;
export function Btn({ title, onPress, kind = 'plain', small, disabled, style }: { title: string; onPress: () => void; kind?: 'plain' | 'main' | 'bad' | 'on'; small?: boolean; disabled?: boolean; style?: StyleProp<ViewStyle> }) {
  const bg = { plain: C.raised, main: C.accent, bad: '#5c2226', on: C.blue }[kind], dark = kind === 'main' || kind === 'on';
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} disabled={disabled} onPress={onPress} hitSlop={4}
      style={({ pressed }) => [s.btn, small && s.small, { backgroundColor: bg, opacity: disabled ? 0.35 : pressed ? 0.65 : 1 }, style]}>
      <Text style={[s.btnText, small && { fontSize: 13 }, dark && { color: '#101216' }]}>{title}</Text>
    </Pressable>
  );
}
export function Seg<T extends string | number | boolean>({ items, value, onChange }: { items: [T, string][]; value: T; onChange: (v: T) => void }) {
  return (
    <View style={s.seg}>
      {items.map(([v, label]) => (
        <Pressable key={String(v)} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: v === value }} onPress={() => onChange(v)} style={[s.segItem, v === value && { backgroundColor: C.accent }]}>
          <Text style={{ color: v === value ? '#101216' : C.text, fontWeight: '600', fontSize: 13 }}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}
export function Stat({ label, value, unit, color, size = 26 }: { label: string; value: string; unit?: string; color?: string; size?: number }) {
  return (
    <View style={s.stat}>
      <Text style={s.statLabel} numberOfLines={1}>{label}</Text>
      <Text style={[num, { fontSize: size, color: color ?? C.text }]} numberOfLines={1} adjustsFontSizeToFit>{value}{unit ? <Text style={{ fontSize: 13, color: C.dim }}> {unit}</Text> : null}</Text>
    </View>
  );
}
export function Item({ title, sub, right, onPress, onLong, mark }: { title: string; sub?: string; right?: React.ReactNode; onPress?: () => void; onLong?: () => void; mark?: string }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={onPress} onLongPress={onLong} style={({ pressed }) => [s.item, pressed && { backgroundColor: C.raised }]}>
      {mark ? <View style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, backgroundColor: mark, marginRight: 10 }} /> : null}
      <View style={{ flex: 1, marginRight: 10 }}>
        <Text style={T.body} numberOfLines={1}>{title}</Text>
        {sub ? <Text style={T.dim} numberOfLines={2}>{sub}</Text> : null}
      </View>
      {typeof right === 'string' ? <Text style={[num, { fontSize: 17 }]}>{right}</Text> : right}
    </Pressable>
  );
}
export function Field({ label, value, onChange, numeric, multiline, placeholder }: { label: string; value: string; onChange: (v: string) => void; numeric?: boolean; multiline?: boolean; placeholder?: string }) {
  return (
    <View style={{ marginBottom: 10 }}>
      <Text style={s.statLabel}>{label}</Text>
      <TextInput accessibilityLabel={label} value={value} onChangeText={onChange} keyboardType={numeric ? 'numbers-and-punctuation' : 'default'} multiline={multiline} autoCorrect={false}
        placeholder={placeholder} placeholderTextColor="#66717f" style={[s.field, multiline && { minHeight: 70, textAlignVertical: 'top' }]} />
    </View>
  );
}
export function Toggle({ label, sub, value, onChange }: { label: string; sub?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <Pressable accessibilityRole="switch" accessibilityLabel={label} accessibilityState={{ checked: value }} onPress={() => onChange(!value)} style={s.item}>
      <View style={{ flex: 1, paddingRight: 10 }}><Text style={T.body}>{label}</Text>{sub ? <Text style={T.dim}>{sub}</Text> : null}</View>
      <View style={[s.sw, { backgroundColor: value ? C.accent : C.line, alignItems: value ? 'flex-end' : 'flex-start' }]}><View style={s.knob} /></View>
    </Pressable>
  );
}
export const Empty = ({ text }: { text: string }) => <Text style={[T.dim, { textAlign: 'center', paddingVertical: 28, paddingHorizontal: 20 }]}>{text}</Text>;

export const num: TextStyle = { color: C.text, fontWeight: '700', fontVariant: ['tabular-nums'] };
export const T = StyleSheet.create({
  body: { color: C.text, fontSize: 15 }, dim: { color: C.dim, fontSize: 13, lineHeight: 18 }, big: { color: C.text, fontSize: 20, fontWeight: '700' },
});
const s = StyleSheet.create({
  card: { backgroundColor: C.card, borderRadius: 14, padding: 14, marginBottom: 12 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, minHeight: 22 },
  cardTitle: { color: C.dim, fontSize: 13, fontWeight: '700', flexShrink: 1 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  btn: { paddingVertical: 12, paddingHorizontal: 16, borderRadius: 10, alignItems: 'center' },
  small: { paddingVertical: 8, paddingHorizontal: 12 },
  btnText: { color: C.text, fontSize: 15, fontWeight: '700' },
  seg: { flexDirection: 'row', backgroundColor: C.raised, borderRadius: 10, padding: 3, alignSelf: 'flex-start', flexWrap: 'wrap' },
  segItem: { paddingVertical: 7, paddingHorizontal: 12, borderRadius: 8 },
  stat: { flexGrow: 1, flexBasis: '28%', paddingVertical: 4 },
  statLabel: { color: C.dim, fontSize: 12, marginBottom: 2 },
  item: { flexDirection: 'row', alignItems: 'center', paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  field: { color: C.text, backgroundColor: C.raised, borderRadius: 9, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  sw: { width: 46, height: 28, borderRadius: 14, padding: 3, justifyContent: 'center' }, knob: { width: 22, height: 22, borderRadius: 11, backgroundColor: '#fff' },
});
