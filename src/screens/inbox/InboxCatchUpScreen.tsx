/**
 * Catch up through the Inbox of every project, over the whole screen: one item after the other, its answers under it,
 * the whole list one tap away and the end in the same place. Leaving it stops it; the rest stays in the Inbox. The
 * computer shows the same beside its list (apps/desktop/src/app/native_inbox/run/ in the main repo, where the user's
 * decision is on packages/gx-core/src/inbox_run.rs).
 */

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';

import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as Clipboard from 'expo-clipboard';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { CatchUpBackdrop, DeckPageCard } from '../../chat/native/cards';
import { askColor } from '../../chat/native/cards/askCard';
import { CardMoreMenu } from '../../chat/native/cards/CardMoreMenu';
import { Glyph, type GlyphName } from '../../chat/native/cards/icons';
import type { SheetSize } from '../../chat/native/cards/pageArtBackdrop';
import type { MenuRow } from '../../chat/native/composer/MenuSheet';
import KeyboardAvoidingContainer from '../../components/common/keyboard/KeyboardAvoidingContainer';
import { useKeyboardTop } from '../../components/common/keyboard/keyboardFrame';
import { useModalSafeArea } from '../../components/common/modalSafeArea';
import { InboxCopy } from '../../copy';
import { inboxMenu, menuAnswer } from '../../inbox/menu';
import { openInboxChat, openInboxItem } from '../../inbox/open';
import type { InboxRun, InboxRunEntry, InboxRunStep, InboxStepId } from '../../inbox/run';
import {
  answerInInboxRun,
  changeInboxRun,
  inboxRun,
  putOffInboxItem,
  skipInboxProject,
  stopInboxRun,
  takeInboxWrite,
  useInboxRunStore,
} from '../../inbox/runStore';
import { useMachinesStore } from '../../machines/store';
import type { RootStackParamList } from '../../navigation/types';
import { attachSessionKey } from '../../terminal/sessions';
import { useStatusBarStyle } from '../../theme/statusBar';
import { useAppearance } from '../../theme/useAppearance';
import { ANSWER_ARM_MS } from '../triage/TriageCard';
import WaitingPage from '../triage/WaitingPage';
import { InboxProjectIcon, RunButton, useRunMask } from './parts';
import RunFoot, { RunUndo, type RunAnswer } from './RunFoot';
import RunItem, { Card, runItemKind } from './RunItem';
import RunListSheet from './RunListSheet';

type Props = NativeStackScreenProps<RootStackParamList, 'InboxCatchUp'>;

const CLOCK_TICK_MS = 30_000;
/** The ⋯ menu's own rows, beside a Live page's: which of them was picked is told by the command itself. */
const COMMANDS = new Map<string, MenuRow>();
function commandOf(op: string): MenuRow {
  const command = COMMANDS.get(op) ?? { type: 'inboxRun', op };
  COMMANDS.set(op, command);
  return command;
}
const ICONS: Record<string, string> = {
  openChat: 'titlebar/message-circle.svg',
  showInChat: 'titlebar/message-circle.svg',
  markAnswered: 'titlebar/circle-check.svg',
  dismiss: 'titlebar/x.svg',
  seen: 'titlebar/x.svg',
  copyCommand: 'titlebar/copy.svg',
  copyReference: 'titlebar/hash.svg',
};

export default function InboxCatchUpScreen({ navigation }: Props) {
  const appearance = useAppearance();
  const run = useInboxRunStore((state) => state.run);
  const [size, setSize] = useState<SheetSize | null>(null);
  useStatusBarStyle(appearance.light);
  useEffect(() => navigation.addListener('beforeRemove', stopInboxRun), [navigation]);
  // Reopened without its run, by a reload of the app: the Inbox is under it.
  useEffect(() => {
    if (inboxRun() === null) navigation.goBack();
  }, [navigation]);
  const leave = useCallback(() => navigation.goBack(), [navigation]);
  return (
    <View style={[styles.fill, { backgroundColor: appearance.background }]}>
      <CatchUpBackdrop open onSize={setSize} />
      {run !== null ? <Run run={run} size={size} onLeave={leave} /> : null}
    </View>
  );
}

