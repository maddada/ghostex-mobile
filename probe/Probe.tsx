// Offline iPhone Simulator fixture. No server, app startup, machine, pairing or real commands.
import { NavigationContainer, NavigationContext } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { Fragment, useState, type ComponentType, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { WorkDock } from '../src/chat/native/cards/WorkCards';
import * as Sheets from '../src/chat/native/composer/Sheet';
import { WindowPages } from '../src/components/common/AppModal';
import { ToastHost, showToast } from '../src/components/common/appToast';
import RunFoot from '../src/screens/inbox/RunFoot';

const Lasting: ComponentType<{children: ReactNode}> = (Sheets as any).LastingSheets ?? Fragment;
const variant = Lasting === Fragment ? 'main' : 'repair';
const Stack = createNativeStackNavigator();
const noop = () => {};
const answer = { label: 'Blue', command: { type: 'blue' } };
const snooze = [{ label: 'Indefinite', indefinite: true, command: { type: 'snooze' } }];
const dismiss = { type: 'discard' };
const row = { key: 'one', title: 'Sample', kind: 'ask', buttons: [answer], needs: true, dismiss, snooze,
  menu: [{ label: 'Snooze', action: 'snooze' }, { label: 'Discard', action: 'dismiss' }] };
const waiting = { rows: [row], pings: { label: 'Pings', count: 1,
  snoozeAll: { label: 'Snooze all', choices: snooze }, dismissAll: {label: 'Dismiss all', command: dismiss} } };
const item = { ...row, refused: '', page: null, review: null, reply: null, choices: [], answers: [answer], comment: null };
const run = { looking: () => false, answeredElsewhere: () => false };
const notice = (message: string, durationMs: number, onPress: () => void) =>
  showToast(message, {durationMs, action: { label: 'Undo', countsDown: true, onPress }});

function Home() {
  const [count, setCount] = useState(0);
  const [tabs, setTabs] = useState(0);
  const [step, setStep] = useState(0);
  const [done, setDone] = useState(false);
  const [reader, setReader] = useState(false);
  const button = (label: string, onPress: () => void) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}>
      <Text style={{padding: 16, fontSize: 17, color: 'white', backgroundColor: '#064'}}>{label}</Text>
    </Pressable>
  );
  const finish = () => {
    setDone(true);
    if (reader) notice('Handled', 3500, noop);
  };
  const dock = done ? { rows: [], recent: [row], caughtUp: {label:'All caught up'},
    undoToast:{id:step, label:'Handled', remainingMs:3500, command:{type:'undo'}} } : waiting;
  const reset = (foot: boolean) => {
    setReader(foot);
    setDone(false);
    setStep(i => i + 1);
  };
  return (
    <View style={{flex:1, padding:16, backgroundColor:'#123', gap:20}}>
      <View style={{flexDirection:'row',justifyContent:'space-between'}}>
        {button('tab ' + tabs, () => setTabs(i => i + 1))}
        {button('taps ' + count, () => setCount(i => i + 1))}
      </View>
      <View style={{flexDirection:'row',justifyContent:'space-between'}}>
        {button('Chat card', () => reset(false))}
        {button('Reader card', () => reset(true))}
      </View>
      <Text style={{color:'white'}}>{[variant, step, done ? 'done' : 'ready'].join(' ')}</Text>
      {reader ? (
        <Lasting>
          {!done && <RunFoot key={step} run={run as never} step={{entries:[{key:'one',item}]} as never}
            masked={s=>s} reply={null} comments={false} onAnswer={finish} onReply={noop} onComment={noop}
            onLater={noop} onNext={noop} onOpenChat={noop} onAddToChat={noop} inCard={null}
            page={null} onPage={noop} pageSent={false} />}
        </Lasting>
      ) : (
        <WorkDock document={{workDock:dock} as never} chat={{machine:null, dispatch:(cmd:any) => {
          if (['blue','discard','snooze'].includes(cmd.type)) finish();
        }} as never} onUndoToast={notice} />
      )}
    </View>
  );
}

export default function Probe() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <WindowPages.Provider value={NavigationContext}>
        <SafeAreaProvider>
          <NavigationContainer>
            <Stack.Navigator><Stack.Screen name="Home" component={Home} /></Stack.Navigator>
          </NavigationContainer>
          <ToastHost />
        </SafeAreaProvider>
      </WindowPages.Provider>
    </GestureHandlerRootView>
  );
}
