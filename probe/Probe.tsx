/**
 * Test page for W1659, never for merging: the app's own question card in the chat box's place (`QuestionInBoxPlace`), under a
 * plain box as tall as the least of the Inbox, in a column measured as the chat screen's. No server, no chat core: one made-up question.
 * Modes: 0 upright; 1 low, the column over the keyboard is 120 as on a phone on its side; 2 upright without the lift, the counter-check.
 * `turn.py` picks the mode by launch argument; "mode" goes on by hand. The first line tells the keyboard's top and the Inbox.
 */
import { useCallback, useMemo, useState } from 'react';
import { Keyboard, Platform, Pressable, Settings, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';

import { NativeChatCards, QuestionInBoxPlace } from '../src/chat/native/cards/NativeChatCards';
import { DOCK_LEAST_HEIGHT } from '../src/chat/native/cards/WorkCards';
import { useChatColumn } from '../src/chat/native/chatColumn';
import { ChatPlacementProvider, type ChatPlacement } from '../src/chat/native/chatPlacement';
import { useKeyboardTop } from '../src/components/common/keyboard/keyboardFrame';

const LONG =
  'Which cakes go in the spring window? Think of the heat by the glass, of the people who walk by on their way to the station, and of what can stand for a whole day without melting. ';
const PROMPT = {
  kind: 'question',
  questions: [
    {
      header: 'Window',
      question: LONG.repeat(5),
      multiSelect: true,
      options: ['Lemon cake', 'Plum tart', 'Wedding sampler', 'Carrot cake'].map((label) => ({
        label,
        description: 'Keeps well until the evening',
      })),
    },
  ],
};
const SIDEWAYS_COLUMN = 120;
const noop = () => undefined;

function Page() {
  const first = Platform.OS === 'ios' ? Number(Settings.get('probeMode') ?? 0) : 0;
  const [mode, setMode] = useState(first);
  const [other, setOther] = useState('');
  const [picks, setPicks] = useState<number[]>([]);
  const [givesWay, setGivesWay] = useState(false);
  const [height, setHeight] = useState(0);
  const insets = useSafeAreaInsets();
  const keyboardTop = useKeyboardTop();
  const [lastTop, setLastTop] = useState(480);
  if (keyboardTop !== null && keyboardTop !== lastTop) setLastTop(keyboardTop);
  const { column, transcript, frame, measure } = useChatColumn(true);
  const chat = useMemo(
    () =>
      ({
        state: null,
        painted: null,
        composer: null,
        machine: null,
        dispatch: (action: any) => {
          if (action.type === 'questionText') setOther(action.text);
          const at = action.optionIndex ?? action.index;
          if (typeof at === 'number')
            setPicks((was) => (was.includes(at) ? was.filter((one) => one !== at) : [...was, at]));
        },
        attachFiles: async () => undefined,
        uploadFiles: async () => [],
        query: () => null,
        queryAnswered: () => true,
        queryAsync: async () => null,
        onViewRequest: () => noop,
      }) as any,
    [],
  );
  const document = {
    prompt: PROMPT,
    questionCard: {
      visible: true,
      questionIndex: 0,
      controls: { hasAnswer: other !== '', disabled: other === '' && picks.length === 0, label: 'Send answer' },
      drafts: [{ indices: picks, other }],
      answering: false,
      busy: false,
      loading: false,
    },
  } as any;
  const placement = useMemo<ChatPlacement>(() => ({ inPane: mode === 2, size: null }), [mode]);
  const onGivesWay = useCallback((gives: boolean) => setGivesWay(gives), []);
  const head = mode === 1 ? lastTop - SIDEWAYS_COLUMN : insets.top + 92;
  const words = `state mode ${mode} keyboard ${keyboardTop === null ? 0 : Math.round(keyboardTop)} inbox ${givesWay ? 'gone' : 'shown'} question ${height}`;
  return (
    <ChatPlacementProvider value={placement}>
      <View style={{ flex: 1, backgroundColor: '#15181c' }}>
        <View style={{ height: head, paddingTop: insets.top, paddingHorizontal: 12, backgroundColor: '#2a3038' }}>
          <Text accessibilityLabel={words} style={{ color: '#fff', fontSize: 12 }}>
            {words}
          </Text>
          <View style={{ flexDirection: 'row', gap: 12, paddingTop: 8 }}>
            <Pressable accessibilityRole="button" accessibilityLabel="down" onPress={() => Keyboard.dismiss()}>
              <Text style={{ color: '#9cf', padding: 10 }}>keyboard down</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="mode" onPress={() => setMode((mode + 1) % 3)}>
              <Text style={{ color: '#9cf', padding: 10 }}>next mode</Text>
            </Pressable>
          </View>
        </View>
        <View ref={column} onLayout={measure} style={{ flex: 1, overflow: 'hidden' }}>
          <View ref={transcript} onLayout={measure} style={{ flex: 1, minHeight: 0 }} />
          <View
            style={{
              height: DOCK_LEAST_HEIGHT - 8,
              marginTop: 8,
              marginHorizontal: 12,
              borderRadius: 12,
              backgroundColor: '#345',
              display: givesWay ? 'none' : 'flex',
            }}
          >
            <Text style={{ color: '#fff', padding: 10 }}>Inbox (a stand-in of its least height)</Text>
          </View>
          <QuestionInBoxPlace
            chat={chat}
            document={document}
            gapBelow={2}
            columnSpace={frame.height < 0 ? undefined : frame.height - frame.transcriptTop}
            dockLeast={DOCK_LEAST_HEIGHT}
            onDockGivesWay={onGivesWay}
            onHeight={setHeight}
          />
        </View>
        <View style={{ height: insets.bottom }} />
      </View>
    </ChatPlacementProvider>
  );
}

export default function Probe() {
  // Loaded first, so the card's modules come up in the app's own order.
  void NativeChatCards;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <Page />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
