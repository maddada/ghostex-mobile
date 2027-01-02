/**
 * Catch up through the Inbox of every project, over the whole screen: one item after the other, its answers under it,
 * the whole list one tap away and the end in the same place. Leaving it stops it; the rest stays in the Inbox. The
 * computer shows the same beside its list (apps/desktop/src/app/native_inbox/run/ in the main repo, where the user's
 * decision is on packages/gx-core/src/inbox_run.rs).
 */

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';

import { useIsFocused } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as Clipboard from 'expo-clipboard';
import { StyleSheet, Text, View } from 'react-native';

import { inboxAnswerSignsIn } from '../../accounts/relayedSignIn';
import { CatchUpBackdrop, CatchUpDeckCover, DeckPageCard } from '../../chat/native/cards';
import { forAgentsRow } from '../../chat/native/cards/InboxStatuses';
import { CardMoreMenu } from '../../chat/native/cards/CardMoreMenu';
import {
  commentDraftRow,
  dropReplyDrafts,
  keepReplyDraft,
  loadReplyDrafts,
  replyDraft,
  useReplyDraft,
  type ReplyDraftScope,
} from '../../chat/native/cards/replyDrafts';
import { CatchUpSeats } from '../../chat/native/cards/CatchUpSeats';
import {
  CatchUpLine,
  LineButton,
  LineDetails,
  ToolsOf,
  toolsSlot,
  type ToolsSlot,
} from '../../chat/native/cards/CatchUpLine';
import { Glyph } from '../../chat/native/cards/icons';
import type { PageBar, PageBarHost, PageBarRow } from '../../chat/native/cards/pageBar';
import type { SheetSize } from '../../chat/native/cards/pageArtBackdrop';
import type { MenuRow } from '../../chat/native/composer/MenuSheet';
import { LastingSheets } from '../../chat/native/composer/Sheet';
import { findMachineRecord, useCloudBoxesStore } from '../../cloudBoxes/store';
import { closeSheetPage } from '../../components/common/AppModal';
import KeyboardAvoidingContainer from '../../components/common/keyboard/KeyboardAvoidingContainer';
import { useKeyboardTop } from '../../components/common/keyboard/keyboardFrame';
import { useModalSafeArea } from '../../components/common/modalSafeArea';
import { InboxCopy } from '../../copy';
import { coreText } from '../../i18n/coreText';
import { inboxItemKey } from '../../inbox/list';
import { inboxMenu, menuAnswer } from '../../inbox/menu';
import { showToast } from '../../components/common/appToast';
import { addToChatDraftWhenReady } from '../../extensions/coordinatorDraft';
import { openInboxChat, openInboxItem } from '../../inbox/open';
import type { PoolSlot } from '../../inbox/pagesAhead';
import type { InboxRun, InboxRunEntry, InboxRunStep, InboxStepId } from '../../inbox/run';
import {
  answerInInboxRun,
  changeInboxRun,
  clearInboxRun,
  endInboxRunAtList,
  hideInboxUndo,
  offerInboxUndo,
  inboxRun,
  putOffInboxItem,
  skipInboxProject,
  startInboxRun,
  stopInboxRun,
  takeInboxWrite,
  useInboxRunStore,
} from '../../inbox/runStore';
import { ratingWords } from '../../inbox/rating';
import { rateSuggestion, useInbox } from '../../inbox/store';
import { useMachinesStore } from '../../machines/store';
import type { RootStackParamList } from '../../navigation/types';
import { attachSessionKey } from '../../terminal/sessions';
import { useStatusBarStyle } from '../../theme/statusBar';
import { useAppearance } from '../../theme/useAppearance';
import WaitingPage from '../triage/WaitingPage';
import { InboxProjectIcon, RunButton, useRunMask } from './parts';
import SecretFoot from './SecretFoot';
import RunFoot, { runUndo, seatColors, type RunAnswer } from './RunFoot';
import RunItem, { AgentWaits, Card, ItemDetails, RUN_COLUMN, runItemKind } from './RunItem';
import RunListSheet from './RunListSheet';
import { useInboxPagesAhead } from './useInboxPagesAhead';

