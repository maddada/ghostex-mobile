/**
 * Catch up (gx-chat-core `extras::inbox_catch_up`, the dock's `catchUpButton` and `catchUp`): the
 * Inbox's Catch up row (and ⋯ item) and the run it starts. A status, the pause between statuses and
 * asks, and the end show as one card in a sheet: swipe the card right to read it, left to keep it
 * for later, with Undo. An ask opens as itself (a page in its window, any other ask in its sheet)
 * with a thin Catch up strip above the Inbox carrying Later and Stop; answering it moves on by
 * itself. The end card closes itself after `closeAfterMs`. The phone only lays out what the core
 * gives; an older core sends neither and nothing is drawn.
 *
 * CDXC:Coordinators 2026-12-06 SEE-ALSO: the user's decision lives in the main repo's
 * packages/gx-chat-core/src/extras/inbox_catch_up.rs; the desktop draws the same run
 * (apps/desktop/src/app/native_chat/inbox_catch_up.rs).
 */
import { useEffect, useMemo, useRef } from 'react';
import { Animated, PanResponder, Pressable, Text, View } from 'react-native';

import type { ChatDocument } from '../../rust/document';
import { Sheet } from '../composer/Sheet';
import { PROSE_LINE, PROSE_SIZE, themedStyles, useTranscriptTheme } from '../transcript/theme';
import { Glyph } from './icons';
import { VISUAL as WORKING_VISUAL } from './WorkingStrip';
import { arr, isTrue, obj, str, type JsonRecord } from './json';

type Dispatch = (action: never) => void;

const SWIPE_AT = 90;

/** The run, or null while none is going. */
export function dockCatchUp(document: ChatDocument | null): JsonRecord | null {
  return obj(obj(document?.workDock)?.catchUp);
}

/** Catch up's row and ⋯ item, or null with nothing to go through. */
export function dockCatchUpButton(document: ChatDocument | null): JsonRecord | null {
  return obj(obj(document?.workDock)?.catchUpButton);
}

/** The first row of the open Inbox: Catch up and what it goes through, a quiet filled row, never
 * accent coloured; folded, the header's ⋯ sheet carries it (Q776 C, WorkCards.tsx `DockHeader`). */
