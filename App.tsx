import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useKeepAwake } from 'expo-keep-awake';
import { C, NavCtx, T, VisibleCtx, type Nav } from './src/ui/kit';
import { orbits } from './src/io/orbits';
import { DragScreen } from './src/screens/Drag';
import { LapsScreen } from './src/screens/Laps';
import { MapScreen } from './src/screens/Map';
import { HistoryScreen } from './src/screens/History';
import { MoreScreen } from './src/screens/More';

const TABS: [string, React.ComponentType][] = [['Drag', DragScreen], ['Laps', LapsScreen], ['Map', MapScreen], ['History', HistoryScreen], ['More', MoreScreen]];

/** One broken screen must not take the timer down with it. */
class Guard extends React.Component<{ children: React.ReactNode }, { err: string }> {
  state = { err: '' };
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
  useEffect(() => { void orbits.refresh(); }, []);              // while there is still internet
  const nav = useMemo<Nav>(() => ({
    push: (title, node) => { const key = next.current++; setStack((s) => [...s, { key, title, node }]); },
    pop: () => setStack((s) => s.slice(0, -1)),
    tab: (i) => { setStack([]); setTab(i); },
  }), []);
  useEffect(() => {
    const h = BackHandler.addEventListener('hardwareBackPress', () => { if (!stack.length && tab === 0) return false; if (stack.length) nav.pop(); else setTab(0); return true; });
    return () => h.remove();
  }, [stack.length, tab]);
  const Tab = TABS[tab][1], top = stack[stack.length - 1];
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
        <NavCtx.Provider value={nav}>
          {top ? <View style={st.head}><Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} onPress={nav.pop} style={{ paddingRight: 14 }}><Text style={{ color: C.accent, fontSize: 17, fontWeight: '600' }}>‹ Back</Text></Pressable><Text style={[T.big, { fontSize: 17, flex: 1 }]} numberOfLines={1}>{top.title}</Text></View> : null}
          {/* covered screens stay mounted, so going back finds them as they were */}
          <View style={{ flex: 1 }}>
            <Layer key={'tab' + tab} show={!top}><Tab /></Layer>
            {stack.map((s) => <Layer key={s.key} show={s === top}>{s.node}</Layer>)}
          </View>
          {!top ? <View style={st.tabs}>{TABS.map(([name], i) => (
            <Pressable key={name} accessibilityRole="tab" accessibilityLabel={name} accessibilityState={{ selected: i === tab }} onPress={() => setTab(i)} style={{ flex: 1, alignItems: 'center', paddingVertical: 12, borderTopWidth: 3, borderTopColor: i === tab ? C.accent : 'transparent' }}>
              <Text style={{ color: i === tab ? C.text : C.dim, fontSize: 14, fontWeight: '700' }}>{name}</Text>
            </Pressable>))}</View> : null}
        </NavCtx.Provider>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.line },
  tabs: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.card },
});