type Props = NativeStackScreenProps<RootStackParamList, 'InboxCatchUp'>;

const CLOCK_TICK_MS = 30_000;
/** How long an item is on screen before a tap counts, as for the approval rows of the chat's Inbox. */
const ANSWER_ARM_MS = 400;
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
  // `Run`'s, for a notice that outlives it.
  const masked = useRef<(text: string) => string>(() => InboxCopy.replied);
  useEffect(() => {
    const offer = (): void => offerInboxUndo((text) => masked.current(text));
    const stops = [
      navigation.addListener('beforeRemove', () => {
        offer();
        stopInboxRun();
      }),
      // A chat opened over it.
      navigation.addListener('blur', offer),
      navigation.addListener('focus', hideInboxUndo),
    ];
    return () => stops.forEach((stop) => stop());
  }, [navigation]);
  // Reopened without its run, by a reload of the app: the Inbox is under it.
  useEffect(() => {
    if (inboxRun() === null) navigation.goBack();
  }, [navigation]);
  const leave = useCallback(() => navigation.goBack(), [navigation]);
  // What is finished is also offered on the Sessions screen.
  const back = navigation.getState().routes.some(({ name }) => name === 'Inbox') ? InboxCopy.backToInbox : InboxCopy.done;
  return (
    <View style={[styles.fill, { backgroundColor: appearance.background }]}>
      <CatchUpBackdrop open onSize={setSize} />
      <LastingSheets>
        {run !== null ? <Run run={run} size={size} back={back} mask={masked} onLeave={leave} /> : null}
      </LastingSheets>
    </View>
  );
}

const noop = () => undefined;
const NO_BAR_ROWS: PageBar['rows'] = [];
/** Of a page that is not on screen. */
const NO_BAR: PageBarHost = { onBar: noop, press: { current: null } };
const PAGE_ICONS: Record<PageBarRow, string> = {
  count: 'titlebar/list-check.svg',
  ask: 'titlebar/edit.svg',
  notes: 'titlebar/note.svg',
};
const NO_LEAVING: RefObject<(() => Promise<void>) | null> = { current: null };