function Run({ run, size, onLeave }: { run: InboxRun; size: SheetSize | null; onLeave: () => void }) {
  const appearance = useAppearance();
  const safe = useModalSafeArea();
  const masked = useRunMask(run);
  const keyboardUp = useKeyboardTop() !== null;
  const [listOpen, setListOpen] = useState(false);
  const [changeBox, setChangeBox] = useState(false);
  const [reply, setReply] = useState<string | null>(null);
  const [asks, setAsks] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  /** Where the cards stand on the screen: a page's background goes on from the screen's. */
  const [deck, setDeck] = useState({ x: 0, y: 0 });
  /** What a page keeps before it goes (`PagePlace.leaving`). */
  const leaving = useRef<(() => Promise<void>) | null>(null);
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, []);

  const step = run.step();
  const on = JSON.stringify(run.current);
  /** When this item came up: a tap meant for the one before it does nothing. */
  const since = useRef({ on: '', at: 0 });
  if (since.current.on !== on) since.current = { on, at: Date.now() };
  useEffect(() => {
    const write = takeInboxWrite(inboxRun()?.current ?? null);
    setReply(write === 'reply' ? '' : null);
    setAsks(write === 'askForChanges');
    setChangeBox(false);
  }, [on]);

  /** Goes on once the page on screen kept what was typed on it. */
  const move = useCallback((go: () => void, always = false) => {
    if (!always && Date.now() - since.current.at < ANSWER_ARM_MS) return;
    const keep = leaving.current;
    if (keep === null) go();
    else void keep().then(go);
  }, []);
  const id = step?.id;
  const answer = ({ mark, label, command, opensChat }: RunAnswer): void => {
    if (id === undefined) return;
    const entry = step?.entries[0];
    move(() => {
      answerInInboxRun(id, mark, label, command, opensChat);
      if (opensChat === true && entry !== undefined) openChat(run, entry, false);
    });
  };
  const open = (next: InboxStepId): void => {
    setListOpen(false);
    move(() => changeInboxRun((one) => one.open(next)), true);
  };
  const skip = (project: string): void => move(() => skipInboxProject(project), true);

  const entry = step?.entries[0];
  const showFoot = !changeBox && (!keyboardUp || reply !== null);
  return (
    <KeyboardAvoidingContainer
      enabled={reply !== null}
      style={[styles.fill, safe.page, changeBox && { paddingBottom: 0 }]}
    >
      <Top
        run={run}
        step={step}
        masked={masked}
        onLeave={() => move(onLeave, true)}
        onList={() => setListOpen(true)}
      />
      {step === null || entry === undefined ? (
        <>
          <End run={run} onLeave={onLeave} />
          <RunUndo run={run} masked={masked} />
        </>
      ) : (
        <>
          <View
            style={styles.deck}
            onLayout={({ nativeEvent: { layout } }) =>
              setDeck((was) => (was.x === layout.x && was.y === layout.y ? was : { x: layout.x, y: layout.y }))
            }
          >
          <Item
            key={entry.key}
            run={run}
            step={step}
            entry={entry}
            nowMs={nowMs}
            masked={masked}
            size={size}
            deck={deck}
            leaving={leaving}
            asks={asks}
            onAnswer={answer}
            onSkip={skip}
            onOpen={open}
            onChangeBox={setChangeBox}
          />
          </View>
          {showFoot ? (
            <RunFoot
              key={`foot:${on}`}
              run={run}
              step={step}
              masked={masked}
              reply={reply}
              onReply={setReply}
              onAnswer={answer}
              onLater={() => move(() => putOffInboxItem(step.id))}
              onNext={() => move(() => changeInboxRun((one) => one.advance()), true)}
              onOpenChat={() => openChat(run, entry, true)}
            />
          ) : null}
        </>
      )}
      <RunListSheet
        run={run}
        visible={listOpen}
        onOpen={open}
        onSkip={skip}
        onClose={() => setListOpen(false)}
      />
    </KeyboardAvoidingContainer>
  );
}

