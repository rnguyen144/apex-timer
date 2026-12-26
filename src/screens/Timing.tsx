import React, { useState } from 'react';
import { View } from 'react-native';
import { engine } from '../engine';
import { Seg, useTick } from '../ui/kit';
import { DragScreen } from './Drag';
import { LapsScreen } from './Laps';

let last: 'drag' | 'lap' = 'drag';
export function TimingScreen() {
  useTick(2);
  const [mode, set] = useState<'drag' | 'lap'>(engine.lap || engine.source?.kind === 'demo-lap' ? 'lap' : last);
  return (
    <View style={{ flex: 1 }}>
      {/* while laps are being timed there is nothing to choose */}
      {engine.lap && mode === 'lap' ? null : <View style={{ alignItems: 'center', paddingTop: 10, paddingHorizontal: 12 }}><Seg items={[['drag', 'Runs: 0-60, 1/4 mile'], ['lap', 'Laps']]} value={mode} onChange={(m) => { last = m; set(m); }} /></View>}
      {mode === 'drag' ? <DragScreen /> : <LapsScreen />}
    </View>
  );
}
