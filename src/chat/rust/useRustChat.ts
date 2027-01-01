/**
 * `useRustChat(target)`: the Rust chat core for one open chat, as React state.
 *
 * Returns the latest {@link RustChatState} (document, transcript items with splices applied,
 * composer model, images) plus the host's inputs. The host is shared per chat, so two components
 * that open the same chat (the dev shadow and a native screen) drive one core.
 *
 * ```tsx
 * const chat = useRustChat({ machine, projectId, sessionId });
 * chat.state?.items.map(...)                       // draw the transcript
 * chat.dispatch({ type: 'toggleSummary' })         // any UserAction
 * chat.composer.edited(text, selection)            // bind the TextInput
 * chat.composer.submit('send')
 * useEffect(() => chat.onViewRequest(perform), [chat.onViewRequest])  // copy, toast, open, ...
 * ```
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { useBroadcastMode } from '../../settingsSync/broadcastMode';
import type { UserAction } from './actions';
import type { ChatViewRequest } from './effects';
import type { ChatMeasurement } from './events';
import type { ChatCoreQuery } from './core-types';
import {
  acquireRustChatHost,
  runningRustChatHost,
  rustChatKey,
  startRustChatHost,
  type RustChatHost,
  type RustChatState,
  type RustChatTarget,
} from './host';
import { chatMachineLink } from './machine-link';
import { onPaintedVersion, paintedVersion, readPaintedChat, type PaintedChat } from './paintedChat';
import { markSessionOpen } from '../../terminal/openTiming';

export type RustChat = {
  /** Null while no target is set. */
  state: RustChatState | null;
  /** `state` as it is now, for a tap in a part that isn't drawn with every change. Stable per chat. */
  latest(): RustChatState | null;
  /** The rows this chat last showed, until the core has its own (`paintedChat.ts`); null from then on. */
  painted: PaintedChat | null;
  dispatch(action: UserAction): void;
  /** Reloads the chat engine and reopens this chat after a host-level failure (`RustChatHost.retryCore`). */
  retryCore(): void;
  measure(measurement: ChatMeasurement): void;
  /** Pushes the session's display title into the core (see `RustChatHost.setTitle`). */
  setTitle(title: string | null): void;
  /** Whether a screen shows this chat; a parked one tells the core it is hidden (`RustChatHost.setShown`). */
  setShown(shown: boolean): void;
  composer: RustChatHost['composerInput'] | null;
  attachFiles(files: readonly { uri: string; name?: string }[]): Promise<void>;
  /** Puts a marked-up picture in the place of the chat box's own (see `RustChatHost.replacePicture`). */
  replacePicture(reference: string, file: { uri: string; name: string }): Promise<void>;
  /** A paste past the long-paste limit goes in as a file (see `RustChatHost.attachLongPaste`). */
  attachLongPaste(text: string, before: string, start: number, end: number): void;
  /** Removes a picture whose upload failed from the chat box (see `RustChatHost.dropFailedPicture`). */
  dropFailedPicture(key: number): void;
  /** Uploads files to the machine and answers their paths (see `RustChatHost.uploadFiles`). */
  uploadFiles(files: readonly { uri: string; name?: string }[]): Promise<string[]>;
  /**
   * One of the core's pure helpers (see `RustChatHost.query`); null while no core runs. The answer
   * can arrive a moment later: the function changes identity when it does, so a memo that depends
   * on it computes again.
   */
  query(name: ChatCoreQuery, args: readonly unknown[]): unknown;
  /** Whether `query` answers for good now (see `RustChatHost.queryAnswered`); true while no core runs. */
  queryAnswered(name: ChatCoreQuery, args: readonly unknown[]): boolean;
  /** The same helper, awaited (for an action that needs the answer to go on). */
  queryAsync(name: ChatCoreQuery, args: readonly unknown[]): Promise<unknown>;
  /** Subscribe to view requests; returns the unsubscribe. Stable per chat. */
  onViewRequest(listener: (request: ChatViewRequest) => void): () => void;
  /** The computer this chat lives on (stable per chat), or null while no target is set. */
  machine: RustChatTarget['machine'] | null;
};

