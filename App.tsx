import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useKeepAwake } from 'expo-keep-awake';
import { C, NavCtx, T, useLow, VisibleCtx, type Nav } from './src/ui/kit';
import { orbits } from './src/io/orbits';
import Svg, { Path } from 'react-native-svg';
import { engine } from './src/engine';
import { log } from './src/io/log';
import { updater } from './src/io/updater';
import { StatusStrip } from './src/ui/Status';
import { LiveScreen } from './src/screens/Live';
import { TimingScreen } from './src/screens/Timing';
import { MapScreen } from './src/screens/Map';
import { LogsScreen } from './src/screens/History';
import { SetupScreen } from './src/screens/More';

const TABS: [string, React.ComponentType, string][] = [
  ['Live', LiveScreen, 'M4 17a9 9 0 1 1 16 0M12 14l4-5'], ['Timing', TimingScreen, 'M12 21a8 8 0 1 0 0-16a8 8 0 0 0 0 16M12 9v4l3 2M10 2h4'], ['Logs', LogsScreen, 'M4 4v16h16M7 15l4-5l3 3l5-7'],
  ['Map', MapScreen, 'M9 4L3 6v14l6-2l6 2l6-2V4l-6 2zM9 4v14M15 6v14'], ['Setup', SetupScreen, 'M4 7h9M17 7h3M15 5v4M4 12h3M11 12h9M9 10v4M4 17h7M15 17h5M13 15v4'],
];

/** One broken screen must not take the timer down with it. */
class Guard extends React.Component<{ children: React.ReactNode }, { err: string }> {
  state = { err: '' };
  componentDidCatch(e: any, i: any) { log.add('error', `screen: ${e?.message ?? e} ${String(i?.componentStack ?? '').slice(0, 600)}`); }
  static getDerivedStateFromError(e: any) { return { err: String(e?.message ?? e) }; }
  render() {
    return this.state.err ? <View style={{ padding: 24, gap: 12 }}><Text style={T.big}>This screen stopped working</Text><Text style={T.dim}>{this.state.err}</Text><Pressable accessibilityRole="button" onPress={() => this.setState({ err: '' })}><Text style={{ color: C.accent, fontSize: 16 }}>Try again</Text></Pressable></View> : this.props.children;
  }
}

const Layer = ({ show, children }: { show: boolean; children: React.ReactNode }) => (
  <View style={{ flex: 1, display: show ? 'flex' : 'none' }}><VisibleCtx.Provider value={show}><Guard>{children}</Guard></VisibleCtx.Provider></View>
);

export default function App() {
  useKeepAwake();
  const [tab, setTab] = useState(0), [stack, setStack] = useState<{ key: number; title: string; node: React.ReactNode }[]>([]);
  const next = useRef(1);
  useEffect(() => { void orbits.refresh(); void updater.prepare(); engine.resume(); }, []);              // while there is still internet
  const nav = useMemo<Nav>(() => ({
    push: (title, node) => { log.add('open', title); const key = next.current++; setStack((s) => [...s, { key, title, node }]); },
    pop: () => { log.add('back'); setStack((s) => s.slice(0, -1)); },
    tab: (i) => { log.add('tab', TABS[i][0]); setStack([]); setTab(i); },
  }), []);
  useEffect(() => {
    const h = BackHandler.addEventListener('hardwareBackPress', () => { if (!stack.length && tab === 0) return false; if (stack.length) nav.pop(); else setTab(0); return true; });
    return () => h.remove();
  }, [stack.length, tab]);
  const low = useLow();
  const Tab = TABS[tab][1], top = stack[stack.length - 1];
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
        <NavCtx.Provider value={nav}>
          {/* tabs at the bottom, or at the side when the phone lies down */}
          <View style={{ flex: 1, flexDirection: low ? 'row' : 'column-reverse' }}>
          {!top ? <View style={low ? st.rail : st.tabs}>{TABS.map(([name, , icon], i) => (
            <Pressable key={name} accessibilityRole="tab" accessibilityLabel={name} accessibilityState={{ selected: i === tab }} onPress={() => { log.add('tab', name); setTab(i); }} style={[{ flex: 1, alignItems: 'center' }, low ? { justifyContent: 'center', borderLeftWidth: 3, borderLeftColor: i === tab ? C.accent : 'transparent' } : { paddingTop: 7, paddingBottom: 6, borderTopWidth: 3, borderTopColor: i === tab ? C.accent : 'transparent' }]}>
              <Svg width={24} height={24} viewBox="0 0 24 24"><Path d={icon} stroke={i === tab ? C.accent : C.dim} strokeWidth={2} fill="none" strokeLinecap="round" strokeLinejoin="round" /></Svg>
              <Text style={{ color: i === tab ? C.text : C.dim, fontSize: 12, fontWeight: '700', marginTop: 2 }}>{name}</Text>
            </Pressable>))}</View> : null}
          <View key="main" style={{ flex: 1 }}>
          {top ? <View style={st.head}><Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} onPress={nav.pop} style={{ paddingRight: 14 }}><Text style={{ color: C.accent, fontSize: 17, fontWeight: '600' }}>‹ Back</Text></Pressable><Text style={[T.big, { fontSize: 17, flex: 1 }]} numberOfLines={1}>{top.title}</Text></View> : null}
          {!top ? <StatusStrip /> : null}
          {/* covered screens stay mounted, so going back finds them as they were */}
          <View style={{ flex: 1 }}>
            <Layer key={'tab' + tab} show={!top}><Tab /></Layer>
            {stack.map((s) => <Layer key={s.key} show={s === top}>{s.node}</Layer>)}
          </View>
          </View></View>
        </NavCtx.Provider>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.line },
  rail: { width: 66, borderRightWidth: 1, borderRightColor: C.line, backgroundColor: C.card },
  tabs: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.card },
});