export function CatchUpRow({ value, dispatch }: { value: JsonRecord; dispatch: Dispatch }) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  const command = obj(value.command);
  const hint = str(value, 'hint');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${str(value, 'label')}: ${hint}`}
      onPress={() => {
        if (command !== null) dispatch(command as never);
      }}
      style={({ pressed }) => [styles.catchUpRow, { backgroundColor: pressed ? P.neutralFillPressed : P.neutralFill }]}
    >
      <Glyph name="stack" size={13} color={P.cardMuted} />
      <Text style={styles.headButtonText}>{str(value, 'label')}</Text>
      <Text numberOfLines={1} style={styles.catchUpRowHint}>
        {`· ${hint}, one at a time`}
      </Text>
      <Glyph name="chevron-right" size={13} color={P.cardMuted} />
    </Pressable>
  );
}

/**
 * Opens each ask the run reaches once (`seq`): a page through its `open`, any other ask in the
 * dock's own sheet (`showAsk`); and tells the core it was opened. Closes the end card after its
 * `closeAfterMs`.
 */
export function useCatchUpRun(value: JsonRecord | null, dispatch: Dispatch, showAsk: (key: string) => void) {
  const phase = str(value, 'phase');
  const ask = obj(value?.ask);
  const seq = phase === 'ask' ? str(ask, 'seq') : '';
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (value === null) opened.current = null;
    if (seq.length === 0 || opened.current === seq || ask === null) return;
    opened.current = seq;
    const key = str(ask, 'key');
    dispatch({ type: 'inboxCatchUp', op: 'opened', key } as never);
    const open = obj(ask.open);
    const panel = str(ask, 'panel');
    if (panel.length > 0) showAsk(panel);
    else if (open !== null) dispatch(open as never);
    // `ask` is read once per new `seq`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seq]);
  const closeAfter = phase === 'end' ? Number(obj(value?.end)?.closeAfterMs ?? 2000) : 0;
  useEffect(() => {
    if (closeAfter <= 0) return;
    const timer = setTimeout(() => dispatch({ type: 'inboxCatchUp', op: 'close' } as never), closeAfter);
    return () => clearTimeout(timer);
  }, [closeAfter, dispatch]);
}

/** While an ask is open: "Catch up, Ask 1 of 3" with Later and Stop, above the Inbox. */
export function CatchUpStrip({ value, dispatch }: { value: JsonRecord | null; dispatch: Dispatch }) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  if (value === null || str(value, 'phase') !== 'ask') return null;
  const ask = obj(value.ask);
  const later = obj(obj(ask?.later)?.command);
  const stop = obj(obj(ask?.stop)?.command);
  return (
    <View style={styles.strip}>
      <Glyph name="stack" size={13} color={P.cardMuted} />
      <Text style={styles.stripText} numberOfLines={1}>
        <Text style={styles.stripTitle}>{str(value, 'title')}</Text>
        {`  ${str(value, 'counts')}`}
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={() => later !== null && dispatch(later as never)}
        style={({ pressed }) => [styles.smallButton, { backgroundColor: pressed ? P.neutralFillPressed : P.neutralFill }]}
      >
        <Text style={styles.smallButtonText}>{str(obj(ask?.later), 'label') || 'Later'}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" hitSlop={8} onPress={() => stop !== null && dispatch(stop as never)}>
        {({ pressed }) => (
          <Text style={[styles.stopText, pressed && { color: P.foreground }]}>{str(obj(ask?.stop), 'label') || 'Stop'}</Text>
        )}
      </Pressable>
    </View>
  );
}

/** The run's card in a sheet: a status, the pause, or the end. */
export function CatchUpSheet({ value, dispatch }: { value: JsonRecord | null; dispatch: Dispatch }) {
  const phase = str(value, 'phase');
  const visible = value !== null && (phase === 'status' || phase === 'pause' || phase === 'end');
  const close = obj(value?.close);
  return (
    <Sheet
      visible={visible}
      onClose={() => close !== null && dispatch(close as never)}
      title={str(value, 'title') || 'Catch up'}
      subtitle={str(value, 'counts')}
      maxHeight="90%"
    >
      {value !== null ? <CatchUpBody value={value} dispatch={dispatch} /> : null}
    </Sheet>
  );
}

function CatchUpBody({ value, dispatch }: { value: JsonRecord; dispatch: Dispatch }) {
  const styles = useStyles();
  const phase = str(value, 'phase');
  const undo = obj(value.undo);
  return (
    <View style={styles.body}>
      <Progress value={value} />
      {phase === 'status' ? <StatusCard value={value} dispatch={dispatch} /> : null}
      {phase === 'pause' ? <Pause pause={obj(value.pause)} dispatch={dispatch} /> : null}
      {phase === 'end' ? <End end={obj(value.end)} dispatch={dispatch} /> : null}
      {undo !== null && phase === 'status' ? <Undo undo={undo} dispatch={dispatch} /> : null}
    </View>
  );
}

function Progress({ value }: { value: JsonRecord }) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  const split = typeof value.statusesSplit === 'number' ? value.statusesSplit : 0;
  return (
    <View style={styles.progress}>
      {arr(value.progress).map((segment, index) => (
        <View
          key={index}
          style={[
            styles.segment,
            index === split && split > 0 && { marginLeft: 8 },
            { backgroundColor: P.ink(isTrue(obj(segment) ?? {}, 'done') ? 0.7 : 0.12) },
          ]}
        />
      ))}
    </View>
  );
}

/** A status: who sent it and where it sits among that thread's, its title and when; swipe right to read, left for later. */
function StatusCard({ value, dispatch }: { value: JsonRecord; dispatch: Dispatch }) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  const card = obj(value.card) ?? {};
  const read = obj(card.read);
  const later = obj(card.later);
  const open = obj(card.open);
  const tx = useRef(new Animated.Value(0)).current;
  const actions = useRef({ read, later });
  actions.current = { read, later };
  const pageId = str(card, 'pageId');
  useEffect(() => {
    tx.setValue(0);
  }, [pageId, tx]);
  const pan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_evt, gesture) =>
          Math.abs(gesture.dx) > 12 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.4,
        onPanResponderMove: (_evt, gesture) => tx.setValue(gesture.dx),
        onPanResponderRelease: (_evt, gesture) => {
          const { read: right, later: left } = actions.current;
          const command = gesture.dx >= SWIPE_AT ? right : gesture.dx <= -SWIPE_AT ? left : null;
          if (command === null) {
            Animated.spring(tx, { toValue: 0, useNativeDriver: true, bounciness: 4 }).start();
            return;
          }
          Animated.timing(tx, { toValue: gesture.dx > 0 ? 480 : -480, duration: 160, useNativeDriver: true }).start(() =>
            dispatch(command as never),
          );
        },
        onPanResponderTerminate: () => Animated.spring(tx, { toValue: 0, useNativeDriver: true }).start(),
      }),
    [dispatch, tx],
  );
  const rotate = tx.interpolate({ inputRange: [-300, 0, 300], outputRange: ['-6deg', '0deg', '6deg'] });
  return (
    <View>
      <Animated.View {...pan.panHandlers} style={[styles.card, { transform: [{ translateX: tx }, { rotate }] }]}>
        <View style={styles.cardTop}>
          <Text style={styles.cardThread} numberOfLines={1}>
            {str(card, 'thread')}
          </Text>
          <Text style={styles.muted}>{str(card, 'place')}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={str(card, 'openLabel') || 'Open page'}
          onPress={() => open !== null && dispatch(open as never)}
          style={({ pressed }) => [styles.picture, pressed && { backgroundColor: P.ink(0.06) }]}
        >
          <Glyph name="file" size={22} color={P.cardMuted} />
          <Text style={styles.muted}>{str(card, 'openLabel') || 'Open page'}</Text>
        </Pressable>
        <Text style={styles.cardTitle}>{str(card, 'title')}</Text>
        <View style={styles.sentLine}>
          <Glyph name="file" size={13} color={P.cardMuted} />
          <Text style={styles.muted}>{str(card, 'sent')}</Text>
        </View>
      </Animated.View>
      <Text style={styles.hint}>{str(card, 'hint')}</Text>
      <View style={styles.buttons}>
        <FilledButton label={str(card, 'laterLabel') || 'Later'} onPress={() => later !== null && dispatch(later as never)} />
        <FilledButton label={str(card, 'readLabel') || 'Read'} onPress={() => read !== null && dispatch(read as never)} />
      </View>
    </View>
  );
}

function Pause({ pause, dispatch }: { pause: JsonRecord | null; dispatch: Dispatch }) {
  const styles = useStyles();
  const go = obj(obj(pause?.go)?.command);
  const stop = obj(obj(pause?.stop)?.command);
  return (
    <View style={styles.done}>
      <Done title={str(pause, 'title')} chips={arr(pause?.chips)} />
      <Text style={styles.prose}>{str(pause, 'line')}</Text>
      <View style={styles.buttons}>
        <FilledButton label={str(obj(pause?.go), 'label')} onPress={() => go !== null && dispatch(go as never)} />
        <TextButton label={str(obj(pause?.stop), 'label')} onPress={() => stop !== null && dispatch(stop as never)} />
      </View>
    </View>
  );
}

function End({ end, dispatch }: { end: JsonRecord | null; dispatch: Dispatch }) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  const back = obj(obj(end?.back)?.command);
  const kept = arr(end?.kept)
    .map(obj)
    .filter((row): row is JsonRecord => row !== null);
  const note = str(end, 'note');
  return (
    <View style={styles.done}>
      <Done title={str(end, 'title')} chips={arr(end?.chips)} />
      {kept.length > 0 ? (
        <View style={styles.kept}>
          {kept.map((row, index) => (
            <View key={str(row, 'key') || String(index)} style={[styles.keptRow, index > 0 && styles.keptRule]}>
              <Glyph
                name={str(row, 'kind') === 'status' ? 'file' : 'help-circle'}
                size={13}
                color={str(row, 'kind') === 'status' ? P.cardMuted : '#f472b6'}
              />
              <Text style={styles.keptTitle} numberOfLines={1}>
                {str(row, 'title')}
              </Text>
              <Text style={styles.muted}>{str(row, 'age')}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {note.length > 0 ? <Text style={styles.prose}>{note}</Text> : null}
      <FilledButton label={str(obj(end?.back), 'label')} onPress={() => back !== null && dispatch(back as never)} />
    </View>
  );
}

function Done({ title, chips }: { title: string; chips: unknown[] }) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  return (
    <>
      <View style={styles.doneMark}>
        <Glyph name="circle-check" size={20} color={P.foreground} />
      </View>
      <Text style={styles.doneTitle}>{title}</Text>
      <View style={styles.chips}>
        {chips
          .map(obj)
          .filter((chip): chip is JsonRecord => chip !== null)
          .map((chip, index) => (
            <View key={index} style={styles.chip}>
              <Text style={styles.chipCount}>{String(chip.count ?? 0)}</Text>
              <Text style={styles.muted}>{str(chip, 'label')}</Text>
            </View>
          ))}
      </View>
    </>
  );
}

function Undo({ undo, dispatch }: { undo: JsonRecord; dispatch: Dispatch }) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  const command = obj(undo.command);
  return (
    <View style={styles.undo}>
      <Glyph name="check" size={13} color={P.cardMuted} />
      <Text style={styles.undoText} numberOfLines={1}>
        {str(undo, 'label')}
      </Text>
      <TextButton label="Undo" onPress={() => command !== null && dispatch(command as never)} />
    </View>
  );
}

function FilledButton({ label, onPress }: { label: string; onPress: () => void }) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.button, { backgroundColor: pressed ? P.neutralFillPressed : P.neutralFill }]}
    >
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
}

function TextButton({ label, onPress }: { label: string; onPress: () => void }) {
  const P = useTranscriptTheme();
  const styles = useStyles();
  return (
    <Pressable accessibilityRole="button" hitSlop={8} onPress={onPress}>
      {({ pressed }) => <Text style={[styles.textButton, pressed && { color: P.foreground }]}>{label}</Text>}
    </Pressable>
  );
}

const useStyles = themedStyles((P) => ({
  catchUpRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 2,
    marginTop: 2,
    marginBottom: 4,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
  },
  catchUpRowHint: { flex: 1, minWidth: 0, fontSize: WORKING_VISUAL.fontSize, color: P.cardMuted },
  headButtonText: { fontSize: WORKING_VISUAL.fontSize, color: P.foreground },
  strip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 38,
    paddingHorizontal: 12,
    marginBottom: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: P.inputBorder,
    backgroundColor: P.cardPanel,
  },
  stripText: { flex: 1, minWidth: 0, fontSize: PROSE_SIZE, color: P.cardMuted },
  stripTitle: { fontWeight: '600', color: P.foreground },
  smallButton: { height: 26, paddingHorizontal: 10, borderRadius: 6, justifyContent: 'center' },
  smallButtonText: { fontSize: PROSE_SIZE, color: P.foreground },
  stopText: { fontSize: PROSE_SIZE, color: P.muted, paddingHorizontal: 4 },
  body: { paddingHorizontal: 16, paddingBottom: 16, gap: 12 },
  progress: { flexDirection: 'row', gap: 4 },
  segment: { flex: 1, height: 3, borderRadius: 2 },
  card: {
    gap: 10,
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: P.inputBorder,
    backgroundColor: P.cardPanel,
  },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardThread: { flex: 1, minWidth: 0, fontSize: PROSE_SIZE, fontWeight: '600', color: P.foreground },
  picture: {
    height: 160,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: P.inputBorder,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  cardTitle: { fontSize: PROSE_SIZE, lineHeight: PROSE_LINE, fontWeight: '600', color: P.foreground },
  sentLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  muted: { fontSize: PROSE_SIZE, color: P.cardMuted },
  hint: { fontSize: PROSE_SIZE, color: P.cardMuted, textAlign: 'center', marginTop: 10 },
  buttons: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 10, marginTop: 10 },
  button: { height: 36, paddingHorizontal: 16, borderRadius: 8, justifyContent: 'center' },
  buttonText: { fontSize: PROSE_SIZE, color: P.foreground },
  textButton: { fontSize: PROSE_SIZE, color: P.muted, paddingHorizontal: 6 },
  done: { alignItems: 'center', gap: 12, paddingVertical: 12 },
  doneMark: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: P.ink(0.06),
  },
  doneTitle: { fontSize: 18, fontWeight: '600', color: P.foreground },
  chips: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6 },
  chip: { flexDirection: 'row', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, backgroundColor: P.ink(0.06) },
  chipCount: { fontSize: PROSE_SIZE, color: P.foreground },
  prose: { fontSize: PROSE_SIZE, lineHeight: PROSE_LINE, color: P.prose, textAlign: 'center' },
  kept: { alignSelf: 'stretch', borderRadius: 8, borderWidth: 1, borderColor: P.inputBorder },
  keptRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 8 },
  keptRule: { borderTopWidth: 1, borderTopColor: P.inputBorder },
  keptTitle: { flex: 1, minWidth: 0, fontSize: PROSE_SIZE, color: P.foreground },
  undo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: P.inputBorder,
  },
  undoText: { flex: 1, minWidth: 0, fontSize: PROSE_SIZE, color: P.muted },
}));