const noop = (): void => undefined;
const noSubscription = (): (() => void) => noop;
const emptySnapshot = (): null => null;
/** What the core takes before it has read its store. */
const AT_ONCE: ReadonlySet<UserAction['type']> = new Set([
  'retry',
  'searchOpen',
  'searchQuery',
  'searchClose',
  'readerPlace',
]);

/** Whether the core has nothing to show yet: no rows, and it does not know that there are none. */
export function stillLoading(state: RustChatState | null): boolean {
  if (state === null) return true;
  if (state.status === 'failed' || state.items.length > 0) return false;
  const { document } = state;
  return document === null || (document.loadingStage ?? null) !== null || document.status == null;
}

/**
 * `seen`: whether anybody looks at the chat, or did since it is mounted. One mounted ahead for a swipe (`WarmChats.tsx`)
 * only runs on, as one that is read ahead does (`readAhead.ts`), and counts as opened once its tab is selected. Until
 * `starts` it doesn't even run: it shows its saved rows, and follows nothing but those.
 */
export function useRustChat(target: RustChatTarget | null, seen = true, starts = true): RustChat {
  const machineId = target?.machine.id ?? '';
  const projectId = target?.projectId ?? '';
  const sessionId = target?.sessionId ?? '';
  const pageBox = target?.pageBox;
  // The tap started it (`openRustChatAhead`): without it here, the whole chat would render twice.
  const [host, setHost] = useState<RustChatHost | null>(() =>
    target === null ? null : runningRustChatHost(target, true),
  );

  // The machine object changes identity on every store update; only the chat's identity matters.
  const latestTarget = useMemo(() => target, [machineId, projectId, sessionId, pageBox]); // eslint-disable-line react-hooks/exhaustive-deps

  /*
   * CDXC:SessionChat 2026-12-27 WHY: painted rows ask for their page previews and pictures as they appear, once each, but
   * the core drops every action but `AT_ONCE` until it has read its store (`dispatch/actions.rs`), so those stayed blank
   * until the app was started again. They wait here until the core has rows of its own.
   */
  const early = useRef<UserAction[]>([]);

  // Before the other one, so that a chat somebody opens starts as one that is looked at.
  useEffect(() => {
    if (latestTarget === null || !seen) return undefined;
    const held = acquireRustChatHost(latestTarget);
    const opened = `${latestTarget.machine.id}:${latestTarget.sessionId}`;
    markSessionOpen(opened, 'mounted');
    // It ran already (`readAhead.ts`): its newest rows are in this first drawing.
    if (held.host.live() && chatMachineLink(latestTarget.machine).socketUp()) {
      markSessionOpen(opened, 'coreAnswer');
      markSessionOpen(opened, 'livePaint');
    }
    return held.release;
  }, [latestTarget, seen]);
  useEffect(() => {
    if (latestTarget === null) {
      setHost(null);
      return undefined;
    }
    const held = acquireRustChatHost(latestTarget, true, !starts);
    setHost(held.host);
    return () => {
      setHost(null);
      early.current = [];
      held.release();
    };
    // `starts` only counts for a chat that is new here; the next effect starts one that is there.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latestTarget]);
  useEffect(() => {
    if (starts && latestTarget !== null) startRustChatHost(latestTarget);
  }, [starts, latestTarget]);

  // CDXC:SessionChat 2027-01-01 WHY: a chat drawn ahead stands still until it starts, also when it runs already. Nobody
  // sees it, and one whose agent works would be drawn every second, in the time of the list that is scrolled over it.
  // Its first drawing in front has the newest of everything.
  const drawn = useMemo(() => host?.getState() ?? null, [host]);
  const subscribe = useCallback(
    (listener: () => void) => (host !== null && starts ? host.subscribe(listener) : noop),
    [host, starts],
  );
  const snapshot = useCallback(
    () => (host === null ? null : starts ? host.getState() : drawn),
    [host, starts, drawn],
  );
  const state = useSyncExternalStore(host ? subscribe : noSubscription, host ? snapshot : emptySnapshot);

  // Rows the phone kept meanwhile are drawn ahead too, or the tap would show old ones first. Not once it started: what
  // a core that starts again loads is its own to draw (`replaced`).
  const version = useSyncExternalStore(starts ? noSubscription : onPaintedVersion, () =>
    starts || latestTarget === null ? 0 : paintedVersion(rustChatKey(latestTarget)),
  );
  const ahead = useRef(version);
  if (!starts) ahead.current = version;
  const keptVersion = ahead.current;
  const kept = useMemo(
    () =>
      latestTarget === null ||
      latestTarget.pageBox !== undefined ||
      !stillLoading(runningRustChatHost(latestTarget)?.getState() ?? null)
        ? null
        : readPaintedChat(latestTarget.machine.id, rustChatKey(latestTarget)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [latestTarget, keptVersion],
  );
  useEffect(() => {
    if (kept !== null && seen) markSessionOpen(`${machineId}:${sessionId}`, 'cachedPaint');
  }, [kept, seen, machineId, sessionId]);
  // Once the core had something to show, its later loading is its own to draw.
  const replaced = useRef<PaintedChat | null>(null);
  if (kept !== null && !stillLoading(state)) replaced.current = kept;
  const broadcast = useBroadcastMode();
  const painted = kept !== null && replaced.current !== kept && !broadcast ? kept : null;

  const waiting = painted !== null;
  const now = useRef({ host, waiting });
  now.current = { host, waiting };
  useEffect(() => {
    if (host !== null && !waiting) for (const action of early.current.splice(0)) host.dispatch(action);
  }, [host, waiting]);
  const dispatch = useCallback(
    (action: UserAction) => {
      if (now.current.waiting && !AT_ONCE.has(action.type)) early.current.push(action);
      else now.current.host?.dispatch(action);
    },
    [host], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const latest = useCallback(() => host?.getState() ?? null, [host]);
  const retryCore = useCallback(() => host?.retryCore(), [host]);
  const measure = useCallback((measurement: ChatMeasurement) => host?.measure(measurement), [host]);
  const setTitle = useCallback((title: string | null) => host?.setTitle(title), [host]);
  const setShown = useCallback((shown: boolean) => host?.setShown(shown), [host]);
  const attachFiles = useCallback(
    (files: readonly { uri: string; name?: string }[]) => host?.attachFiles(files) ?? Promise.resolve(),
    [host],
  );
  const replacePicture = useCallback(
    (reference: string, file: { uri: string; name: string }) =>
      host?.replacePicture(reference, file) ?? Promise.resolve(),
    [host],
  );
  const dropFailedPicture = useCallback((key: number) => host?.dropFailedPicture(key), [host]);
  const attachLongPaste = useCallback(
    (text: string, before: string, start: number, end: number) => host?.attachLongPaste(text, before, start, end),
    [host],
  );
  const uploadFiles = useCallback(
    (files: readonly { uri: string; name?: string }[]) => host?.uploadFiles(files) ?? Promise.resolve([]),
    [host],
  );
  const onViewRequest = useCallback(
    (listener: (request: ChatViewRequest) => void) => (host ? host.onViewRequest(listener) : noop),
    [host],
  );
  const queryRevision = state?.queryRevision ?? 0;
  const query = useCallback(
    (name: ChatCoreQuery, args: readonly unknown[]) => (host ? host.query(name, args) : null),
    // `queryRevision` moves when a late answer arrives, so callers memoizing on `query` ask again.
    [host, queryRevision], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const queryAnswered = useCallback(
    (name: ChatCoreQuery, args: readonly unknown[]) => (host ? host.queryAnswered(name, args) : true),
    [host, queryRevision], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const queryAsync = useCallback(
    (name: ChatCoreQuery, args: readonly unknown[]) => (host ? host.queryAsync(name, args) : Promise.resolve(null)),
    [host],
  );
  const machine = latestTarget?.machine ?? null;
  return useMemo<RustChat>(
    () => ({
      state,
      latest,
      painted,
      dispatch,
      retryCore,
      measure,
      setTitle,
      setShown,
      composer: host?.composerInput ?? null,
      attachFiles,
      replacePicture,
      attachLongPaste,
      dropFailedPicture,
      uploadFiles,
      query,
      queryAnswered,
      queryAsync,
      onViewRequest,
      machine,
    }),
    [
      host,
      state,
      latest,
      painted,
      dispatch,
      retryCore,
      measure,
      setTitle,
      setShown,
      attachFiles,
      replacePicture,
      attachLongPaste,
      dropFailedPicture,
      uploadFiles,
      query,
      queryAnswered,
      queryAsync,
      onViewRequest,
      machine,
    ],
  );
}