function Run({
  run,
  size,
  back,
  mask,
  onLeave,
}: {
  run: InboxRun;
  size: SheetSize | null;
  /** What the way out is called at the end. */
  back: string;
  mask: RefObject<(text: string) => string>;
  onLeave: () => void;
}) {
  const appearance = useAppearance();
  const safe = useModalSafeArea();
  const masked = useRunMask(run);
  useEffect(() => {
    mask.current = masked;
  }, [mask, masked]);
  const keyboardUp = useKeyboardTop() !== null;
  const [listOpen, setListOpen] = useState(false);
  const [changeBox, setChangeBox] = useState(false);
  const [box, setBox] = useState<{ on: string; words: string | null; comments: boolean } | null>(null);
  const [asks, setAsks] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  /** Item key picked directly from `RunListSheet`, so its Live page stands at full size at once. */
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  /** Where the cards stand on the screen and their measured room. */
  const [deck, setDeck] = useState({ x: 0, y: 0, width: 0, height: 0 });
  /** Normal deck size (without keyboard, Reply box, or Ask for changes box), used for preloaded pages. */
  const [normalDeckSize, setNormalDeckSize] = useState<SheetSize | null>(null);
  /** What a page keeps before it goes (`PagePlace.leaving`). */
  const leaving = useRef<(() => Promise<void>) | null>(null);
  /** The ⋯ of the item on screen, for the line; its answers, for its card. */
  const [tools] = useState(toolsSlot);
  const [answers] = useState(toolsSlot);
  /** The item whose details are open behind the line. */
  const [detailsOn, setDetailsOn] = useState<string | null>(null);
  const [pageBar, setPageBar] = useState<{ of: string; bar: PageBar } | null>(null);
  /** The item whose page sent something. */
  const [sentOn, setSentOn] = useState<string | null>(null);
  const isFocused = useIsFocused();
  const pressPage = useRef<((id: PageBarRow | 'send') => void) | null>(null);
  useEffect(() => {
    if (!isFocused) return undefined;
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, [isFocused]);

  const step = run.step();
  const on = JSON.stringify(run.current);
  // Only of the item it was opened on: drawn once under the next one, it calls the keyboard back up over the Undo.
  const opened = box?.on === on ? box : null;
  const comments = opened?.comments === true;
  const commentDraft = commentDraftOf(run, step?.entries[0]);
  // The computer's copy may come while the box is open: it is shown until something is typed.
  useReplyDraft(commentDraft?.scope ?? null, commentDraft?.row ?? null);
  const reply = opened === null ? null : (opened.words ?? commentDraft?.words() ?? '');
  const setReply = (words: string | null): void => {
    setBox(words === null ? null : { on, words, comments });
    if (comments && words !== null) commentDraft?.keep(words);
  };
  const openComment = (): void => setBox({ on, words: null, comments: true });
  const backToList = run.fromList && run.phase === 'end';
  useEffect(() => {
    if (!backToList) return;
    endInboxRunAtList(masked);
    // The Snooze sheet that answered the last item is still closing, and would go with the page.
    closeSheetPage(onLeave);
    // Once, as it ends.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backToList]);
  /** When this item came up: a tap meant for the one before it does nothing. */
  const since = useRef({ on: '', at: 0 });
  if (since.current.on !== on) since.current = { on, at: Date.now() };
  useEffect(() => {
    const now = inboxRun();
    const write = takeInboxWrite(now?.current ?? null);
    const entry = now?.step()?.entries[0];
    const draft = now === null || now === undefined ? null : commentDraftOf(now, entry);
    // What was typed on it and not sent, also in its chat or on the computer.
    draft?.load();
    if (write?.with === 'comment') {
      // Taken back: a draft again.
      if (write.words !== undefined) draft?.keep(write.words);
      setBox({ on, words: write.words ?? null, comments: true });
    } else if (write?.with === 'reply') {
      const unsent = entry?.item.unsentComment === true ? '' : (entry?.item.unsent ?? '');
      setBox({ on, words: write.words ?? unsent, comments: false });
    } else setBox(null);
    setAsks(write?.with === 'askForChanges');
    setChangeBox(false);
    // Undo brings the same item back, with its Merge.
    setSentOn(null);
  }, [on]);
  // Clear `pickedKey` once the run moves on from that item.
  useEffect(() => {
    if (pickedKey !== null && run.current?.item !== pickedKey) setPickedKey(null);
  }, [pickedKey, run.current?.item]);

  const currentDeckSize = useMemo<SheetSize | null>(
    () => (deck.width > 0 && deck.height > 0 ? { width: deck.width, height: deck.height } : null),
    [deck.width, deck.height],
  );
  // Capture the normal full deck height whenever no temporary input/box shrinks the room.
  useEffect(() => {
    if (keyboardUp || changeBox || reply !== null || currentDeckSize === null) return;
    setNormalDeckSize((was) =>
      was !== null && was.width === currentDeckSize.width && was.height === currentDeckSize.height
        ? was
        : currentDeckSize,
    );
  }, [keyboardUp, changeBox, reply, currentDeckSize]);

  const { slots, onSlotReady, onSlotFailed } = useInboxPagesAhead({
    run,
    light: appearance.light,
    normalDeckSize,
    currentDeckSize,
    pickedKey,
  });

  /** Goes on once the page on screen kept what was typed on it. */
  const move = useCallback((go: () => void, always = false) => {
    if (!always && Date.now() - since.current.at < ANSWER_ARM_MS) return;
    const keep = leaving.current;
    if (keep === null) go();
    else void keep().then(go);
  }, []);
  const id = step?.id;
  const answer = ({ mark, label, command, opensChat, waits }: RunAnswer): void => {
    if (id === undefined) return;
    const entry = step?.entries[0];
    // Seen, like Next, tells nobody anything: it takes every tap, however fast they come.
    move(() => {
      const project = entry === undefined ? undefined : run?.project(entry.project);
      if (step?.entries.length === 1 && entry !== undefined && project !== undefined)
        if (inboxAnswerSignsIn(project, entry.item, command(entry.item))) return;
      const taken = answerInInboxRun(id, mark, label, command, opensChat);
      if (taken && comments) commentDraft?.drop();
      if (opensChat === true && entry !== undefined) openChat(run, entry, false);
    }, mark === 'read' && waits !== true);
  };
  const open = (next: InboxStepId): void => {
    setListOpen(false);
    move(() => {
      setPickedKey(next.item);
      changeInboxRun((one) => (one.isDone(next) ? one.look(next) : one.open(next)));
    }, true);
  };
  const skip = (project: string): void => move(() => skipInboxProject(project), true);

  const entry = step?.entries[0];
  const secret = entry !== undefined && !entry.gone && entry.item.secret !== null;
  const showFoot = !changeBox && (!keyboardUp || reply !== null || secret);
  const machines = useMachinesStore((state) => state.machines);
  const cloudBoxes = useCloudBoxesStore((state) => state.entries);
  const activePageSlot = useMemo(
    () => slots.find((slot) => slot.role === 'active' && findMachineRecord(slot.page.machineId) !== null) ?? null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [slots, machines, cloudBoxes],
  );
  const detailsOpen = detailsOn === on && entry !== undefined;
  const barOf = activePageSlot?.slotKey ?? '';
  const barHost = useMemo<PageBarHost>(
    () => ({ onBar: (bar) => setPageBar(bar === null ? null : { of: barOf, bar }), press: pressPage }),
    [barOf],
  );
  const pageOn = activePageSlot !== null && pageBar?.of === barOf ? pageBar.bar : null;
  const waitingRoom = normalDeckSize ?? currentDeckSize;
  const hiddenWidth = waitingRoom?.width ?? 0;
  const hiddenHeight = waitingRoom?.height ?? 0;
  const hasHiddenSlots = slots.some((slot) => slot.role !== 'active');
  return (
    <KeyboardAvoidingContainer
      enabled={reply !== null || secret}
      style={[styles.fill, safe.page, changeBox && { paddingBottom: 0 }]}
    >
      <Top
        run={run}
        step={step}
        nowMs={nowMs}
        masked={masked}
        tools={tools}
        open={detailsOpen}
        onOpen={() => setDetailsOn(detailsOpen ? null : on)}
        onLeave={() => move(onLeave, true)}
        onList={() => setListOpen(true)}
        onClear={() => move(clearInboxRun, true)}
      />
      {backToList ? null : step === null || entry === undefined ? (
        <>
          <End run={run} />
          <EndFoot run={run} masked={masked} back={back} onLeave={onLeave} />
        </>
      ) : (
        <>
          <View
            style={styles.deck}
            onLayout={({ nativeEvent: { layout } }) =>
              setDeck((was) =>
                was.x === layout.x &&
                was.y === layout.y &&
                was.width === layout.width &&
                was.height === layout.height
                  ? was
                  : { x: layout.x, y: layout.y, width: layout.width, height: layout.height },
              )
            }
          >
            {hasHiddenSlots ? <CatchUpDeckCover sheetSize={size} origin={deck} /> : null}
            {activePageSlot === null ? (
              <View style={styles.activeLayer}>
                <NonPageItem
                  key={entry.key}
                  run={run}
                  step={step}
                  entry={entry}
                  tools={tools}
                  answers={answers}
                  masked={masked}
                  onAnswer={answer}
                  onSkip={skip}
                />
              </View>
            ) : null}
            {slots.map((slot) => {
              const isActive = slot.role === 'active';
              return (
                <View
                  key={slot.slotKey}
                  style={
                    isActive
                      ? styles.activeLayer
                      : [
                          styles.waitingLayer,
                          hiddenWidth > 0 && hiddenHeight > 0
                            ? { width: hiddenWidth, height: hiddenHeight }
                            : styles.waitingUnmeasured,
                        ]
                  }
                  pointerEvents={isActive ? 'auto' : 'none'}
                  importantForAccessibility={isActive ? 'auto' : 'no-hide-descendants'}
                  accessibilityElementsHidden={!isActive}
                >
                  <PoolPageSlot
                    slot={slot}
                    run={run}
                    step={isActive ? step : null}
                    tools={tools}
                    bar={isActive ? barHost : NO_BAR}
                    barRows={isActive ? (pageOn?.rows ?? NO_BAR_ROWS) : NO_BAR_ROWS}
                    masked={masked}
                    size={size}
                    roomSize={isActive ? currentDeckSize : waitingRoom}
                    deck={deck}
                    leaving={isActive ? leaving : NO_LEAVING}
                    asks={isActive ? asks : false}
                    onAnswer={answer}
                    onSkip={skip}
                    onChangeBox={isActive ? setChangeBox : noop}
                    onSlotReady={onSlotReady}
                    onSlotFailed={onSlotFailed}
                  />
                </View>
              );
            })}
            {detailsOpen ? (
              <LineDetails onClose={() => setDetailsOn(null)}>
                <ItemDetails item={entry.item} project={run.project(entry.project)} masked={masked} />
              </LineDetails>
            ) : null}
          </View>
          {showFoot && secret ? (
            <SecretFoot
              key={`foot:${on}`}
              run={run}
              entry={entry}
              masked={masked}
              reply={reply}
              onReply={setReply}
              onAnswer={answer}
              onLater={() => move(() => putOffInboxItem(step.id), true)}
            />
          ) : showFoot ? (
            <RunFoot
              key={`foot:${on}`}
              run={run}
              step={step}
              masked={masked}
              reply={reply}
              comments={comments}
              onReply={setReply}
              onComment={openComment}
              onAnswer={answer}
              onLater={() => move(() => putOffInboxItem(step.id), true)}
              onNext={() => move(() => changeInboxRun((one) => one.advance()), true)}
              onOpenChat={() => openChat(run, entry, true)}
              onAddToChat={(item, pill) => addToChat(run, entry, item, pill)}
              inCard={activePageSlot === null ? answers : null}
              page={pageOn}
              onPage={() => {
                if (Date.now() - since.current.at < ANSWER_ARM_MS) return;
                setSentOn(on);
                pressPage.current?.('send');
              }}
              pageSent={sentOn !== null && sentOn === on}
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

/**
 * The comment typed for a suggestion and not queued: one draft with the box in its chat, on the phone and its computer
 * (`replyDrafts.ts`). Null where none is taken.
 */
function commentDraftOf(run: InboxRun, entry: InboxRunEntry | undefined) {
  const project = entry === undefined ? undefined : run.project(entry.project);
  const machine = project === undefined ? null : findMachineRecord(project.machineId);
  if (entry === undefined || project === undefined || machine === null || entry.item.comment === null) return null;
  const { id, sessionId, comment, unsent, unsentComment } = entry.item;
  const scope: ReplyDraftScope = { machine, projectId: project.projectId, sessionId };
  const row = commentDraftRow(id);
  return {
    scope,
    row,
    load: () => loadReplyDrafts(scope),
    words: () => replyDraft(scope, row) || (unsentComment === true ? unsent : '') || comment.words,
    keep: (words: string) => keepReplyDraft(scope, row, words),
    drop: () => dropReplyDrafts(scope, [row]),
  };
}

/** The item's chat, at what it asks or on its own. Catch up is still there on the way back. */
function openChat(run: InboxRun, { project: key, item }: InboxRunEntry, atItem: boolean): void {
  const project = run.project(key);
  if (project === undefined) return;
  if (atItem) openInboxItem(project, item);
  else openInboxChat(project, item);
}

/** The pill waits for the chat's box, which opens on its own: not at the suggestion, whose card would lie over it. */
function addToChat(run: InboxRun, { project: key }: InboxRunEntry, item: InboxRunEntry['item'], pill: string): void {
  const project = run.project(key);
  if (project === undefined) return;
  openInboxChat(project, item);
  addToChatDraftWhenReady(project.machineId, project.projectId, item.sessionId, pill, () =>
    showToast(InboxCopy.notInChat, { error: true }),
  );
}

/** Builds the ⋯ menu rows and handler shared by non-page cards and Live pages. */
function useItemMenu({
  run,
  step,
  entry,
  masked,
  onAnswer,
  onSkip,
}: {
  run: InboxRun;
  step: InboxRunStep | null;
  entry: InboxRunEntry | undefined;
  masked: (text: string) => string;
  onAnswer: (answer: RunAnswer) => void;
  onSkip: (project: string) => void;
}) {
  const [agentsOf, setAgentsOf] = useState<string | null>(null);
  const single = step !== null && step.entries.length === 1 && entry !== undefined;
  const item = entry?.item;
  const skippable = step !== null ? run.canSkip() : null;
  const own = single && item !== undefined ? inboxMenu(item, { onScreen: true, gone: entry.gone || run.looking() }) : [];
  const agentsShown = entry !== undefined && agentsOf === entry.key;
  const rows: MenuRow[] = [
    ...own.map(({ action, label }) =>
      action === null
        ? { heading: true, label }
        : { label, iconPath: ICONS[action] ?? 'titlebar/check.svg', command: commandOf(action) },
    ),
    // Neither is in the item's own `menu`, where a phone from before them would draw a row that does nothing.
    ...(single && item !== undefined && item.ratings.length > 0 && !entry.gone && !run.looking()
      ? [
          {
            label: InboxCopy.rating,
            iconPath: 'titlebar/arrows-sort.svg',
            description: ratingWords(item.rating),
            children: item.ratings.map(({ id, label, checked }) => ({
              label,
              checked,
              command: { ...commandOf('rate'), priority: id },
            })),
          },
        ]
      : []),
    ...(single && item !== undefined && item.forAgents.length > 0
      ? [{ ...forAgentsRow(agentsShown), command: commandOf('forAgents') }]
      : []),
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
    if (entry === undefined || item === undefined) return;
    const op = String(command.op);
    const answer = menuAnswer(op, item);
    if (answer !== null) onAnswer(answer);
    else if (op === 'openChat' || op === 'showInChat') openChat(run, entry, !item.finished);
    else if (op === 'copyReference') void Clipboard.setStringAsync(item.reference);
    else if (op === 'copyCommand') void Clipboard.setStringAsync(item.copies);
    else if (op === 'rate') {
      const project = run.project(entry.project);
      if (project !== undefined) void rateSuggestion(project, item, String(command.priority));
    } else if (op === 'forAgents') setAgentsOf(agentsShown ? null : entry.key);
    else if (op === 'skip' && skippable !== null) onSkip(skippable.key);
  };
  return { rows, runRow, agentsShown: single && agentsShown };
}

/** One item that is not a Live page: its words card. */
function NonPageItem({
  run,
  step,
  entry,
  tools,
  answers,
  masked,
  onAnswer,
  onSkip,
}: {
  run: InboxRun;
  step: InboxRunStep;
  entry: InboxRunEntry;
  tools: ToolsSlot;
  answers: ToolsSlot;
  masked: (text: string) => string;
  onAnswer: (answer: RunAnswer) => void;
  onSkip: (project: string) => void;
}) {
  const appearance = useAppearance();
  const { rows, runRow, agentsShown } = useItemMenu({ run, step, entry, masked, onAnswer, onSkip });
  return (
    <RunItem
      step={step}
      project={run.project(step.entries[0]?.project ?? '')}
      left={run.toCome()}
      tools={<CardMoreMenu rows={rows} dispatch={(command) => runRow(command)} color={appearance.foreground} />}
      slot={tools}
      answers={answers}
      masked={masked}
      forAgents={agentsShown}
    />
  );
}

/**
 * One Live page slot in the bounded Catch-up pool (`next` / `active` / `last`). Mounted with a
 * stable `slot.slotKey`, so promoting a preloaded page to `active` or undoing back to `last` flips
 * props in place without ever unmounting its WebView.
 */
function PoolPageSlot({
  slot,
  run,
  step,
  tools,
  bar,
  barRows,
  masked,
  size,
  roomSize,
  deck,
  leaving,
  asks,
  onAnswer,
  onSkip,
  onChangeBox,
  onSlotReady,
  onSlotFailed,
}: {
  slot: PoolSlot;
  run: InboxRun;
  step: InboxRunStep | null;
  tools: ToolsSlot;
  /** Has the page's Send in the bar under it; its other buttons are rows of its ⋯. */
  bar: PageBarHost;
  barRows: PageBar['rows'];
  masked: (text: string) => string;
  size: SheetSize | null;
  roomSize: SheetSize | null;
  deck: { x: number; y: number };
  leaving: RefObject<(() => Promise<void>) | null>;
  asks: boolean;
  onAnswer: (answer: RunAnswer) => void;
  onSkip: (project: string) => void;
  onChangeBox: (open: boolean) => void;
  onSlotReady: (slotKey: string) => void;
  onSlotFailed: (slotKey: string) => void;
}) {
  const onReady = useCallback(() => onSlotReady(slot.slotKey), [onSlotReady, slot.slotKey]);
  const onFailed = useCallback(() => onSlotFailed(slot.slotKey), [onSlotFailed, slot.slotKey]);
  const isActive = slot.role === 'active';
  const entry = run.entry(slot.page.itemKey);
  const machines = useMachinesStore((state) => state.machines);
  const cloudBoxes = useCloudBoxesStore((state) => state.entries);
  const machine = useMemo(
    () => findMachineRecord(slot.page.machineId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [slot.page.machineId, machines, cloudBoxes],
  );
  const { rows, runRow } = useItemMenu({
    run,
    step: isActive ? step : null,
    entry: isActive ? entry : undefined,
    masked,
    onAnswer,
    onSkip,
  });
  const target = useMemo(
    () =>
      machine === null
        ? null
        : {
            key: attachSessionKey(machine.id, slot.page.sessionId),
            machine,
            projectId: slot.page.projectId,
            sessionId: slot.page.sessionId,
          },
    // The machine's record is rebuilt on every connection; the page only needs which one it is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [machine?.id, slot.page.projectId, slot.page.sessionId],
  );
  const page = useMemo(() => ({ id: slot.page.pageId, url: slot.page.url }), [slot.page.pageId, slot.page.url]);
  const handleWaitingState = useCallback(
    (state: 'ready' | 'failed') => {
      if (state === 'ready') onReady();
      else onFailed();
    },
    [onReady, onFailed],
  );
  const handleClose = useCallback(() => {
    if (isActive) changeInboxRun((one) => one.pageSent(slot.page.pageId));
  }, [isActive, slot.page.pageId]);

  if (target === null) return null;
  const item = entry?.item;
  const title = item !== undefined ? masked(item.title) : '';
  const pageRows: MenuRow[] = [
    ...barRows.map(({ id, label }) => ({ label: coreText(label), iconPath: PAGE_ICONS[id], command: commandOf(`page:${id}`) })),
    ...rows,
  ];
  const onPageRow = (command: MenuRow): void => {
    const row = barRows.find(({ id }) => command.op === `page:${id}`);
    if (row !== undefined) bar.press.current?.(row.id);
    else runRow(command);
  };
  return (
    <DeckPageCard
      url={page.url}
      title={title}
      above={
        isActive && step?.urgent === true ? (
          <View style={styles.waits}>
            <AgentWaits />
          </View>
        ) : null
      }
      sheetSize={size}
      roomSize={roomSize}
      origin={deck}
      leaving={leaving}
      atOnce={slot.atOnce}
      preloaded={slot.preloaded}
      waiting={!isActive}
      onReady={onReady}
      tools={tools}
      bar={bar}
      draw={({ inside, shown, head }) => (
        <WaitingPage
          target={target}
          page={page}
          waiting={!isActive}
          onWaitingState={handleWaitingState}
          // Sent, withdrawn or closed by the page itself: it goes like one that was answered.
          onClose={handleClose}
          inside={inside}
          inline={{ head, shown, rows: pageRows, onRow: onPageRow, onChangeBox, asks }}
        />
      )}
    />
  );
}

/** The line over the card: the way out, what the item is, how far the run is, which opens the list, and the item's ⋯. */
function Top({
  run,
  step,
  nowMs,
  masked,
  tools,
  open,
  onOpen,
  onLeave,
  onList,
  onClear,
}: {
  run: InboxRun;
  step: InboxRunStep | null;
  nowMs: number;
  masked: (text: string) => string;
  tools: ToolsSlot;
  open: boolean;
  onOpen: () => void;
  onLeave: () => void;
  onList: () => void;
  onClear: () => void;
}) {
  const entry = step?.entries[0];
  const project = entry === undefined ? undefined : run.project(entry.project);
  const place = run.place();
  return (
    <CatchUpLine
      onClose={onLeave}
      mark={project === undefined ? undefined : <InboxProjectIcon project={project} title={masked(project.name)} />}
      words={entry === undefined ? '' : runItemKind(entry.item, nowMs)}
      after={project === undefined ? '' : masked(project.name)}
      open={open}
      onOpen={entry === undefined ? undefined : onOpen}
      place={place !== null && place.of > 1 ? InboxCopy.place(place.at, place.of) : ''}
      onPlace={step === null ? undefined : onList}
      placeLabel={InboxCopy.showList}
      undo={runUndo(run, masked)}
      tools={
        <>
          {run.clearable().length > 1 ? (
            <LineButton name="checks" label={InboxCopy.clearAll} onPress={onClear} testID="inbox-run-clear" />
          ) : null}
          <ToolsOf slot={tools} />
        </>
      }
    />
  );
}

/** What is finished and waits for a Catch up of its own, offered once nothing else is left. */
function useFinishedAfter(run: InboxRun): number {
  const inbox = useInbox();
  const finished = inbox.shown
    .flatMap(({ machineId, finished }) => finished.map((item) => inboxItemKey(machineId, item)))
    .filter((key) => run.entry(key) === undefined).length;
  return run.rest() === 0 && run.kind === 'main' ? finished : 0;
}

/** Under the last card: what is left to go on to, and Done in the seat that went on. */
function EndFoot({
  run,
  masked,
  back,
  onLeave,
}: {
  run: InboxRun;
  masked: (text: string) => string;
  back: string;
  onLeave: () => void;
}) {
  const appearance = useAppearance();
  const more = run.rest() > 0;
  const offers = useFinishedAfter(run) > 0;
  const [since] = useState(() => Date.now());
  // It comes up under a tap meant for the item before it.
  const settled = (go: () => void) => () => {
    if (Date.now() - since >= ANSWER_ARM_MS) go();
  };
  return (
    <>
      {more || offers ? (
        <View style={styles.goesOn}>
          <RunButton
            label={more ? InboxCopy.goOn : InboxCopy.lookAtFinished}
            appearance={appearance}
            testID="inbox-run-go-on"
            onPress={settled(more ? () => changeInboxRun((one) => one.goOn()) : () => void startInboxRun('finished'))}
          />
        </View>
      ) : null}
      <CatchUpSeats
        maxWidth={RUN_COLUMN}
        main={null}
        seats={[
          null,
          null,
          null,
          { label: InboxCopy.done, says: back, main: true, testID: 'inbox-run-end', onPress: settled(onLeave) },
        ]}
        colors={seatColors(appearance)}
      />
    </>
  );
}

function End({ run }: { run: InboxRun }) {
  const appearance = useAppearance();
  const { title, done, kept } = run.endWords();
  const finished = useFinishedAfter(run);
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
      {finished > 0 ? (
        <Text style={[styles.endWords, { color: appearance.foreground }]}>{InboxCopy.finishedToSee(finished)}</Text>
      ) : null}
    </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  deck: { flex: 1, overflow: 'hidden' },
  activeLayer: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 2 },
  waitingLayer: { position: 'absolute', top: 0, left: 0, zIndex: 0 },
  waitingUnmeasured: { width: 1, height: 1, opacity: 0 },
  waits: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 4 },
  end: { alignItems: 'center', gap: 8, paddingVertical: 18 },
  endMark: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  endTitle: { fontSize: 20, lineHeight: 27, fontWeight: '600', textAlign: 'center', paddingTop: 6 },
  endWords: { fontSize: 14, lineHeight: 20, textAlign: 'center' },
  goesOn: {
    width: '100%',
    maxWidth: RUN_COLUMN,
    alignSelf: 'center',
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
});
