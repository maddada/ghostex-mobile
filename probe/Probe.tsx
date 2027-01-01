/**
 * Test page for #3694, never committed: removes a sheet's owner while the sheet opens or closes, in every combination,
 * a batch at a time. `turn.py` taps "next", then "taps", whose count has to go up: standing still or out of sight means taps are dead.
 * Runs unchanged on main (no LastingSheets) and on the branch.
 */
import { NavigationContainer, NavigationContext } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { Fragment, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { LayoutAnimation, Modal as PlainModal, Pressable, Settings, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as SheetModule from '../src/chat/native/composer/Sheet';
import * as AppModal from '../src/components/common/AppModal';

const { Sheet } = SheetModule;
const Lasting: ComponentType<{ children: ReactNode }> = (SheetModule as any).LastingSheets ?? Fragment;
const hasFix = (SheetModule as any).LastingSheets !== undefined;
const Stack = createNativeStackNavigator();

type Case = { leave: 'open' | 'close'; at: number; layout: boolean; inner: boolean; pop: boolean };
const CASES: Case[] = [];
for (const pop of [false, true])
  for (const inner of [false, true])
    for (const layout of [false, true]) {
      for (const at of [0, 60, 150, 400]) CASES.push({ leave: 'open', at, layout, inner, pop });
      for (const at of [0, 100, 190, 210, 260]) CASES.push({ leave: 'close', at, layout, inner, pop });
    }

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
type Shown = { id: number; open: boolean; inner: boolean } | null;
const live: { set: (shown: Shown) => void; nav: any } = { set: () => undefined, nav: null };

function Card({ shown }: { shown: NonNullable<Shown> }) {
  return (
    <View style={{ padding: 20, backgroundColor: '#456' }}>
      <Text>card {shown.id}</Text>
      <Sheet
        visible={shown.open}
        onClose={() => undefined}
        title={`sheet ${shown.id}`}
        nested={
          <Sheet visible={shown.inner && shown.open} onClose={() => undefined} title="inner">
            <Text style={{ padding: 30, color: 'red' }}>inner</Text>
          </Sheet>
        }
      >
        <Text style={{ padding: 60, color: 'red' }}>sheet {shown.id}</Text>
      </Sheet>
    </View>
  );
}

function Cards() {
  const [shown, setShown] = useState<Shown>(null);
  useEffect(() => {
    live.set = setShown;
    return () => void (live.set = () => undefined);
  }, []);
  return (
    <View style={{ flex: 1, paddingTop: 300 }}>
      <Lasting>{shown !== null ? <Card key={shown.id} shown={shown} /> : null}</Lasting>
    </View>
  );
}

let serial = 0;
async function runCase(c: Case) {
  const id = ++serial;
  live.nav.navigate('Cards');
  await wait(700);
  live.set({ id, open: false, inner: c.inner });
  await wait(50);
  live.set({ id, open: true, inner: c.inner });
  if (c.leave === 'close') {
    await wait(c.inner ? 1100 : 600);
    live.set({ id, open: false, inner: c.inner });
  }
  await wait(c.at);
  const leave = () => {
    if (c.layout) LayoutAnimation.configureNext(LayoutAnimation.create(200, 'easeInEaseOut', 'opacity'));
    if (c.pop) live.nav.goBack();
    // The next card comes at once and its sheet opens with it, as when somebody answers fast.
    else live.set({ id: ++serial, open: true, inner: false });
  };
  if (c.pop && hasFix) (AppModal as any).closeSheetPage(leave);
  else leave();
  if (!c.pop) {
    await wait(900);
    live.set({ id: serial, open: false, inner: false });
    await wait(450);
    live.set(null);
    await wait(150);
    live.nav.goBack();
  }
  await wait(c.pop ? 1300 : 800);
}

/** What the driver gave at launch (`-probeFrom 12`), which iOS puts among the app's settings as words. */
const given = (name: string, fallback: number) => Number(Settings.get(name) ?? fallback);

function Home({ navigation }: any) {
  live.nav = navigation;
  const size = given('probeSize', 12);
  const [from, setFrom] = useState(given('probeFrom', 0));
  const [state, setState] = useState('idle');
  const [taps, setTaps] = useState(0);
  const busy = useRef(false);
  // The control: an empty window left over the app on purpose. The driver has to call this one dead.
  const control = given('probeControl', 0) === 1;
  const next = async () => {
    if (busy.current || from >= CASES.length) return;
    busy.current = true;
    const end = Math.min(from + size, CASES.length);
    setState('running');
    for (let i = from; i < end; i += 1) await runCase(CASES[i]!);
    setFrom(end);
    setState('idle');
    busy.current = false;
  };
  const button = (label: string, onPress: () => void) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}>
      <Text style={{ padding: 40, fontSize: 20, color: 'white', backgroundColor: '#064' }}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', gap: 40, backgroundColor: '#123' }}>
      {button(`next ${from} ${CASES.length} ${state} ${hasFix ? 'repair' : 'main'}`, () => void next())}
      {button(`taps ${taps}`, () => setTaps((count) => count + 1))}
      {control ? (
        <PlainModal transparent visible>
          <View />
        </PlainModal>
      ) : null}
    </View>
  );
}

export default function Probe() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <AppModal.WindowPages.Provider value={NavigationContext}>
        <SafeAreaProvider>
          <NavigationContainer>
            <Stack.Navigator>
              <Stack.Screen name="Home" component={Home} />
              <Stack.Screen name="Cards" component={Cards} />
            </Stack.Navigator>
          </NavigationContainer>
        </SafeAreaProvider>
      </AppModal.WindowPages.Provider>
    </GestureHandlerRootView>
  );
}