/** The item's chat, at what it asks or on its own. Catch up is still there on the way back. */
function openChat(run: InboxRun, { project: key, item }: InboxRunEntry, atItem: boolean): void {
  const project = run.project(key);
  if (project === undefined) return;
  if (atItem) openInboxItem(project, item);
  else openInboxChat(project, item);
}

/** One item: its Live page as its own screen, or its words. */
function Item({
  run,
  step,
  entry,
  nowMs,
  masked,
  size,
  deck,
  leaving,
  asks,
  onAnswer,
  onSkip,
  onOpen,
  onChangeBox,
}: {
  run: InboxRun;
  step: InboxRunStep;
  entry: InboxRunEntry;
  nowMs: number;
  masked: (text: string) => string;
  size: SheetSize | null;
  deck: { x: number; y: number };
  leaving: RefObject<(() => Promise<void>) | null>;
  asks: boolean;
  onAnswer: (answer: RunAnswer) => void;
  onSkip: (project: string) => void;
  onOpen: (id: InboxStepId) => void;
  onChangeBox: (open: boolean) => void;
}) {
  const appearance = useAppearance();
  const project = run.project(entry.project);
  const machine = useMachinesStore((state) => state.machines.find((one) => one.id === project?.machineId));
  const single = step.entries.length === 1;
  const { item } = entry;
  const skippable = run.canSkip();
  const own = single ? inboxMenu(item, { onScreen: true, gone: entry.gone }) : [];
  const rows: MenuRow[] = [
    ...own.map(({ action, label }) =>
      action === null
        ? { heading: true, label }
        : { label, iconPath: ICONS[action] ?? 'titlebar/check.svg', command: commandOf(action) },
    ),
    ...(skippable !== null
      ? [
          ...(own.length > 0 ? [{ separator: true }] : []),
          {
            label: InboxCopy.skip(masked(skippable.name)),
            iconPath: 'titlebar/arrow-up-right.svg',
            command: commandOf('skip'),
          },
        ]
      : []),
  ];
  const runRow = (command: MenuRow): void => {
    const op = String(command.op);
    const answer = menuAnswer(op, item);
    if (answer !== null) onAnswer(answer);
    else if (op === 'openChat' || op === 'showInChat') openChat(run, entry, !item.finished);
    else if (op === 'copyReference') void Clipboard.setStringAsync(item.reference);
    else if (op === 'copyCommand') void Clipboard.setStringAsync(item.copies);
    else if (op === 'skip' && skippable !== null) onSkip(skippable.key);
  };

  const { page, sessionId } = item;
  const target = useMemo(
    () =>
      machine === undefined || project === undefined
        ? null
        : { key: attachSessionKey(machine.id, sessionId), machine, projectId: project.projectId, sessionId },
    // The machine's record is rebuilt on every connection; the page only needs which one it is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [machine?.id, project?.projectId, sessionId],
  );
  if (single && page !== null && target !== null) {
    return (
      <DeckPageCard
        url={page.url}
        title={masked(item.title)}
        meta={runItemKind(item, nowMs)}
        above={
          step.urgent ? (
            <Text style={[styles.waits, { color: askColor(appearance.light) }]}>{InboxCopy.agentWaits}</Text>
          ) : null
        }
        sheetSize={size}
        origin={deck}
        leaving={leaving}
        draw={({ inside, shown, head }) => (
          <WaitingPage
            target={target}
            page={page}
            // Sent, withdrawn or closed by the page itself: it goes like one that was answered.
            onClose={() => changeInboxRun((one) => one.pageSent(page.id))}
            inside={inside}
            inline={{ head, shown, rows, onRow: runRow, onChangeBox, asks }}
          />
        )}
      />
    );
  }
  return (
    <RunItem
      step={step}
      left={run.toCome()}
      tools={<CardMoreMenu rows={rows} dispatch={(command) => runRow(command)} color={appearance.foreground} />}
      nowMs={nowMs}
      masked={masked}
      onOpen={onOpen}
    />
  );
}

/** Whose turn it is, how far the run is, and the way out. */
function Top({
  run,
  step,
  masked,
  onLeave,
  onList,
}: {
  run: InboxRun;
  step: InboxRunStep | null;
  masked: (text: string) => string;
  onLeave: () => void;
  onList: () => void;
}) {
  const appearance = useAppearance();
  const { foreground, muted } = appearance;
  const project = step === null ? undefined : run.project(step.entries[0]?.project ?? '');
  // In Urgent the project named beside it holds more than the group does.
  const place = step?.urgent === true ? null : run.place();
  const button = (name: GlyphName, label: string, press: () => void) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={press}
      style={({ pressed }) => [styles.icon, pressed && { backgroundColor: appearance.neutralFill }]}
    >
      <Glyph name={name} size={21} color={foreground} />
    </Pressable>
  );
  return (
    <>
      <View style={styles.top}>
        {button('x', InboxCopy.stop, onLeave)}
        <View style={styles.heading}>
          {project !== undefined ? (
            <>
              <InboxProjectIcon project={project} title={masked(project.name)} />
              <Text numberOfLines={1} style={[styles.name, { color: foreground }]}>
                {masked(project.name)}
              </Text>
              {place !== null && place.of > 1 ? (
                <Text style={[styles.place, { color: muted }]}>{InboxCopy.place(place.at, place.of)}</Text>
              ) : null}
            </>
          ) : null}
        </View>
        {step !== null ? button('list', InboxCopy.showList, onList) : null}
      </View>
      <View style={[styles.progress, { backgroundColor: appearance.border }]}>
        <View style={{ height: 2, width: `${run.progress() * 100}%`, backgroundColor: foreground }} />
      </View>
    </>
  );
}

function End({ run, onLeave }: { run: InboxRun; onLeave: () => void }) {
  const appearance = useAppearance();
  const { title, done, kept } = run.endWords();
  const more = run.rest() > 0;
  return (
    <Card left={0}>
    <View style={styles.end}>
      <View style={[styles.endMark, { backgroundColor: appearance.neutralFill }]}>
        <Glyph name="circle-check" size={24} color={appearance.foreground} />
      </View>
      <Text accessibilityRole="header" style={[styles.endTitle, { color: appearance.foreground }]}>
        {title}
      </Text>
      {[done, kept].map((words) =>
        words.length > 0 ? (
          <Text key={words} style={[styles.endWords, { color: appearance.muted }]}>
            {words}
          </Text>
        ) : null,
      )}
      <View style={styles.endButtons}>
        {more ? (
          <RunButton label={InboxCopy.backToInbox} grow={false} appearance={appearance} onPress={onLeave} />
        ) : null}
        <RunButton
          label={more ? InboxCopy.goOn : InboxCopy.backToInbox}
          primary
          grow={false}
          appearance={appearance}
          testID="inbox-run-end"
          onPress={more ? () => changeInboxRun((one) => one.goOn()) : onLeave}
        />
      </View>
    </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  deck: { flex: 1, marginTop: 8 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 48, paddingHorizontal: 6 },
  icon: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  heading: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { flexShrink: 1, fontSize: 15, fontWeight: '600' },
  place: { fontSize: 13, fontVariant: ['tabular-nums'] },
  progress: { height: 2 },
  waits: { fontSize: 13, lineHeight: 18, paddingHorizontal: 16, paddingBottom: 6 },
  end: { alignItems: 'center', gap: 8, paddingVertical: 18 },
  endMark: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  endTitle: { fontSize: 20, lineHeight: 27, fontWeight: '600', textAlign: 'center', paddingTop: 6 },
  endWords: { fontSize: 14, lineHeight: 20, textAlign: 'center' },
  endButtons: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, paddingTop: 12 },
});
