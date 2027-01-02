/**
 * The phone host for the Rust chat core: one {@link RustChatHost} per open chat.
 *
 * It does on the phone what `apps/desktop/src/app/gx_chat/` plus the view half of
 * `apps/desktop/src/app/native_chat/state.rs` do on desktop: it owns the core, feeds it events
 * (boot read, long-poll frames, RPC answers, storage answers, timers, the screen's actions),
 * performs every effect the core returns, and publishes each drained frame as one immutable
 * {@link RustChatState} with the transcript splices already applied, so a screen draws from plain
 * arrays.
 *
 * Event order follows the desktop worker (`gx_chat/worker.rs`, `drive`): a burst of events is
 * handled in rounds, the answers the host can give at once (storage, the boot read, the composer
 * read) join the next round, and one frame is drained and published after the last round. RPCs
 * and timers answer later, each as a burst of its own. While a chat opens, the next messages go to
 * the core behind the one whose answer is awaited (`sendAlong`), so an event can reach it between a
 * read and that read's answer.
 */

import { composerRowSettings } from '../composerRowSettings';
import { AppState, type AppStateStatus, type NativeEventSubscription } from 'react-native';

import {
  ChatCoreError,
  type ChatCoreContext,
  type ChatCoreEffect,
  type ChatCoreEvent,
  type ChatCoreQuery,
  type ChatMeasurement,
} from './core-types';

import type { MachineConnectionTarget } from '../../machines/credentials';
import { pairingEpoch, samePairing } from '../../machines/pairingEpoch';
import { uploadSessionChatLocalFile } from '../session-chat-helpers';
import type { UploadOrigin } from '../../components/terminal/uploads';
import type { UserAction } from './actions';
import { isBroadcastModeOn } from '../../settingsSync/broadcastMode';
import {
  currentMaskAck,
  isWasmScreenMaskUnsupported,
  subscribeKnownValuesApplied,
  subscribeMaskGeneration,
} from '../../broadcast/wasmMask';
import { newChatsView } from '../../settings/newChatsOpenIn';
import { useSettingsStore } from '../../settings/store';
import { queueWhileWorking, useSyncedEntriesStore } from '../../settingsSync/syncedEntries';
import { hour24 } from '../../time/clock';
import { answerUndoMs } from '../../settingsSync/unsend';
import { readComposerBoot, type ComposerBootRead } from './boot';
import { ComposerModel, type ComposerModelState, type LeftPicture, type SubmitMode, type SubmitOptions } from './composer';
import {
  createChatCoreBackend,
  recordName,
  retryChatCoreBackend,
  type ChatCoreBackend,
  type HandledEvent,
  type StoredAnswers,
} from './core-backend';
import { formatFrameEventJson } from './wasm-core/bridgeEncoding';
import {
  applyItemsSplice,
  type ChatDocument,
  type ChatFrame,
  type MinimapMarker,
  patchDocument,
  type RowDetails,
  type TranscriptItem,
} from './document';
import { keeping } from './documentChanges';
import { FirstFrame } from './firstFrame';
import type { ChatViewRequest, EffectType } from './effects';
import { chatClockFormat } from './clockFormat';
import type { ChatStorageKey } from './events';
import {
  acknowledgeDraftSaves,
  composerHistory,
  draftPark,
  draftRefusedForGood,
  draftRetryDelayMs,
  draftSubmitted,
  nextDraftVersion,
  pendingDraftSaves,
  queueDraftSave,
  recordDeliveries,
  type ParkResult,
} from './host-records';
import { giveUpSend } from './sendsOut';
import { subscribeSessionDirectory } from './sessionDirectory';
import { SHARED_DIRECTORY } from './wasm-core/bridgeEncoding';
import { projectOrigin, subscribeProjectOrigin } from './projectOrigin';
import { machineChatExtensions, subscribeChatExtensions } from './chatExtensions';
import { chatsForgotten } from './forgetChats';
import { paintedRoomUnwritten, writePaintedChat } from './paintedChat';
import {
  onStorageStoreWritten,
  readRecord,
  readRecords,
  readRetainedSnapshot,
  writeRecord,
  writeRetainedSnapshot,
} from './storage';
import { recordOnboardingStep } from '../../analytics/onboarding';
import { isDemoMachine } from '../../demo/identity';
import { chatMachineLink, chatWritesEnd, noteChatAttention, TOOL_OUTPUT_CUT_CAPABILITY } from './machine-link';
import { PictureQueue } from './pictureQueue';
import { findUploadTokens, uploadPath } from './uploadTokens';
import {
  KEEP_INLINE_LABEL,
  LONG_PASTE_TOAST_DESCRIPTION,
  LONG_PASTE_TOAST_MS,
  LONG_PASTE_TOAST_TITLE,
  PASTED_TEXT_FILE_NAME,
  keepInline,
  referenceSpacing,
} from './longPaste';
import { Directory, File, Paths } from 'expo-file-system';
import { looksLikeSecret } from './secretLike';
import { checkComputer, HELD_SEND_METHODS, heldSendRpc, sessionComputer, subscribeSessionComputer } from './computer';
import { coreUnavailableMessage, PAGE_COPY_FAILED_CODE } from './wasm-core/pageLoad';
import { answerOwnerAsk } from './ownerAsks';
import { asksToSkipEverywhere, skipPermissionsEverywhere } from '../../settings/skipEverywhere';
import { AttachmentCarrier } from './carryAttachments';
import { useInventoryStore } from '../../inventory/store';
import { jsonValuesEqual } from '../../inventory/keepUnchanged';
import { SessionChatStream, sessionChatRpc, type LongPollCallbacks, type RpcAnswer } from './transport';
import { netSpan } from '../../netlog/netlog';
import { markSessionAnswer, markSessionOpen } from '../../terminal/openTiming';
import { arr, asJson, obj, str } from '../native/cards/json';
import { dictationInserted } from '../native/composer/dictationTarget';
import {
  receivePageThumbnail,
  type PageThumbnailFormat,
  type PageThumbnailTheme,
} from '../native/transcript/pageThumbnails';
import { forgetRecording, requestEnded, wordsAsked, wordsAwaited } from '../../voice/dictation';
import { readAloudSetAuto, readAloudSpeak, readAloudStopSpeaking, registerReadAloudChat } from '../../voice/readAloud';
import { chatStatusLineOnFor, subscribeChatStatusLine } from '../statusLineSwitch';
import { subscribeToolCallLines, toolCallLinesOnFor } from '../toolLinesSwitch';
import { subscribeAgentsInTerminal } from '../../sessions/agentsInTerminalSwitch';
import { chatHostsBlockReason, flushAllStrictly, noteAutoReloadEdit } from '../../updates/autoApplyGuard';

/**
 * Which chat a host serves. `pageBox`: this is not the chat itself but the "Ask for changes" box of the
 * Live page with that id (`PageChangeBox.tsx`), which runs a core of its own beside the chat's, with a
 * draft of its own, and hands its text to the phone instead of the agent
 * (packages/gx-chat-core/src/composer/page_box.rs).
 */
export type RustChatTarget = {
  machine: MachineConnectionTarget;
  projectId: string;
  sessionId: string;
  pageBox?: string;
};

/** The chat's key among the hosts and the retained transcripts; a page box adds its page. */
export function rustChatKey({ machine, projectId, sessionId, pageBox }: RustChatTarget): string {
  return JSON.stringify([machine.id, projectId, sessionId, ...(pageBox === undefined ? [] : [pageBox])]);
}

/** The key of what the phone keeps for the chat: the desktop's `storage_session_key` (gx_chat/identity.rs). */
export function storageKeyOf({ machine, projectId, sessionId, pageBox }: RustChatTarget): string {
  return `remote-${machine.id}:${projectId}:${sessionId}${pageBox === undefined ? '' : `~${pageBox}`}`;
}

/** One image the transcript asked for (`loadImage`), as the viewer and thumbnails read it. */
export type ChatImageState =
  { status: 'loaded'; base64Data: string; mediaType: string } | { status: 'failed'; error: string; reason: string };

/** Counters for the dev log and the tester. Names only, never chat content. */
export type RustChatStats = {
  eventsHandled: number;
  framesPublished: number;
  rpcsSent: number;
  rpcsRefused: number;
  effects: Partial<Record<EffectType | string, number>>;
  /** Effects this host has no arm for; logged once each. */
  unknownEffects: number;
  /** A chain of immediate answers deeper than the cap: a core rule this host did not expect. */
  settleRoundsExhausted: number;
  storageRefused: number;
};

/** Everything a chat screen draws, republished as a new object on every change. */
export type RustChatState = {
  /** `starting` until the first document arrives, `failed` when the core cannot run. */
  status: 'starting' | 'running' | 'failed';
  revision: number;
  /** The view document, or null before the first publish. */
  document: ChatDocument | null;
  /** The main transcript, with every splice applied. */
  items: TranscriptItem[];
  /** The open subagent viewer's transcript. */
  subagentItems: TranscriptItem[];
  minimap: MinimapMarker[];
  rowDetails: RowDetails;
  /** The composer model the screen's text field binds to. */
  composer: ComposerModelState;
  /** Image bytes by machine path, filled by `loadImage`. */
  images: { [path: string]: ChatImageState };
  /** A host-level failure drawn instead of the chat (the core is missing or disabled). */
  error: string | null;
  /** Technical failure detail kept behind Details when the core page could not start (never panic payloads). */
  errorDetail?: string | null;
  /** Whether the failure came from copying the page file (hints restarting the app if Reload fails). */
  errorRestartApp?: boolean;
  stats: RustChatStats;
  /**
   * Moves when an answer the core computes after the call (a `query`) arrives, so a paint that
   * asked for it draws again.
   */
  queryRevision: number;
  /**
   * Broadcast mode's private values changed and the transcript was masked with the old ones: it draws nothing until a
   * frame masked with the new ones is in (`masksStale` in host.ts).
   */
  masksStale?: boolean;
};

/** What a chat whose core failed draws. A constant sentence: a panic payload can hold chat text. */
const CORE_FAILURE_MESSAGE = 'Chat could not be shown. Close it and open it again.';
/** Helpers whose answer depends only on their arguments; the host keeps those. */
const PURE_QUERIES: ReadonlySet<ChatCoreQuery> = new Set(['composerReferences', 'renderVisual', 'speakableMarkdown']);
/** Answers the host keeps for paint-time callers (drafts, chart layouts). */
const MAX_CACHED_QUERIES = 64;
/** The cache folder long pastes are written to before they go up (`attachLongPaste`), one folder per paste. */
const LONG_PASTE_FOLDER = 'long-paste';
let longPasteCount = 0;
/** What a chat whose storage answered none of its boot read draws (desktop's sentence). */
const BOOT_READ_FAILURE = 'Chat could not read its saved drafts and settings on this phone.';
/** How deep an immediate answer may feed back into the core in one burst (desktop's cap). */
const MAX_SETTLE_ROUNDS = 12;
/** Up to this round an opening takes along what came meanwhile, so that this still has rounds of its own to settle in. */
const TAKE_ALONG_ROUNDS = 3;
/** How many messages may be on their way to the page behind the one whose answer is awaited (`sendAlong`). */
const MAX_TRIPS_ALONG = 2;
/**
 * What the core waits for, which the page answers itself where it has it. The page goes by the same rule (`settle` in
 * chat-core.html): both have to name the same open reads.
 */
const isRead = ({ type }: ChatCoreEffect): boolean => type.startsWith('read');
/** What the computer writes in a chat nobody has open goes to the core together, this often (`setAttended`). */
const UNATTENDED_FRAMES_MS = 1_000;
/** Stored records that belong to every chat, which one that runs on reads again once a chat wrote any. */
const SHARED_RECORDS: readonly ChatStorageKey[] = [
  'tasksCollapsed',
  'claudeContext',
  'codexContext',
  'cursorContext',
  'hermesContext',
  'piContext',
  'basicContext',
].map((store) => ({ store, suffix: '' }));
let sharedWrites = 0;
onStorageStoreWritten((storeId) => {
  if (SHARED_RECORDS.some(({ store }) => store === storeId)) sharedWrites += 1;
});
type QueuedEvent = { event: ChatCoreEvent; rawEventJson?: string };
type Settled = { handled: ChatCoreEffect[][]; frame: ChatFrame | null; lead: number; left: number };
/** One message to the page and its answer, null when the chat stopped. */
type Trip = { events: readonly QueuedEvent[]; settled: Promise<Settled | null> };
/**
 * The first effect of a round that takes the phone's storage its time while nothing after it changes the screen, sends
 * the user's words or must outlast the app (`durable`: a message in its undo time, say): the round's frame shows before
 * it, so rows don't wait for a write. Otherwise, the end of the round.
 *
 * CDXC:SessionChat 2027-01-01 WHY: a message sent shows before its record is written (0.1 to 0.2 s on a phone) when the
 * stored draft is marked as sent right behind the record: closed in between, the app opens with the words in the chat
 * box. A chat core that marks the draft first would lose them, and of two messages in one round the draft has only one:
 * there the record still comes before the frame.
 */
export function framePlace(effects: readonly ChatCoreEffect[]): number {
  const record = effects.findIndex((effect) => writes(effect, 'unsend') && effect.durable);
  const inDraft =
    record >= 0 &&
    marksDraftSent(effects[record + 1]) &&
    !effects.slice(record + 1).some((effect) => writes(effect, 'unsend'));
  let place = effects.length;
  for (let index = effects.length - 1; index >= 0; index -= 1) {
    const effect = effects[index]!;
    if (inDraft && index > record && (effect.type === 'sendRpc' || draftSent(effect))) continue;
    if (effect.type === 'writeStorage' && effect.durable && !(inDraft && index === record)) break;
    if (effect.type === 'writeStorageBatch' && effect.writes.some((write) => write.durable)) break;
    if (STORING_EFFECTS.has(effect.type)) place = index;
    else if (effect.type === 'sendRpc' ? !/^(read|list|agentAccounts$)/.test(effect.method) : !SILENT_EFFECTS.has(effect.type)) break;
  }
  return place;
}
const SILENT_EFFECTS: ReadonlySet<EffectType> = new Set(['setTimer', 'updatePresentation']);
/** The user's messages, which no read of a chat's rows may hold up. */
const GO_FIRST: ReadonlySet<string> = new Set(['sendSessionChatMessage', 'queueSessionChatPrompt']);
/** So long that read waits for what the user wrote. Some answers take far longer, with nothing on the line meanwhile. */
const WRITES_FIRST_MS = 2_000;
/** Once nothing the user wrote is on its way any more, and after `ms` in any case. */
async function writtenOrAfter(machineId: string, ms: number): Promise<void> {
  const written = chatWritesEnd(machineId);
  if (written !== null) await Promise.race([written, new Promise((resolve) => setTimeout(resolve, ms))]);
}

/** Whether `effect` writes words into `store`. */
const writes = (effect: ChatCoreEffect, store: string): effect is Extract<ChatCoreEffect, { type: 'writeStorage' }> =>
  effect.type === 'writeStorage' && effect.key.store === store && effect.value !== null;
/** Whether `effect` marks the stored draft as sent, which has the words of the message until then. */
function marksDraftSent(effect: ChatCoreEffect | undefined): boolean {
  if (effect === undefined || !writes(effect, 'drafts')) return false;
  try {
    return (JSON.parse(effect.value ?? 'null') as { submitted?: unknown } | null)?.submitted === true;
  } catch {
    return false;
  }
}
/** The chat box's words are on their way: nothing on screen changes with it, the box is empty since the tap. */
const draftSent = (effect: ChatCoreEffect): boolean => effect.type === 'hostAction' && effect.action === 'draftSubmitted';
/** The rows of a chat's first read (`INITIAL_LIMIT` in gx-chat-core `session/constants.rs`). */
const FIRST_READ_LIMIT = 300;
/** Long tool outputs come cut on this computer's socket; the chat's reads ask for the same cut. */
const cutsToolOutputs = (machine: RustChatTarget['machine']): boolean =>
  chatMachineLink(machine).capabilities()?.includes(TOOL_OUTPUT_CUT_CAPABILITY) === true;

/** What a chat that opens asks its computer for: the core asks for the same in its seed read. */
export function firstRead({ machine, projectId, sessionId }: RustChatTarget): Record<string, unknown> {
  return { projectId, sessionId, limit: FIRST_READ_LIMIT, ...(cutsToolOutputs(machine) ? { cutToolOutputs: true } : {}) };
}

/**
 * What the chat's computer has switched on: the boot read is this phone's storage, so the computer's answers join it here
 * (`statusLineSwitch.ts`, `toolLinesSwitch.ts`). Rows kept ahead (`textAhead.ts`) are drawn with the same ones, or they
 * would change when the chat opens.
 */
export function addComputerSettings(read: ComposerBootRead, machineId: string): void {
  read.chatSettings.statusLine = chatStatusLineOnFor(machineId);
  read.chatSettings.toolCards = toolCallLinesOnFor(machineId);
  read.chatSettings.composerRow = composerRowSettings(useSettingsStore.getState().settings, machineId);
}

/** The core's `start`. */
export function chatStartConfig(
  target: RustChatTarget,
  { lightSeed = false, cutToolOutputs }: { lightSeed?: boolean; cutToolOutputs: boolean },
): Record<string, unknown> {
  const initialPresentation = presentationCache.get(rustChatKey(target));
  return {
    projectId: target.projectId,
    sessionId: target.sessionId,
    retainedKey: rustChatKey(target),
    ...(target.pageBox !== undefined ? { pageBox: target.pageBox } : {}),
    // The phone's field has no Enter-to-send; the core then names the tap and hold gestures.
    touchComposer: true,
    // For a computer that can't switch a chat's agent in place (`handsOff` in document.ts).
    handoffSheet: true,
    // A paired phone answers as its owner (`answerOwnerAsk` below).
    answersOwnerAsks: true,
    // It may raise the level of the computer it is paired with (`skipPermissionsEverywhere`).
    raisesPairedComputers: true,
    // The warm socket is up (or its socket route is already established and warming in parallel),
    // so its WS snapshot brings the transcript once and the seed read asks for 1 row for metadata
    // (with automatic 2.5s core fallback to full seed if no WS frame arrives).
    ...(lightSeed ? { lightSeed: true } : {}),
    ...(cutToolOutputs ? { cutToolOutputs: true } : {}),
    ...(initialPresentation !== undefined ? { initialPresentation } : {}),
  };
}

/**
 * The host's clock and locale for one message to the core. The two random draws and ids are left to the core, which the
 * page seeds from `crypto.getRandomValues`.
 */
export function coreContext(): ChatCoreContext {
  const nowMs = Date.now();
  return {
    nowMs,
    utcOffsetMinutes: -new Date().getTimezoneOffset(),
    clockFormat: chatClockFormat(nowMs),
    undoMs: answerUndoMs(),
  };
}

/** The records the core asks for while a chat opens; one that is missing here costs a trip to the page. */
const openingRecords = (sessionKey: string): ChatStorageKey[] => [
  { store: 'tasksCollapsed', suffix: '' },
  { store: 'questionDrafts', suffix: JSON.stringify([sessionKey, 'async']) },
  { store: 'retiredQuestions', suffix: sessionKey },
  { store: 'unsend', suffix: sessionKey },
  { store: 'unsend', suffix: `${sessionKey}:answers` },
  { store: 'notices', suffix: `compactCard:${sessionKey}` },
];
/** View requests kept for a screen that has not subscribed yet. */
const MAX_HELD_VIEW_REQUESTS = 128;
/**
 * How long a chat's request for a recording's words may stay open, with the app in front, before
 * the chat core's page counts as stopped (`RustChatHost.watchDictations`). An answer takes
 * milliseconds.
 */
const DICTATION_ANSWER_MS = 10_000;
/**
 * The time that wait is measured in: milliseconds that only go forward, at the pace time passes.
 *
 * CDXC:Dictate 2026-11-10 WHY: The wait was measured with `Date.now()` at first. The phone corrects that clock, and each request that joins makes the timer anew from the oldest one's start: after a correction backwards the page got that much longer than its ten seconds, with every waiting recording kept out of the row meanwhile, and after one forwards a page that was well counted as stopped early. A request's start, the time left and the new start in front are all read from this one clock; the times that are stored or sent stay `Date.now()`.
 */
const elapsedMs = (): number => performance.now();
/**
 * The effects that only store what the core decided. A round's are still performed when its core
 * was replaced under the same chat (`drive`): the new core waits for that round, so it reads
 * after them.
 *
 * CDXC:Dictate 2026-11-10 WHY: A chat that ended performed them too at first, so that a dictation its last round had taken was still saved. The same chat opened again is another host, which neither waits for that round nor reads behind it, and a form's draft is stored whole: the old round's later write put an older draft over what the reopened chat had saved since. A chat that ended therefore stores nothing further, as it never stored what was still queued.
 */
const STORING_EFFECTS: ReadonlySet<ChatCoreEffect['type']> = new Set([
  'writeStorage',
  'writeStorageBatch',
  'writeRetainedSnapshot',
  'recordDeliveries',
]);

/**
 * The presentation cache the core writes (`updatePresentation`) and reads back at the next start
 * (`initialPresentation`), which is what makes a return to a chat show its account and status line
 * at once. In memory, like the desktop sidebar's cache.
 */
const presentationCache = new Map<string, unknown>();

/**
 * Seeds `initialPresentation` for a newly created chat before its screen mounts so frame 1 shows
 * the exact launch model, effort, Native mode and draft agent tabs without waiting for the first
 * `readSessionChat` round trip. Does not overwrite an existing presentation entry.
 */
export function seedInitialPresentation(
  machineId: string,
  projectId: string,
  sessionId: string,
  presentation: Record<string, unknown>,
): void {
  const key = JSON.stringify([machineId, projectId, sessionId]);
  if (!presentationCache.has(key)) {
    presentationCache.set(key, presentation);
  }
}

function emptyStats(): RustChatStats {
  return {
    eventsHandled: 0,
    framesPublished: 0,
    rpcsSent: 0,
    rpcsRefused: 0,
    effects: {},
    unknownEffects: 0,
    settleRoundsExhausted: 0,
    storageRefused: 0,
  };
}

function isImagePath(path: string): boolean {
  return /\.(avif|bmp|gif|heic|heif|ico|jpe?g|png|svg|tiff?|webp)$/iu.test(path);
}

/** The recording whose words `event` asks the core to type, when it is such a request (`insertDictation` with an `id`). */
function dictationRequest(event: ChatCoreEvent | undefined): string | undefined {
  if (event?.type !== 'action' || event.action.type !== 'insertDictation') return undefined;
  const { id } = event.action;
  return typeof id === 'string' ? id : undefined;
}

function fileName(uri: string): string {
  const withoutQuery = uri.split(/[?#]/u)[0] ?? uri;
  const segment = withoutQuery.split('/').pop() ?? '';
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** Whether the lists say this session's agent is not up. */
function sessionAsleep({ machine, projectId, sessionId }: RustChatTarget): boolean {
  const sessions = useInventoryStore.getState().inventoriesByMachineId[machine.id]?.summary?.sessions;
  return sessions?.find((entry) => entry.sessionId === sessionId && entry.projectId === projectId)?.isSleeping === true;
}

/** How many times a picked file's upload is tried before it shows as failed: once more by itself (Q3274 A). */
const UPLOAD_ATTEMPTS = 2;
/** The wait before that second try, so a link that was waking up has come back. */
const UPLOAD_RETRY_DELAY_MS = 1500;
/** `submitHeld`: how often it looks whether it can go on. */
const HELD_CHECK_MS = 100;
/** `closeOnceSettled`: how often a left chat is looked at, and the longest it waits for its files and for what they left. */
const LEFT_CHECK_MS = 250;
const LEFT_UPLOAD_MAX_MS = 15 * 60_000;
const LEFT_SETTLE_MAX_MS = 30_000;
/** The core's Undo time (`UNDO_TOAST_MS`), and a moment to send. */
const DISMISS_ALL_MS = 10_000;
/** How long after a tap in it a left chat stays for the calls that tap leads to. */
const LEFT_ACTED_MS = 5_000;

/** The error card's words when a message's picture failed to upload twice: Send uploads it again. */
function pictureFailedMessage(reason: string | null): string {
  const why = reason === null ? '' : ` (${reason.replace(/[.\s]+$/u, '')})`;
  return `The picture couldn't be uploaded${why}. It is still in the chat box: press Send to try again.`;
}

/** A chat's first read, asked for before the core asks; `arrived` once its answer is here. */
type PrefetchedRead = { params: Record<string, unknown>; answer: Promise<RpcAnswer>; arrived: RpcAnswer | null };

export class RustChatHost {
  /** `JSON.stringify([machineId, projectId, sessionId])`, the retained transcript's key. */
  retainedKey: string;
  /** `remote-<machineId>:<projectId>:<sessionId>`: every per-session storage suffix. */
  sessionKey: string;

  private core: ChatCoreBackend | null = null;
  private unsubscribeCoreLost: (() => void) | null = null;
  /** The core's answers to paint-time queries, by name and arguments (LRU). */
  private readonly queryCache = new Map<string, unknown>();
  private readonly queryInflight = new Set<string>();
  private poll: SessionChatStream;
  private readonly composer: ComposerModel;
  private state: RustChatState;
  private lastRevision: number | null = null;
  /**
   * The document as the core sent it, without the answered card `holdAnswered` keeps in it, and the revision of the frame
   * that last brought it or a change of it: what the next patch changes.
   */
  private sent: { document: ChatDocument; revision: number } | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly viewListeners = new Set<(request: ChatViewRequest) => void>();
  /** Takes every view request in place of the chat's screens (`takeViewRequests`). */
  private viewTaker: ((request: ChatViewRequest) => void) | null = null;
  private heldViewRequests: ChatViewRequest[] = [];
  private queue: QueuedEvent[] = [];
  private driving = false;
  private driveScheduled = false;
  private disposed = false;
  /** Pictures a send references on another computer, copied to the session's (`carryAttachments.ts`). */
  private carrier: AttachmentCarrier;
  /** A send waiting for those copies. */
  private carryingSend = false;
  /**
   * The last long paste that went in as a file, for its toast's Keep inline (`attachLongPaste`): its upload's
   * stand-in token, the file's path once it landed, the text, and the spaces its reference added.
   */
  private longPaste: { token: number | null; path: string | null; text: string; spaced: boolean; trailed: boolean } | null =
    null;
  /**
   * The recordings this chat's core is asked to type and has not answered for (`dictate`): this
   * chat owns their requests (`voice/dictation.ts`, `wordsAsked`) and ends each one, with the
   * words in a draft or without. They are the requests of the core this chat has now: with the
   * core they all end (`teardownCore`), so nothing an earlier core still answers finds one. Oldest
   * first, each with the moment its wait for an answer began (`watchDictations`), in `elapsedMs`.
   */
  private readonly dictating = new Map<string, number>();
  /**
   * The chat box as it was when the running recording started (`dictationAnchor`): its words go
   * over that selection, or at that caret, while the text is unchanged when they arrive.
   *
   * CDXC:Dictate 2026-11-13 DECISION: User: "when we dictate with the caret in the middle or some text selected, we should enter the text to replace what's selected or insert it at the caret." The place is the one the recording started with: moving the caret while it records or transcribes does not move the words, but typing in the box meanwhile does (they then go where the caret is when they arrive, as the text they were aimed into is gone). Same rule on the desktop (`aim_dictation` in native_chat/dictation.rs) and for question form boxes (`dictationTarget.ts`).
   */
  private dictationAnchor: { text: string; start: number; end: number } | null = null;
  /** Runs until the oldest request in `dictating` has waited long enough (`watchDictations`). */
  private dictationDeadline: ReturnType<typeof setTimeout> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private parked: ParkResult | null = null;
  private readonly unknownEffectNames = new Set<string>();
  /** Draft saves in flight by the core's request id, so the outbox row clears on success. */
  private readonly draftSaves = new Map<number, { draftId: string; revision: number }>();
  private draftRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private draftRetryFailures = 0;
  private draftRetryBusy = false;
  private appStateSubscription: NativeEventSubscription | null = null;
  private unsubscribeSessionDirectory: (() => void) | null = null;
  private unsubscribeComputer: (() => void) | null = null;
  private unsubscribeProjectOrigin: (() => void) | null = null;
  private unsubscribeChatExtensions: (() => void) | null = null;
  private unsubscribeModelCatalog: (() => void) | null = null;
  private unsubscribeViewSettings: (() => void) | null = null;
  private unsubscribeToolLines: (() => void) | null = null;
  private unsubscribeQueuePreference: (() => void) | null = null;
  private unsubscribeTimeFormat: (() => void) | null = null;
  private unsubscribeStatusLine: (() => void) | null = null;
  private unsubscribeAgentsInTerminal: (() => void) | null = null;
  private unsubscribeBroadcastMode: (() => void) | null = null;
  private unsubscribeKnownValues: (() => void) | null = null;
  private unsubscribeMaskGeneration: (() => void) | null = null;
  /** Each Broadcast mode `settingsChanged` sent to the core, with the acknowledgement it was sent under (`remask`). */
  private remaskEvents = new WeakMap<ChatCoreEvent, number | null>();
  /** The acknowledgement (`currentMaskAck`) of the last Broadcast mode `settingsChanged` the core handled. */
  private maskedAck: number | null = null;
  /** Whether the last `visibility` the core handled hid it. */
  private handledHidden = false;
  /** A Broadcast mode `settingsChanged` the core handled while hidden: it counts once the core handles a show. */
  private hiddenMaskAck: number | undefined = undefined;
  /** `getState`'s held copy of `state`, kept so its identity holds while `state` does. */
  private heldState: { from: RustChatState; held: RustChatState } | null = null;
  private unregisterReadAloud: (() => void) | null = null;
  /** Session-open timing (`terminal/openTiming.ts`): the phone tab's `${machineId}:${sessionId}`. */
  private openTraceKey: string;
  private retainedTranscriptLoaded = false;
  /** The core took what the computer said since this chat opened, not only what this phone kept (`liveEvents`). */
  private liveReadArrived = false;
  private liveEvents = new WeakSet<ChatCoreEvent>();
  /** Boot + retained snapshot reads kicked off in parallel with `start` so disk/AsyncStorage overlap WASM IPC. */
  private prefetchedBoot: Promise<ComposerBootRead | null> | null = null;
  private prefetchedSnapshot: Promise<string | null> | null = null;
  /** What of the two is here, and the records an opening asks for: they go along with the first messages to the page. */
  private readAhead: { boot?: ComposerBootRead | null; snapshot?: string | null; records?: Record<string, string | null> } = {};
  /** The chat's first read, sent as it opened (`start`); the core asks for it once it has started. */
  private prefetchedRead: PrefetchedRead | null = null;
  /** The frame that brings this opening's rows, and how the read that asks for them instead is called off. */
  private firstFrame: FirstFrame;
  private readGivesWay: (() => void) | null = null;
  /** Backfills `theme` / `transparent` / `format` when running against an older bundled `gx-chat-wasm` core. */
  private readonly pageThumbnailRequestedTheme = new Map<string, PageThumbnailTheme>();
  private readonly pageThumbnailRpcMeta = new Map<
    string,
    { theme: PageThumbnailTheme | null; transparent: boolean; format: PageThumbnailFormat }
  >();

  /** `unseen`: it is read ahead, nobody looks at it (`readAhead.ts`). */
  constructor(
    private target: RustChatTarget,
    unseen = false,
  ) {
    this.attended = !unseen;
    this.carrier = new AttachmentCarrier(target, (name, args) => this.queryAsync(name, args));
    const { machine, sessionId } = target;
    this.retainedKey = rustChatKey(target);
    this.sessionKey = storageKeyOf(target);
    this.openTraceKey = `${machine.id}:${sessionId}`;
    this.composer = new ComposerModel({
      dispatch: (action) => this.dispatch(action),
      preparePictures: (action) => {
        if (action.type !== 'send' && action.type !== 'queue' && action.type !== 'compact' && action.type !== 'handoff')
          return action;
        if (!action.text.includes('ghostex-upload:') && !action.text.includes('[Image #')) return action;
        const tokens = findUploadTokens(action.text);
        if (
          action.type === 'compact' ||
          action.type === 'handoff' ||
          this.target.pageBox !== undefined ||
          action.worktree ||
          this.state.document?.clearArmed ||
          /^\s*\/(btw|clear)(?:\s|$)/iu.test(action.text) ||
          looksLikeSecret(action.text)
        ) {
          if (
            tokens.every(({ token }) => this.pictures.uploads.has(token) && !this.pictures.uploads.get(token)?.movedTo)
          )
            return action;
          this.pictureWarning('Attach the picture again before sending this message.');
          return null;
        }
        return this.pictures.prepare(action, (id) => {
          this.composer.uploadFinished(id, false);
          this.dispatch({ type: 'attachmentsFinished', id, paths: [] });
        });
      },
      document: () => this.state.document,
      onChange: () => this.update({ composer: this.composer.state }),
      onSendBlocked: (reason) => void this.sendBlockedToast(reason).then((request) => this.view(request)),
      onFocusRequested: () => this.view({ kind: 'focusComposer' }),
    });
    this.state = {
      status: 'starting',
      revision: 0,
      document: null,
      items: [],
      subagentItems: [],
      minimap: [],
      rowDetails: {},
      composer: this.composer.state,
      images: {},
      error: null,
      errorDetail: null,
      errorRestartApp: false,
      stats: emptyStats(),
      queryRevision: 0,
      masksStale: false,
    };
    this.poll = this.streamOf(target);
    this.firstFrame = new FirstFrame(machine);
  }

  private streamOf({ machine, projectId, sessionId }: RustChatTarget): SessionChatStream {
    const callbacks: LongPollCallbacks = {
      onFrame: (frame, rawJson) => {
        // Not a frame: the chat's view pick, which another device changed (`machine-link.ts`).
        if (frame.type === 'sessionChatViewChanged') {
          if (typeof frame.chatView === 'object' && frame.chatView !== null) {
            this.enqueue({ type: 'chatViewChanged', chatView: frame.chatView as Record<string, unknown> });
          }
          return;
        }
        const event: ChatCoreEvent = { type: 'frame', frame };
        this.liveEvents.add(event);
        markSessionAnswer(this.openTraceKey, 'stream', rawJson?.length);
        this.enqueue(event, rawJson !== undefined ? formatFrameEventJson(rawJson) : undefined);
        if (frame.type === 'sessionChatSnapshot' || frame.type === 'sessionChatReplaced') this.firstFrame.came();
      },
      onConnection: (update) => this.enqueue({ type: 'connection', update }),
    };
    return new SessionChatStream(machine, projectId, sessionId, callbacks, !this.attended);
  }

  // ---- lifecycle -------------------------------------------------------------------------------

  /** Creates the core and opens the chat. Safe to call once; later calls do nothing. */
  start(): void {
    if (this.core !== null || this.disposed || this.state.status === 'failed') return;
    const core = createChatCoreBackend();
    this.core = core;
    this.unsubscribeCoreLost = core.onLost(() => this.restartCore(core));
    const link = chatMachineLink(this.target.machine);
    // Nothing brings a page's box the transcript but the seed read itself.
    const socketRouteReady =
      this.target.pageBox === undefined && (link.socketUp() || link.current() === 'socket');
    /*
     * CDXC:SessionChat 2026-12-27 WHY: gxserver streams only chats whose session is up
     * (`is_session_chat_followable_session`). A sleeping one opened with `lightSeed` waited 2.5 s for a snapshot that
     * never came before it read its messages. Its messages are asked for here, while the core still starts.
     */
    const asleep = sessionAsleep(this.target);
    const lightSeed = socketRouteReady && !asleep;
    const cutToolOutputs = cutsToolOutputs(this.target.machine);
    this.prefetchedRead = null;
    if (this.target.pageBox === undefined && !lightSeed && link.current() !== 'legacy') {
      const params = firstRead(this.target);
      const ahead: PrefetchedRead = {
        params,
        answer: sessionChatRpc(this.target.machine, 'readSessionChat', params),
        arrived: null,
      };
      void ahead.answer.then((answer) => {
        ahead.arrived = answer;
        if (answer.error === null) markSessionAnswer(this.openTraceKey, 'read');
      });
      this.prefetchedRead = ahead;
    }
    const bootNowMs = Date.now();
    this.sharedRead = sharedWrites;
    this.prefetchedBoot = readComposerBoot(this.sessionKey, bootNowMs).catch(() => null);
    this.prefetchedSnapshot = readRetainedSnapshot(this.retainedKey, bootNowMs).catch(() => null);
    const ahead: typeof this.readAhead = (this.readAhead = {});
    void this.prefetchedBoot.then((boot) => ((ahead.boot = boot), this.somethingCame?.()));
    void this.prefetchedSnapshot.then((snapshot) => ((ahead.snapshot = snapshot), this.somethingCame?.()));
    const asked = openingRecords(this.sessionKey);
    void readRecords(asked, bootNowMs).then(
      (values) => {
        ahead.records = Object.fromEntries(asked.map((key, index) => [recordName(key), values[index] ?? null]));
        this.somethingCame?.();
      },
      () => undefined,
    );
    this.enqueue({
      type: 'start',
      config: chatStartConfig(this.target, { lightSeed, cutToolOutputs }),
    });
    // The computer is asked for the chat now, not when the core asks for the stream (its first effect, for as many rows):
    // the core's answer comes back once the chat's screen is mounted. A page's box has no stream (`subscribe` in `perform`).
    if (this.target.pageBox === undefined) this.poll.start(FIRST_READ_LIMIT);
    // The computer the session runs on: the offline card and the held messages (`computer.ts`).
    const { id: machineId } = this.target.machine;
    this.enqueue({
      type: 'computerChanged',
      computer: sessionComputer(machineId, this.target.projectId, this.target.sessionId),
    });
    this.unsubscribeComputer = subscribeSessionComputer(
      machineId,
      this.target.projectId,
      this.target.sessionId,
      (computer) => this.enqueue({ type: 'computerChanged', computer }),
    );
    // Where the transcript's `#123` links go: the project's GitHub repository (`projectOrigin.ts`).
    this.enqueue({ type: 'projectOriginChanged', origin: projectOrigin(machineId, this.target.projectId) });
    this.unsubscribeProjectOrigin = subscribeProjectOrigin(machineId, this.target.projectId, (origin) =>
      this.enqueue({ type: 'projectOriginChanged', origin }),
    );
    // Script extensions' Extensions pill and slots (`chatExtensions.ts`); a computer without them sends none.
    this.enqueue({ type: 'chatExtensionsChanged', extensions: machineChatExtensions(machineId), origin: '' });
    this.unsubscribeChatExtensions = subscribeChatExtensions(machineId, (extensions) =>
      this.enqueue({ type: 'chatExtensionsChanged', extensions, origin: '' }),
    );
    // The other session on a message between agents is named from the inventory's session list.
    this.sendDirectory();
    this.unsubscribeSessionDirectory = subscribeSessionDirectory(() => {
      if (this.coreHidden) this.directoryMissed = true;
      else this.sendDirectory();
    });
    // New chats open in is a phone setting, the level a chat with no level of its own opens in: the
    // boot read carries it in (`boot.ts`), and a change while the chat is open goes in here.
    // The chat box row's switches go in the same way
    // (`composerRowSettings.ts`, gx-chat-core `composer/row.rs`).
    let opensIn = useSettingsStore.getState().settings.sessionChatDetailedView;
    let composerRow = JSON.stringify(composerRowSettings(useSettingsStore.getState().settings, machineId));
    this.unsubscribeViewSettings = useSettingsStore.subscribe((store) => {
      const nextOpensIn = store.settings.sessionChatDetailedView;
      const nextRow = JSON.stringify(composerRowSettings(store.settings, machineId));
      if (
        nextOpensIn === opensIn &&
        nextRow === composerRow
      ) {
        return;
      }
      opensIn = nextOpensIn;
      composerRow = nextRow;
      const broadcastMode = isBroadcastModeOn();
      this.enqueue({
        type: 'settingsChanged',
        settings: {
          hideAccountEmails: broadcastMode,
          screenshotMode: broadcastMode,
          title: this.title,
          defaultView: newChatsView(nextOpensIn),
          composerRow: composerRowSettings(store.settings, machineId),
        },
      });
    });
    this.unsubscribeQueuePreference = useSyncedEntriesStore.subscribe((store, previous) => {
      const on = queueWhileWorking(store);
      if (on === queueWhileWorking(previous)) return;
      const broadcastMode = isBroadcastModeOn();
      this.enqueue({
        type: 'settingsChanged',
        settings: {
          hideAccountEmails: broadcastMode,
          screenshotMode: broadcastMode,
          title: this.title,
          queueWhileWorking: on,
        },
      });
    });
    // Settings › General › Time format rides in every turn's context (`clockFormat.ts`); `settingsChanged` with
    // nothing new in it is the turn that makes an open chat publish its times again.
    let twentyFour = hour24();
    this.unsubscribeTimeFormat = useSyncedEntriesStore.subscribe(() => {
      if (hour24() === twentyFour) return;
      twentyFour = hour24();
      const broadcastMode = isBroadcastModeOn();
      this.enqueue({
        type: 'settingsChanged',
        settings: { hideAccountEmails: broadcastMode, screenshotMode: broadcastMode, title: this.title },
      });
    });
    // The computer's Chat Status Line extension (`statusLineSwitch.ts`): the boot read carries the
    // answer in, and a flip while the chat is open goes in here.
    this.unsubscribeStatusLine = subscribeChatStatusLine(machineId, (statusLine) => {
      const broadcastMode = isBroadcastModeOn();
      this.enqueue({
        type: 'settingsChanged',
        settings: { hideAccountEmails: broadcastMode, screenshotMode: broadcastMode, title: this.title, statusLine },
      });
    });
    // The computer's Tool call lines (`toolLinesSwitch.ts`, gx-chat-core `tool_card.rs`), in the same way.
    this.unsubscribeToolLines = subscribeToolCallLines(machineId, (toolCards) => {
      const broadcastMode = isBroadcastModeOn();
      this.enqueue({
        type: 'settingsChanged',
        settings: { hideAccountEmails: broadcastMode, screenshotMode: broadcastMode, title: this.title, toolCards },
      });
    });
    // The computer's answer about agents in the terminal (`sessions/agentsInTerminalSwitch.ts`), in the same way.
    this.unsubscribeAgentsInTerminal = subscribeAgentsInTerminal(machineId, () => {
      const broadcastMode = isBroadcastModeOn();
      this.enqueue({
        type: 'settingsChanged',
        settings: {
          hideAccountEmails: broadcastMode,
          screenshotMode: broadcastMode,
          title: this.title,
          composerRow: composerRowSettings(useSettingsStore.getState().settings, machineId),
        },
      });
    });
    // CDXC:ScreenshotMode 2026-12-16 WHY: Push synced Broadcast mode flips live into open chat cores so transcripts update without reopening.
    let lastBroadcastMode = isBroadcastModeOn();
    this.unsubscribeBroadcastMode = useSyncedEntriesStore.subscribe(() => {
      const nextBroadcast = isBroadcastModeOn();
      if (nextBroadcast === lastBroadcastMode) return;
      lastBroadcastMode = nextBroadcast;
      // Turned on, the document drawn while it was off is unmasked: held until the core masked it.
      this.maskedAck = null;
      this.holdMasks();
      this.remask(nextBroadcast);
    });
    // CDXC:ScreenshotMode 2026-12-18 WHY: After `setKnownValues`, open chat cores only re-mask on
    // their next event; re-send `settingsChanged` so new private values apply immediately.
    this.unsubscribeKnownValues = subscribeKnownValuesApplied(() => {
      if (isBroadcastModeOn()) this.remask(true);
    });
    this.unsubscribeMaskGeneration = subscribeMaskGeneration(() => this.holdMasks());
    // A new core masks with what the page holds when it starts: held until a re-mask under the current values.
    this.maskedAck = null;
    this.handledHidden = false;
    this.hiddenMaskAck = undefined;
    this.holdMasks();
    this.remask(isBroadcastModeOn());
    // This computer's model lineup, pushed on its chat socket; the `subscribe` effect hands over
    // the one already known.
    this.unsubscribeModelCatalog = chatMachineLink(this.target.machine).onModelCatalog((catalog) =>
      this.enqueue({ type: 'modelCatalogChanged', catalog }),
    );
    // Read aloud: what only the app knows (Auto-read, the chat on screen, the voice call), and
    // the one speaker every chat shares (`src/voice/readAloud.ts`).
    this.unregisterReadAloud = registerReadAloudChat({
      key: this.retainedKey,
      machine: this.target.machine,
      send: (event) => this.enqueue({ type: 'readAloud', event }),
      toast: (message) => this.view({ kind: 'toast', level: 'info', message }),
    });
    // `replayDraftSaves`: a save an earlier run could not deliver is still in the outbox.
    this.scheduleDraftRetry(0);
    // Only `background` pauses: `inactive` is a pulled-down notification centre or an app switcher
    // glance, and dropping the poll for those would cost a full re-read on every glance.
    // CDXC:SessionChat 2026-10-23 WHY:
    // The core also holds the chat's clocks, context meter and accounts poll while nothing shows
    // the chat, as the desktop does for a chat off screen; Android keeps running them in the
    // background otherwise.
    // A fresh core counts itself shown; it hears otherwise when the app or the screen hides it.
    this.coreHidden = false;
    this.appHidden = AppState.currentState === 'background';
    if (this.appHidden) this.poll.pause();
    this.syncVisibility();
    this.appStateSubscription = AppState.addEventListener('change', (next: AppStateStatus) => {
      if (next === 'background') {
        this.poll.pause();
        this.appHidden = true;
        // The phone may end the app from here on, and a chat already hidden is not kept again below.
        this.keepPainted();
        // A message still waiting out its Unsend leaves now unless the computer keeps a copy: the clock stops here.
        if ((this.state.document?.unsending?.length ?? 0) > 0) this.dispatch({ type: 'sendWaitingNow', appLeft: true });
        this.syncVisibility();
      } else if (next === 'active') {
        this.poll.resume();
        this.appHidden = false;
        this.syncVisibility();
      }
      // The page is held back with the app, so its silence in the background says nothing: the
      // open requests' wait stops there and begins again in front.
      if (next === 'active' && this.dictationDeadline === null) this.resumeDictationWatch();
      else this.watchDictations();
    });
    // Not a microtask later: the tap that opens a chat goes on to draw its screen, and that would come first.
    void this.drive();
  }

  dispose(): void {
    if (this.disposed) return;
    this.keepPainted();
    this.disposed = true;
    // The failed pictures are nowhere but in this chat box: its next host puts them back (`readComposerBoot`).
    if (this.composer.state.ready) {
      const left = this.composer.leftPictures();
      if (left.length > 0) leftPictures.set(this.retainedKey, left);
      else leftPictures.delete(this.retainedKey);
    }
    this.teardownCore();
    if (this.draftRetryTimer !== null) clearTimeout(this.draftRetryTimer);
    this.listeners.clear();
    this.viewListeners.clear();
    this.viewTaker = null;
  }

  /** Whether the chat shows what the computer said since it opened, not only what this phone kept. */
  live(next: Partial<RustChatState> = {}): boolean {
    const { items, document } = { ...this.state, ...next };
    if (!this.liveReadArrived) return false;
    if (items.length > 0) return true;
    // A chat without a message is there too ("empty").
    const status = document?.status ?? 'loading';
    return status !== 'loading' && status !== 'starting' && (document?.loadingStage ?? null) === null;
  }

  /** The rows `keepPainted` last kept, so a chat nothing changed in is not written again. */
  private paintedItems: readonly TranscriptItem[] | null = null;

  /** Keeps the rows this chat shows for its next opening (`paintedChat.ts`), as it leaves the screen. */
  private keepPainted(): void {
    const { status, document, items } = this.getState();
    // A core that is starting again has no rows yet, which says nothing about the chat.
    if (status !== 'running') return;
    if (this.target.pageBox !== undefined || document === null) return;
    if (items === this.paintedItems && !paintedRoomUnwritten(this.retainedKey)) return;
    if (items.length === 0 && ((document.loadingStage ?? null) !== null || document.status !== 'ready')) return;
    this.paintedItems = items;
    if (chatsForgotten(this.target.machine.id)) return;
    writePaintedChat(this.target.machine.id, this.retainedKey, document, items);
  }

  /** Stops everything `start` began and frees the core; the host can `start` again. */
  private teardownCore(): void {
    this.firstFrame.stop();
    this.firstFrame = new FirstFrame(this.target.machine);
    this.readGivesWay = null;
    this.appStateSubscription?.remove();
    this.appStateSubscription = null;
    this.unsubscribeSessionDirectory?.();
    this.unsubscribeSessionDirectory = null;
    this.unsubscribeComputer?.();
    this.unsubscribeComputer = null;
    this.unsubscribeProjectOrigin?.();
    this.unsubscribeProjectOrigin = null;
    this.unsubscribeChatExtensions?.();
    this.unsubscribeChatExtensions = null;
    this.unsubscribeModelCatalog?.();
    this.unsubscribeModelCatalog = null;
    this.unsubscribeViewSettings?.();
    this.unsubscribeViewSettings = null;
    this.unsubscribeToolLines?.();
    this.unsubscribeToolLines = null;
    this.unsubscribeQueuePreference?.();
    this.unsubscribeQueuePreference = null;
    this.unsubscribeTimeFormat?.();
    this.unsubscribeTimeFormat = null;
    this.unsubscribeStatusLine?.();
    this.unsubscribeStatusLine = null;
    this.unsubscribeAgentsInTerminal?.();
    this.unsubscribeAgentsInTerminal = null;
    this.unsubscribeBroadcastMode?.();
    this.unsubscribeBroadcastMode = null;
    this.unsubscribeKnownValues?.();
    this.unsubscribeKnownValues = null;
    this.unsubscribeMaskGeneration?.();
    this.unsubscribeMaskGeneration = null;
    this.unregisterReadAloud?.();
    this.unregisterReadAloud = null;
    this.poll.stop();
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.takeHeldFrames();
    this.queue = [];
    this.unsubscribeCoreLost?.();
    this.unsubscribeCoreLost = null;
    try {
      this.core?.dispose();
    } catch {
      // Already gone.
    }
    this.core = null;
    this.draftRead = false;
    this.queryCache.clear();
    this.queryInflight.clear();
    this.pageThumbnailRequestedTheme.clear();
    this.pageThumbnailRpcMeta.clear();
    this.prefetchedBoot = null;
    this.prefetchedSnapshot = null;
    this.readAhead = {};
    this.prefetchedRead = null;
    // Last: what this core still answers is applied by nobody now (`drive`), so its recordings
    // can be asked for again.
    this.endDictationRequests();
  }

  /**
   * The chat core's page lost its cores (it crashed or reloaded):
   * this chat starts over on a fresh core, the way it does when it opens, keeping the screen and
   * its subscribers. The retained transcript and a resnapshot from the computer refill it.
   */
  /*
   * CDXC:ScreenshotMode 2026-12-19 WHY: an open chat stayed masked with the old private values until the page took the
   * new ones, and for good if `setKnownValues` failed, so a newly paired computer's SSH user stayed readable; a reopened
   * chat or Broadcast mode turned off and on again showed it too (Astra sixth and seventh checks). While Broadcast mode
   * is on, the chat is shown (`masksStale` false) only once its core handled a `settingsChanged` sent while the page held
   * the current private values (`currentMaskAck`): from a new core, a Broadcast mode flip, and every change of the
   * values, it draws nothing until then, and a failed `setKnownValues` keeps it that way. `useRustChat` hands every
   * surface the held state, so the transcript, subagents and History all wait. A page without `screenMask` masks
   * nothing in the core, so it is never held.
   */

  /** Whether the chat must not be drawn now: Broadcast mode is on and its core has not masked with the current values. */
  masksHeld(): boolean {
    if (!isBroadcastModeOn() || isWasmScreenMaskUnsupported()) return false;
    const ack = currentMaskAck();
    return ack === null || this.maskedAck !== ack;
  }

  /**
   * Hides the chat at once when its masks are no longer current, and shows it at once when nothing is masked (Broadcast
   * mode off, or a page without `screenMask`). Otherwise only a frame shows it again (`publish`).
   */
  private holdMasks(): void {
    const stale = this.state.masksStale === true;
    if (this.masksHeld()) {
      if (!stale) this.update({ masksStale: true });
    } else if (stale && (!isBroadcastModeOn() || isWasmScreenMaskUnsupported())) {
      this.update({ masksStale: false });
    }
  }

  /**
   * Notes an event the core handled. A Broadcast mode `settingsChanged` masks the chat when the core handles it, unless
   * the core was hidden: a hidden chat holds its rebuild back for up to five seconds (gx-chat-core `holds_rebuild`), so
   * the frame after it can still carry the unmasked document, and showing a parked tab within those seconds drew it
   * (Astra ninth check). Its acknowledgement then counts when the core handles a show, whose turn always rebuilds.
   */
  private maskHandled(event: ChatCoreEvent): void {
    if (event.type === 'visibility') {
      this.handledHidden = !event.shown;
      if (event.shown && this.hiddenMaskAck !== undefined) {
        this.maskedAck = this.hiddenMaskAck;
        this.hiddenMaskAck = undefined;
      }
      return;
    }
    if (!this.remaskEvents.has(event)) return;
    const ack = this.remaskEvents.get(event) ?? null;
    if (this.handledHidden && ack !== null) {
      this.hiddenMaskAck = ack;
      return;
    }
    this.maskedAck = ack;
    this.hiddenMaskAck = undefined;
  }

  /** Sends Broadcast mode to the core, tagged with the acknowledgement it goes under. */
  private remask(broadcastMode: boolean): void {
    const event: ChatCoreEvent = {
      type: 'settingsChanged',
      settings: { hideAccountEmails: broadcastMode, screenshotMode: broadcastMode, title: this.title },
    };
    this.remaskEvents.set(event, broadcastMode ? currentMaskAck() : null);
    this.enqueue(event);
  }

  private restartCore(lost: ChatCoreBackend): void {
    if (this.disposed || this.core !== lost) return;
    this.teardownCore();
    this.lastRevision = null;
    this.retainedTranscriptLoaded = false;
    this.liveReadArrived = false;
    this.update({ status: 'starting', items: [], subagentItems: [], minimap: [], rowDetails: {} });
    this.start();
  }

  /**
   * Rebinds this live host to a moved draft's new `(machine, projectId, sessionId)` in place on
   * Send (Q4849 `"follow"`), preserving the rendered document and items while the new core starts
   * so the chat never flashes empty or tears down its screen.
   */
  retarget(next: RustChatTarget): void {
    if (this.disposed) return;
    this.teardownCore();
    this.target = next;
    this.carrier = new AttachmentCarrier(next, (name, args) => this.queryAsync(name, args));
    const { machine, sessionId } = next;
    this.retainedKey = rustChatKey(next);
    this.paintedItems = null;
    this.sessionKey = storageKeyOf(next);
    this.openTraceKey = `${machine.id}:${sessionId}`;
    this.poll = this.streamOf(next);
    this.lastRevision = null;
    this.retainedTranscriptLoaded = false;
    this.liveReadArrived = false;
    this.start();
  }

  // ---- what the screen calls ---------------------------------------------------------------------

  /**
   * The state every surface draws from. While the masks are held (`masksStale`) it carries no chat text: no document,
   * rows, subagent rows, minimap or row details.
   */
  getState(): RustChatState {
    if (this.state.masksStale !== true) return this.state;
    if (this.heldState?.from !== this.state) {
      this.heldState = {
        from: this.state,
        held: { ...this.state, document: null, items: [], subagentItems: [], minimap: [], rowDetails: {} },
      };
    }
    return this.heldState.held;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** View requests (copy, toast, open, app-shell actions) in order. Held ones flush at once. */
  onViewRequest(listener: (request: ChatViewRequest) => void): () => void {
    this.viewListeners.add(listener);
    const held = this.heldViewRequests;
    this.heldViewRequests = [];
    for (const request of held) listener(request);
    return () => {
      this.viewListeners.delete(listener);
    };
  }

  /**
   * Sends every view request to `taker` alone, for a Live page shown outside the chat (`screens/triage/WaitingPage.tsx`):
   * a chat screen left mounted behind it must not open the page as well. What is held stays held for the chat's screen.
   */
  takeViewRequests(taker: (request: ChatViewRequest) => void): () => void {
    this.viewTaker = taker;
    return () => {
      if (this.viewTaker === taker) this.viewTaker = null;
    };
  }

  /** When the reader last did something here (`Date.now()`). */
  actedAt = 0;
  /** When a Dismiss all pressed here has gone out: its core waits out the Undo before it sends (`inbox_dismiss_all.rs`). */
  private dismissesAt = 0;

  /**
   * CDXC:Inbox 2026-12-25 WHY: an answer tapped in the chat's Inbox right before Back was lost: the chat ended before its
   * core had sent it, and the item stood in the Inbox again. A chat left just after a tap stays until that went out.
   */
  finishing(): boolean {
    const now = Date.now();
    const busy = now - this.actedAt < LEFT_ACTED_MS || now < this.dismissesAt;
    return busy && !this.disposed && this.core !== null;
  }

  /** One user gesture, as desktop's view sends it. */
  dispatch(action: UserAction): void {
    if (['setDraftWorktree', 'setDraftCloudBox', 'switchDraftRunLocation'].includes(action.type)) this.composer.startIn(null);
    this.actedAt = Date.now();
    // The core's own command, which `UserAction` does not list.
    const { type, op } = action as { type: string; op?: unknown };
    if (type === 'inboxPings' && (op === 'dismissAll' || op === 'mergeAll')) this.dismissesAt = this.actedAt + DISMISS_ALL_MS;
    if (action.type === 'insertDictation') this.dictate(action);
    else if (action.type === 'dictationAnchor')
      this.dictationAnchor = action.clear === true ? null : this.composer.dictationPoint();
    else {
      if (
        action.type === 'editDraft' ||
        action.type === 'saveDraft' ||
        action.type.startsWith('question') ||
        action.type.startsWith('form')
      ) {
        noteAutoReloadEdit();
      }
      if (action.type === 'loadPageThumbnail' && (action.theme === 'dark' || action.theme === 'light')) {
        this.pageThumbnailRequestedTheme.set(action.pageId.toLowerCase(), action.theme);
      }
      // Try again on a picture that could not be read: it is loading until the core answers.
      if (action.type === 'loadImage' && this.state.images[action.path]?.status === 'failed') {
        const { [action.path]: _failed, ...images } = this.state.images;
        this.update({ images });
      }
      this.enqueue({ type: 'action', action });
      // The message left the box: the page closes on the tap, whatever the message still waits for.
      if (this.target.pageBox !== undefined && action.type === 'send') {
        this.view({ kind: 'hostAction', action: 'pageChangeSent', params: {} });
      }
    }
  }

  /** A size or position only the screen knows (toolbar overflow, status rows, open rows). */
  measure(measurement: ChatMeasurement): void {
    this.enqueue({ type: 'measured', measurement });
  }

  /**
   * The session's display title, which the boot read leaves null on the phone (`boot.ts`): the
   * screen pushes it from the inventory once it knows it, and again on a rename, the way desktop's
   * host pushes `chatSettings`. Save to Markdown suggests its file name from it and the context
   * meter shows it.
   */
  setTitle(title: string | null): void {
    if (title === this.title) return;
    this.title = title;
    const broadcastMode = isBroadcastModeOn();
    this.enqueue({
      type: 'settingsChanged',
      settings: { hideAccountEmails: broadcastMode, screenshotMode: broadcastMode, title },
    });
  }

  private title: string | null = null;

  /**
   * Whether a screen shows this chat. A chat kept mounted for a tab that is not the selected one
   * (`WarmChats.tsx`) is hidden: the core holds its redraw clocks and its accounts poll and
   * assembles its document at most once a second (gx-chat-core `Event::Visibility`), while its
   * events keep arriving and applying, so showing it again needs no reload. Shown by default.
   */
  setShown(shown: boolean): void {
    if (this.viewHidden === !shown) return;
    this.viewHidden = !shown;
    this.syncVisibility();
  }

  /**
   * Whether a screen has this chat, or the tap that opens it (`openRustChatAhead`). One that nobody has only runs on, so
   * that the next tap finds it (`readAhead.ts`): what it asks a screen for is dropped, as it was when a chat that was
   * left ended, and what its computer writes goes to the core once a second instead of piece by piece.
   */
  setAttended(attended: boolean): void {
    if (this.attended === attended) return;
    this.attended = attended;
    this.poll.setUnseen(!attended);
    if (!attended) {
      this.heldViewRequests = [];
      return;
    }
    this.takeHeldFrames();
    if (this.queue.length > 0) this.scheduleDrive();
    if (this.sharedRead !== sharedWrites) void this.readShared();
  }

  private attended: boolean;
  private heldFrames: QueuedEvent[] = [];
  private framesTimer: ReturnType<typeof setTimeout> | null = null;

  private takeHeldFrames(): void {
    if (this.framesTimer !== null) clearTimeout(this.framesTimer);
    this.framesTimer = null;
    this.queue.push(...this.heldFrames.splice(0));
  }

  /** `sharedWrites` when this chat read them. */
  private sharedRead = 0;

  /** Another chat may have folded the tasks or changed the context meter since this one read them. */
  private async readShared(): Promise<void> {
    this.sharedRead = sharedWrites;
    const values = await readRecords(SHARED_RECORDS, Date.now()).catch(() => null);
    if (values === null) return;
    const records = SHARED_RECORDS.map((key, index) => ({ key, value: values[index] ?? null }));
    this.enqueue({ type: 'storageBatchLoaded', records });
  }

  /** The app is in the background (`start`'s AppState listener). */
  private appHidden = false;
  /** The screen holding this chat keeps it out of sight (`setShown`). */
  private viewHidden = false;
  /** What the core was last told; a fresh core starts shown. */
  private coreHidden = false;

  /** The sessions changed while nothing shows this chat; its core hears of it when it is shown. */
  private directoryMissed = false;

  /** Gives the core the sessions as they are now, from the page's own copy (`wasm-core/sharedDirectory.ts`). */
  private sendDirectory(): void {
    this.directoryMissed = false;
    this.enqueue({ type: 'sessionDirectoryChanged', sessions: [] }, SHARED_DIRECTORY.event);
  }

  private syncVisibility(): void {
    const hidden = this.appHidden || this.viewHidden;
    if (hidden === this.coreHidden || this.core === null) return;
    this.coreHidden = hidden;
    if (hidden) this.keepPainted();
    this.enqueue({ type: 'visibility', shown: !hidden });
    if (!hidden && this.directoryMissed) this.sendDirectory();
  }

  /**
   * One of the core's pure helpers (`composerReferences`, `referenceMenu`, `composerKeyIntent`,
   * `transcriptMenu`, `sendBlockedToast`), answered synchronously the way desktop's paint calls
   * `nativeChat.<name>`. Returns the parsed answer, or null when the core is not running.
   */
  query(name: ChatCoreQuery, args: readonly unknown[]): unknown {
    const core = this.core;
    if (core === null) return null;
    // The core answers on a later turn: hand back the answer kept for these arguments, or ask now
    // and paint again (`queryRevision`) once it arrives.
    const key = `${name}\u0000${JSON.stringify(args)}`;
    if (this.queryCache.has(key)) {
      const answer = this.queryCache.get(key);
      this.queryCache.delete(key);
      this.queryCache.set(key, answer);
      return answer;
    }
    if (!this.queryInflight.has(key)) {
      this.queryInflight.add(key);
      core
        .query(name, args)
        .catch(() => null)
        .then((answer) => {
          if (this.core !== core) return;
          this.queryInflight.delete(key);
          this.queryCache.set(key, answer);
          while (this.queryCache.size > MAX_CACHED_QUERIES) {
            const oldest = this.queryCache.keys().next().value;
            if (oldest === undefined) break;
            this.queryCache.delete(oldest);
          }
          this.update({ queryRevision: this.state.queryRevision + 1 });
        });
    }
    return null;
  }

  /**
   * Whether `query(name, args)` answers for good now: the core answered (a failed ask is kept as a null answer), or
   * no core runs to answer. False only while a running core still owes the answer.
   */
  queryAnswered(name: ChatCoreQuery, args: readonly unknown[]): boolean {
    if (this.core === null) return true;
    return this.queryCache.has(`${name}\u0000${JSON.stringify(args)}`);
  }

  /** The same helpers, answered once the core has (an action that needs the answer to proceed). */
  async queryAsync(name: ChatCoreQuery, args: readonly unknown[]): Promise<unknown> {
    const core = this.core;
    if (core === null) return null;
    try {
      return await core.query(name, args);
    } catch {
      return null;
    }
  }

  /** The composer text field's own events. */
  readonly composerInput = {
    edited: (text: string, selection?: { start: number; end: number }) => {
      noteAutoReloadEdit();
      this.composer.edited(text, selection);
    },
    selected: (selection: { start: number; end: number }) => this.composer.selected(selection),
    focused: () => this.composer.focused(),
    blurred: () => this.composer.blurred(),
    submit: (mode: SubmitMode, options?: SubmitOptions) =>
      this.held ? false : this.submitCarrying(mode, options),
    /** Send was pressed on a chat that moves first; false when that message is still waiting. */
    holdText: (): boolean => {
      if (this.held) return false;
      this.held = true;
      this.composer.holdText();
      return true;
    },
    /** The chat did not move: its message is the box's text again. */
    letGo: () => {
      this.held = false;
    },
    submitHeld: (build: (held: string) => string, mode: SubmitMode, options?: SubmitOptions) =>
      this.submitHeld(build, mode, options),
    hasDraftToSend: () => this.composer.hasDraftToSend(),
    dismissCompactPrompt: () => this.composer.dismissCompactPrompt(),
    clearCompactPromptGuard: () => this.composer.clearCompactPromptGuard(),
    /** Replaces the whole draft (a picked saved prompt), desktop's `insert_prompt`; `caret` when the caller knows where it belongs (a dictation), the end otherwise. */
    replace: (text: string, caret: number | null = null) => {
      noteAutoReloadEdit();
      this.composer.replace(text, caret, false);
    },
  };

  /**
   * A send whose picture references point at another computer than the session's waits for their
   * copies (`carryAttachments.ts`), then goes with the references rewritten; one with no attachment
   * reference goes at once. A copy that failed keeps the text in the box and says why.
   */
  private submitCarrying(mode: SubmitMode, options?: SubmitOptions): boolean {
    if (this.carryingSend) return false;
    // Send uploads the pictures whose upload failed again; the message waits for them (core `composer/attaching.rs`).
    this.retryFailedPictures();
    const text = this.composer.state.text;
    if (!this.composer.state.ready || !this.carrier.mayCarry(text)) return this.composer.submit(mode, options);
    // Don't wait for a network lookup when the only available copies are on this phone.
    if (findUploadTokens(text).length || this.pictureTarget().offline) return this.composer.submit(mode, options);
    this.carryingSend = true;
    void this.carrier
      .carry(text)
      .then(async ({ text: carried, error }) => {
        if (this.disposed) return;
        // Words typed while the copies ran keep their place; the references still move.
        const current = this.composer.state.text;
        const next = current === text ? carried : await this.carrier.retarget(current);
        if (next !== current) this.composer.replace(next, null, false);
        if (error !== null) {
          this.view({ kind: 'toast', level: 'error', title: "Picture wasn't copied", message: error });
          return;
        }
        this.composer.submit(mode, options);
      })
      // A look that broke on its own still sends the message as it was.
      .catch(() => {
        if (!this.disposed) this.composer.submit(mode, options);
      })
      .finally(() => {
        this.carryingSend = false;
      });
    return false;
  }

  /**
   * Sends the text as it was at Send (`ComposerModel.holdText`), made into a prompt by `build`, once its chat has
   * moved; what was typed after it is the box's next text. A picture added after it lands first, or this message would
   * take it along.
   *
   * CDXC:Drafts 2026-12-26 WHY: it waits for the moved chat's new core to have its draft read: a message handed over before that was dropped without a word when the next text followed it. The prompt is made only then, so a picture that landed during the move is in it. The box changes in one step at the end, so nothing typed meanwhile goes out with the message.
   */
  private async submitHeld(build: (held: string) => string, mode: SubmitMode, options?: SubmitOptions): Promise<void> {
    try {
      await this.sendHeld(build, mode, options);
    } finally {
      this.held = false;
      this.showKeptPlace();
    }
  }

  /** After a Send that stopped (a warning, a picture), the new chat's bar takes the place kept for the message: what it says is what is sent. */
  private showKeptPlace(): void {
    const mode = this.held ? undefined : this.composer.keptPlace()?.mode;
    const tray = this.state.document?.worktreeTray;
    if (mode === undefined || !tray?.segments?.some((segment) => segment.mode === mode)) return;
    this.dispatch({ type: 'setDraftWorktree', mode });
  }

  /** A message waits for its chat's move, or is on its way out after it. Another Send would send the text twice. */
  private held = false;

  /** Whether a message still waits for its chat's move, so this chat must not end yet (`closeOnceSettled`). */
  holdingMessage(): boolean {
    return this.held && !this.disposed && this.state.status !== 'failed';
  }

  /** The core has the draft it reads as it starts. */
  private draftRead = false;

  private async sendHeld(build: (held: string) => string, mode: SubmitMode, options?: SubmitOptions): Promise<void> {
    if (options?.worktree) this.composer.startIn(options.worktree);
    const ended = () => this.disposed || this.state.status === 'failed';
    const held = () => this.composer.heldText() ?? '';
    const waits = () =>
      !this.draftRead ||
      this.driving ||
      this.queue.length > 0 ||
      this.composer.takingUploads() ||
      this.composer.uploadsIn(this.composer.typedSince(held()));
    this.retryFailedPictures();
    let sent: string;
    let prompt: string;
    // The first failed copy counts: a second round does not look at that picture again.
    let error: string | null = null;
    do {
      while (!ended() && waits()) await new Promise((resolve) => setTimeout(resolve, HELD_CHECK_MS));
      if (ended()) return;
      sent = held();
      const built = build(sent);
      // Pictures on another computer than the chat's go along, as in `submitCarrying`.
      const carried = this.carrier.mayCarry(built)
        ? await this.carrier.carry(built).catch(() => ({ text: built, error: null }))
        : { text: built, error: null };
      prompt = carried.text;
      error ??= carried.error;
    } while (!ended() && (waits() || sent !== held()));
    if (ended()) return;
    const before = this.composer.state.text;
    const rest = this.composer.typedSince(sent);
    let kept = before;
    if (before.startsWith(sent)) kept = prompt + before.slice(sent.length);
    else if (build(sent) !== sent) kept = `${prompt}\n\n${before}`;
    if (error !== null) {
      if (kept !== before) this.composer.replace(kept, null, false);
      this.view({ kind: 'toast', level: 'error', title: "Picture wasn't copied", message: error });
      return;
    }
    if (before !== prompt) this.composer.replace(prompt, null, false);
    const next = this.composer.submit(mode, options) ? rest : kept;
    if (next !== this.composer.state.text) this.composer.replace(next, null, false);
  }

  /**
   * Files the phone picked (image picker, document picker, camera), pasted, dropped or got from the keyboard: each
   * one's reference goes in at the caret at once as a stand-in (`uploadTokens.ts`, `ComposerModel.placeUploads`),
   * then `attachmentsStarted`, the upload, and the stand-in becomes the reference to the machine path in place.
   * A failed picture's retry (`token`) lands in the stand-in it already has.
   */
  async attachFiles(files: readonly { uri: string; name?: string; token?: number }[]): Promise<void> {
    if (files.length === 0) return;
    // All of them are for the computer as it is paired now, the ones that go up later too.
    const machineId = this.target.machine.id;
    const epoch = pairingEpoch(machineId);
    // Send can move the chat to another computer meanwhile; the files still to go up are then for that one.
    const epochNow = () => {
      const now = this.target.machine.id;
      return now === machineId ? epoch : pairingEpoch(now);
    };
    // A retried picture whose stand-in is no longer in the text (deleted, or the text came back from a failed send
    // without it) gets a new one, as a new picture does.
    const present = new Set(findUploadTokens(this.composer.state.text).map((entry) => entry.token));
    const kept = files.map((file) => (file.token !== undefined && present.has(file.token) ? file.token : undefined));
    const fresh = files.filter((_, index) => kept[index] === undefined);
    const placed = this.composer.placeUploads(fresh.map((file) => file.name ?? fileName(file.uri)));
    // Each file is its own upload, so one that fails stays in the chat box on its own while the others land. A send
    // made before an upload lands takes it by its id (core `composer/attaching.rs`); the ids start before any await,
    // so a Send pressed right after (`retryFailedPictures`) finds them on their way.
    let next = 0;
    const started = files.map((file, index) => {
      const retried = kept[index];
      const token = retried ?? placed[next++];
      if (retried !== undefined) this.composer.retryingUpload(retried);
      const id = this.composer.uploadStarted();
      if (token !== undefined) this.pictures.uploads.set(token, { id, file });
      this.dispatch({ type: 'attachmentsStarted', id });
      return { id, file, token };
    });
    this.uploadsUnderway += started.length;
    for (const { id, file, token } of started) {
      try {
        await this.attachOne(id, file, token, epochNow);
      } finally {
        this.uploadsUnderway -= 1;
      }
    }
  }

  private pictureTarget() {
    const { machine, projectId, sessionId } = this.target;
    const computer = sessionComputer(machine.id, projectId, sessionId);
    return {
      key: this.sessionKey,
      pairing: computer.pairing,
      offline: computer.offline,
      keepsSends: computer.keepsSends,
    };
  }

  private readonly pictures = new PictureQueue(
    () => this.pictureTarget(),
    (message) => this.pictureWarning(message),
  );

  private pictureWarning(message: string): void {
    this.view({ kind: 'toast', level: 'error', title: 'Pictures are waiting', message });
  }

  private async uploadKeptPictures(fields: Record<string, unknown>): Promise<void> {
    const { machine } = this.target;
    const key = this.sessionKey;
    const epoch = pairingEpoch(machine.id);
    const current = () => !this.disposed && key === this.sessionKey && samePairing(machine.id, epoch);
    this.uploadsUnderway += 1;
    try {
      await this.pictures.upload(
        fields,
        async (file) => {
          if (!current()) throw new Error('Chat changed');
          const [path] = await this.uploadLocalFiles([file], { origin: 'chat box' }, epoch);
          if (!path || !current()) throw new Error('Upload interrupted');
          return path;
        },
        (action) => {
          if (current()) this.dispatch(action);
        },
      );
    } finally {
      this.uploadsUnderway -= 1;
    }
  }

  /** The chat box's files still on their way to the computer (`attachFiles`). */
  private uploadsUnderway = 0;

  /** Whether a file of the chat box is still going up, so this chat must not end yet (`closeOnceSettled`). */
  uploading(): boolean {
    return this.uploadsUnderway > 0 && !this.disposed && this.state.status !== 'failed';
  }

  /** Whether what an upload that ended left to do is still under way: the draft's save, or the message that waited. */
  settlingUpload(): boolean {
    if (this.disposed || this.core === null) return false;
    const { pendingSend, heldSend } = this.composer.state;
    const busy = this.queue.length > 0 || this.driving || this.driveScheduled || this.carryingSend;
    return busy || pendingSend || heldSend !== null || (this.state.document?.unsending?.length ?? 0) > 0;
  }

  /**
   * Mark up's Save: `file` takes the place of the chat box's picture `reference` (its whole `[label](path)`), and goes
   * in at the caret when that picture has left the chat box meanwhile. The upload is any attached picture's, so one
   * that fails stays marked failed and Send tries it again.
   */
  replacePicture(reference: string, file: { uri: string; name: string }): Promise<void> {
    const token = this.composer.replaceWithUpload(reference, file.name);
    return this.attachFiles([{ ...file, ...(token !== null ? { token } : {}) }]);
  }

  /**
   * A text paste past the long-paste limit (`longPaste.ts`): the chat box goes back to what it held before the paste,
   * the text is written to a file in the app's cache and goes up as any attached file does (its stand-in where the
   * paste went, then its `[File #N](path)` reference), and the toast offers Keep inline, which puts the text back in
   * place of the reference. `before` is the draft before the paste, which replaced `[start, end)` of it.
   */
  attachLongPaste(text: string, before: string, start: number, end: number): void {
    const draft = before.slice(0, start) + before.slice(end);
    this.composer.replace(draft, start, false);
    let file: File;
    try {
      const folder = new Directory(Paths.cache, LONG_PASTE_FOLDER);
      if (!folder.exists) folder.create({ intermediates: true });
      longPasteCount += 1;
      const own = new Directory(folder, `${Date.now().toString(36)}-${longPasteCount}`);
      own.create();
      file = new File(own, PASTED_TEXT_FILE_NAME);
      file.create();
      // Not `write`, which goes on after it returned: the upload would read a file that is not all there yet.
      file.writeSync(text);
    } catch (error) {
      // The phone could not keep the text to upload it: it goes in as typed text, as before this rule.
      this.composer.replace(before.slice(0, start) + text + before.slice(end), start + text.length, false);
      this.view({
        kind: 'toast',
        level: 'error',
        message: error instanceof Error ? error.message : String(error),
      });
      return;
    }
    const spacing = referenceSpacing(draft, start);
    const uri = file.uri;
    const tokensBefore = new Set(findUploadTokens(this.composer.state.text).map((entry) => entry.token));
    void this.attachFiles([{ uri, name: PASTED_TEXT_FILE_NAME }]).finally(() => {
      // The copy is only for the upload: once it landed (or the send took it) it goes. One that failed stays, for
      // Send's retry.
      if (!this.composer.state.failedPictures.some((picture) => picture.uri === uri)) {
        try {
          file.parentDirectory.delete();
        } catch {
          // The cache is the system's to clear as well.
        }
      }
    });
    const token = findUploadTokens(this.composer.state.text).find((entry) => !tokensBefore.has(entry.token))?.token;
    this.longPaste = { token: token ?? null, path: null, text, ...spacing };
    // The box will hold only the file's reference: Send's key warning still sees what the file holds.
    if (token !== undefined && looksLikeSecret(text)) this.composer.noteSecretReference(uploadPath(token));
    this.view({
      kind: 'toast',
      level: 'success',
      title: LONG_PASTE_TOAST_TITLE,
      message: LONG_PASTE_TOAST_DESCRIPTION,
      durationMs: LONG_PASTE_TOAST_MS,
      action: { label: KEEP_INLINE_LABEL, onPress: () => this.keepPasteInline() },
    });
  }

  /**
   * The long paste toast's Keep inline: the file's reference (or its stand-in, while it is still uploading) becomes
   * the pasted text. Nothing happens once the reference has left the chat box (removed, or sent). A stand-in taken
   * out this way keeps its upload out of the text when it lands (`landUpload`).
   */
  private keepPasteInline(): void {
    const paste = this.longPaste;
    this.longPaste = null;
    if (paste === null) return;
    const path = paste.path ?? (paste.token !== null ? uploadPath(paste.token) : null);
    if (path === null) return;
    const edit = keepInline(this.composer.state.text, { path, text: paste.text, spaced: paste.spaced, trailed: paste.trailed });
    if (edit === null) return;
    this.composer.replace(edit.text, edit.caret, false);
  }

  /**
   * One picked file's upload, tried again once by itself after a short wait (a link that was waking up, a dropped
   * transfer). One that fails twice stays in the chat box, marked failed (`ComposerModel.uploadFailed`); a message
   * that waited for it ends as a refused send does, its words back in the chat box with the error card saying why.
   * CDXC:Clipboard 2026-11-15 DECISION (issue #618, Q3274 A).
   */
  private async attachOne(
    id: number,
    file: { uri: string; name?: string },
    token: number | undefined,
    epochNow: () => number,
  ): Promise<void> {
    let failure: unknown = null;
    for (let attempt = 0; attempt < UPLOAD_ATTEMPTS; attempt += 1) {
      if (attempt > 0) {
        await new Promise((resolve) => setTimeout(resolve, UPLOAD_RETRY_DELAY_MS));
        // Paired again since: whether the file goes to that computer too is the user's to say, with Send.
        if (!samePairing(this.target.machine.id, epochNow())) break;
      }
      try {
        // Each failed attempt is one app log entry; one that is tried again says so (`uploadSessionChatLocalFile`).
        const retry = attempt + 1 < UPLOAD_ATTEMPTS ? 'retried' : attempt > 0 ? 'retry' : undefined;
        const paths = await this.uploadLocalFiles([file], { origin: 'chat box', ...(retry ? { retry } : {}) }, epochNow());
        if (this.pictures.finished(token, paths[0])) return;
        if (token === undefined) {
          this.composer.uploadFinished(id, paths.length > 0);
          this.dispatch({ type: 'attachmentsFinished', id, paths });
          return;
        }
        // A send took it: its references go to that message (core `composer/attaching.rs`), the stand-in left with
        // the send. Else the stand-in becomes them where it stands, and the core is told the upload ended with
        // nothing for it to write into the chat box.
        const claimed = this.composer.uploadFinished(id, false);
        if (claimed) this.composer.landUpload(token, []);
        else this.composer.landUpload(token, paths);
        // The long paste's reference now names the file on the computer: Keep inline looks for that.
        if (this.longPaste !== null && this.longPaste.token === token) {
          this.longPaste.path = paths[0] ?? null;
          if (this.longPaste.path !== null && looksLikeSecret(this.longPaste.text))
            this.composer.noteSecretReference(this.longPaste.path);
        }
        // One whose stand-in was deleted before the send took it goes nowhere.
        const dropped = claimed && this.composer.takeDropped(token);
        this.dispatch({ type: 'attachmentsFinished', id, paths: claimed && !dropped ? paths : [] });
        return;
      } catch (error) {
        failure = error;
      }
    }
    if (this.pictures.finished(token)) return;
    const reason = failure instanceof Error && failure.message.trim().length > 0 ? failure.message.trim() : null;
    const claimed = this.composer.uploadFinished(id, false);
    if (claimed && token !== undefined && this.composer.takeDropped(token)) {
      // Deleted before the send took it: nothing to retry and nothing for the message to wait on.
      this.dispatch({ type: 'attachmentsFinished', id, paths: [] });
      return;
    }
    this.composer.uploadFailed({
      uri: file.uri,
      ...(file.name !== undefined ? { name: file.name } : {}),
      ...(token !== undefined ? { token } : {}),
      error: reason ?? '',
    });
    // Unclaimed, the picture's own failed mark says it; a waiting message comes back with the error card.
    this.dispatch({
      type: 'attachmentsFinished',
      id,
      ...(claimed ? { error: pictureFailedMessage(reason) } : {}),
    });
  }

  /** Send: the pictures whose upload failed go up again (Q3274: pressing Send again retries the upload). */
  private retryFailedPictures(): void {
    const failed = this.composer.takeFailedPictures();
    if (failed.length === 0) return;
    void this.attachFiles(
      failed.map((picture) => ({
        uri: picture.uri,
        ...(picture.name !== undefined ? { name: picture.name } : {}),
        ...(picture.token !== undefined ? { token: picture.token } : {}),
      })),
    );
  }

  /** A failed picture's remove button: it leaves the chat box. */
  dropFailedPicture(key: number): void {
    this.composer.takeFailedPictures(key);
  }

  /**
   * Files uploaded to the machine with their paths returned, inserted nowhere: a question form's
   * note box writes the references itself (`QuestionForm.tsx`).
   */
  uploadFiles(files: readonly { uri: string; name?: string }[]): Promise<string[]> {
    return this.uploadLocalFiles(files, undefined, pairingEpoch(this.target.machine.id));
  }

  // ---- the drive loop ----------------------------------------------------------------------------

  private enqueue(event: ChatCoreEvent, rawEventJson?: string): void {
    if (this.disposed || this.state.status === 'failed') return;
    const queued = rawEventJson === undefined ? { event } : { event, rawEventJson };
    if (event.type === 'frame' && !this.attended && this.liveReadArrived) {
      this.heldFrames.push(queued);
      this.framesTimer ??= setTimeout(() => {
        this.takeHeldFrames();
        this.scheduleDrive();
      }, UNATTENDED_FRAMES_MS);
      return;
    }
    // Everything reaches the core in the order in which it came.
    this.takeHeldFrames();
    this.queue.push(queued);
    this.somethingCame?.();
    this.scheduleDrive();
  }

  /**
   * Coalesces synchronous bursts of `enqueue()` calls (such as `start()`'s five initial events) into
   * one `handleBatch` bridge call and one `frameAt` round-trip.
   */
  private scheduleDrive(): void {
    if (this.driving || this.driveScheduled || this.core === null || this.disposed) return;
    this.driveScheduled = true;
    queueMicrotask(() => {
      this.driveScheduled = false;
      void this.drive();
    });
  }

  /** Wakes `sendAlong`: an event was queued, or a read of the opening is here. */
  private somethingCame: (() => void) | null = null;

  /**
   * Until `trip` is answered, sends what comes meanwhile without waiting for that answer, as `trips` behind it. Only
   * while the chat opens: what the phone kept (all three reads together), then what the computer says.
   *
   * CDXC:SessionChat 2026-12-31 WHY: the page has its first answer after 0.1 s, but Android's main thread, which carries it,
   * draws the chat's new screen first: 0.5 to 0.8 s on an emulator. Sent only then, the next message waited just as long
   * again. The user's own message is never in here: it waits for the chat to be idle (`sendHeld`).
   */
  private async sendAlong(core: ChatCoreBackend, trip: Trip, trips: Trip[]): Promise<void> {
    let answered = false;
    void trip.settled.then(() => {
      answered = true;
      this.somethingCame?.();
    });
    while (!answered && !this.liveReadArrived && trips.length < MAX_TRIPS_ALONG && this.core === core && !this.disposed) {
      const { boot, snapshot, records } = this.readAhead;
      const goes =
        this.prefetchedBoot === null
          ? this.queue.some(({ event }) => this.liveEvents.has(event))
          : boot !== undefined && snapshot !== undefined && records !== undefined;
      if (goes) {
        const events = this.queue.splice(0);
        trips.push({ events, settled: this.settleRound(core, events, true) });
      } else {
        await new Promise<void>((resolve) => (this.somethingCame = resolve));
      }
    }
    this.somethingCame = null;
  }

  private async drive(): Promise<void> {
    if (this.driving || this.core === null || this.disposed) return;
    this.driving = true;
    try {
      while (this.queue.length > 0 && !this.disposed && this.core !== null) {
        const core: ChatCoreBackend = this.core;
        // While the page starts, everything a chat opens with gathers here and goes to it together.
        const starting = core.starting();
        if (starting !== null) {
          try {
            await starting;
          } catch (error) {
            if (this.core !== core) continue;
            this.queue = [];
            this.coreFailed(error);
            return;
          }
          if (this.core !== core || this.disposed) continue;
        }
        let pending = this.queue.splice(0);
        let rounds = 0;
        /** The last round's frame while it is not shown yet, and whether that round showed one. */
        let frame: ChatFrame | null = null;
        let shown = false;
        /** The messages to the page that are out, in order, and the reads they asked for that the one behind may answer. */
        const trips: Trip[] = [];
        let asked: ChatCoreEffect[] = [];
        let answers: ChatCoreEvent[] = [];
        while ((pending.length > 0 || trips.length > 0) && rounds < MAX_SETTLE_ROUNDS && this.core === core) {
          rounds += 1;
          shown = false;
          // A round's events go to the core together (one message to the page, whose answer has the frame after them);
          // the events are already built, so the effects are performed in the same order as before.
          const trip = trips.shift() ?? { events: pending, settled: this.settleRound(core, pending) };
          if (rounds <= TAKE_ALONG_ROUNDS) await this.sendAlong(core, trip, trips);
          const settled = await trip.settled;
          if (settled === null) return;
          const { handled } = settled;
          frame = settled.frame;
          for (const { event } of trip.events) {
            this.maskHandled(event);
            if (this.liveEvents.has(event)) this.liveReadArrived = true;
          }
          if (this.core !== core) break;
          // Every request the round answered is settled now, before any effect is performed: a
          // stored write can take its time, and a chat that ends meanwhile ends the requests it
          // still has open.
          for (const [index, { event }] of trip.events.entries()) {
            this.dictationAnswered(event, handled[settled.lead + index] ?? []);
          }
          asked = asked.slice(asked.length - settled.left);
          // Nothing behind this one can answer them any more.
          if (trips.length === 0) for (const effect of asked.splice(0)) await this.perform(effect, answers);
          // Shown before the phone's storage takes its time, unless something still to come belongs on screen with it.
          const place = framePlace(handled.flat());
          let performed = 0;
          performing: for (const effects of handled) {
            // If this round asks for both `readComposerBoot` and `readRetainedSnapshot` without an
            // active start prefetch (e.g. a retry), kick off both reads in parallel while preserving
            // exact effect and answer ordering.
            if (
              trips.length === 0 &&
              this.prefetchedBoot === null &&
              this.prefetchedSnapshot === null &&
              effects.some((e) => e.type === 'readComposerBoot') &&
              effects.some((e) => e.type === 'readRetainedSnapshot')
            ) {
              const nowMs = Date.now();
              this.prefetchedBoot = readComposerBoot(this.sessionKey, nowMs).catch(() => null);
              this.prefetchedSnapshot = readRetainedSnapshot(this.retainedKey, nowMs).catch(() => null);
            }
            for (const effect of effects) {
              // The chat ended while an earlier effect was performed: nothing further of the
              // round is applied or stored. Its core was replaced under this chat: nothing the
              // round still says reaches the chat, and what it decided to store is stored
              // (`STORING_EFFECTS`).
              if (this.disposed) break performing;
              if (performed === place && frame !== null && this.core === core) {
                this.showFrame(frame);
                frame = null;
                shown = true;
              }
              performed += 1;
              if (this.core !== core && !STORING_EFFECTS.has(effect.type)) continue;
              if (trips.length > 0 && isRead(effect)) asked.push(effect);
              else await this.perform(effect, answers);
            }
          }
          if (this.core !== core || this.disposed) break;
          if (frame !== null) this.showFrame(frame);
          shown ||= frame !== null;
          pending = trips.length > 0 ? [] : answers.map((event) => ({ event }));
          if (trips.length > 0) continue;
          answers = [];
          // A chat that opens takes along what came meanwhile (the computer's messages), which would need a trip of its own.
          if (pending.length > 0 && !this.liveReadArrived && rounds <= TAKE_ALONG_ROUNDS) {
            pending.push(...this.queue.splice(0));
          }
        }
        if (this.core !== core) continue;
        if (pending.length > 0) {
          this.state.stats.settleRoundsExhausted += 1;
          // Left unsettled: a chat box that kept changing never took these words.
          for (const entry of pending) this.endDictationRequest(dictationRequest(entry.event));
        }
        // The rounds ran out with a read still open, so the last one made no frame.
        if (!shown) await this.publish(core);
      }
    } finally {
      this.driving = false;
      // A rebuilt core (`restartCore`) queued its start while this loop was finishing the old one.
      if (this.queue.length > 0 && this.core !== null && !this.disposed) this.scheduleDrive();
    }
  }

  /**
   * One settle round through the core, and the frame after it (null while a read is open); null when the chat stopped
   * (failed, or rebuilt meanwhile). The effects of `events` come first, one list each; rounds the page settled follow.
   */
  private async settleRound(
    core: ChatCoreBackend,
    events: readonly QueuedEvent[],
    along = false,
  ): Promise<Settled | null> {
    let handled: HandledEvent[];
    let frame: ChatFrame | null;
    let lead: number;
    let left: number;
    try {
      const context = coreContext();
      const stored = this.takeStored(events, along);
      ({ handled, frame, lead, left } = await core.settle(
        events.map((entry) => entry.rawEventJson ?? JSON.stringify(entry.event)),
        JSON.stringify(context),
        stored,
        this.lastRevision,
        context.nowMs,
        along,
      ));
    } catch (error) {
      if (this.core !== core) return null;
      this.coreFailed(error);
      return null;
    }
    if (this.core !== core) return null;
    markSessionOpen(this.openTraceKey, 'coreAnswer');
    const out: ChatCoreEffect[][] = [];
    for (const answer of handled) {
      if (answer.ok) {
        this.state.stats.eventsHandled += 1;
        out.push(answer.effects);
        continue;
      }
      // A malformed event is the host's own bug; the chat keeps running. Anything else (a panic
      // inside the core) disables this one chat, as desktop's worker does.
      if (answer.error.code === 'badEvent' || answer.error.code === 'badContext') {
        console.warn(`[rust-chat] the core refused an event (${answer.error.code})`);
        out.push([]);
        continue;
      }
      // The chat core's page went away: `restartCore` rebuilds this chat.
      if (answer.error.code === 'lost') return null;
      this.coreFailed(answer.error);
      return null;
    }
    return { handled: out, frame, lead, left };
  }

  /** Reloads a failed chat engine and starts this chat over in place. */
  retryCore(): void {
    if (this.disposed || this.state.status !== 'failed') return;
    retryChatCoreBackend();
    this.teardownCore();
    this.lastRevision = null;
    this.retainedTranscriptLoaded = false;
    this.liveReadArrived = false;
    this.update({
      status: 'starting',
      error: null,
      errorDetail: null,
      errorRestartApp: false,
      items: [],
      subagentItems: [],
      minimap: [],
      rowDetails: {},
    });
    this.start();
  }

  private coreFailed(error: unknown): void {
    const code = error instanceof ChatCoreError ? error.code : 'unknown';
    if (code === 'lost') return;
    console.warn(`[rust-chat] the core failed (${code})`);
    // CDXC:SessionChat 2026-11-02 WHY: issue #393. The chat named no reason, so a page that could
    // never load looked like any slow start; the bridge's reason (the WebView's error, the path it
    // tried) now shows in the chat itself.
    // A page the app could not copy into its documents folder (wasm-core/pageFile.ts) asks for an
    // app restart instead.
    const unavailable = code === 'unavailable' || code === PAGE_COPY_FAILED_CODE;
    const detail = unavailable && error instanceof ChatCoreError ? error.message.trim() || null : null;
    const restartApp = code === PAGE_COPY_FAILED_CODE;
    this.fail(
      unavailable ? coreUnavailableMessage(detail, { restartApp }) : CORE_FAILURE_MESSAGE,
      { detail, restartApp },
    );
  }

  /** What the core hears of the boot read, which fills the chat box here. */
  private bootAnswers(read: ComposerBootRead | null): ChatCoreEvent[] {
    if (read === null) return [{ type: 'composerBootFailed', error: BOOT_READ_FAILURE }];
    addComputerSettings(read, this.target.machine.id);
    try {
      const version = (read.entry.version ?? {}) as { draftId?: string; revision?: number };
      if (this.pictures.boot(read.entry.text, version, (token) => this.composer.reserveUploadTokens(token))) {
        read = { ...read, entry: { ...read.entry, submitted: true } };
      }
    } catch {
      this.pictureWarning("Couldn't read the saved pictures. Open the chat again to retry.");
    }
    this.composer.init(read, this.target.sessionId, leftPictures.get(this.retainedKey));
    this.draftRead = true;
    markSessionOpen(this.openTraceKey, 'bootRead');
    const answers: ChatCoreEvent[] = [{ type: 'composerBootRead', read }];
    // The boot read clears the core's title, and a retried read comes after `setTitle` already
    // pushed it, so the known title goes back in behind every read.
    if (this.title !== null) {
      const broadcastMode = isBroadcastModeOn();
      answers.push({
        type: 'settingsChanged',
        settings: { hideAccountEmails: broadcastMode, screenshotMode: broadcastMode, title: this.title },
      });
    }
    return answers;
  }

  private snapshotAnswer(value: string | null): ChatCoreEvent {
    this.retainedTranscriptLoaded = value !== null;
    return { type: 'retainedSnapshotLoaded', value };
  }

  /**
   * What the core may ask for on the way and is here already (`StoredAnswers`). The two reads of an opening go along with
   * its `start` or right behind it (`sendAlong`): later the core asks for them through `perform`. The records go along until the chat is live, and
   * one that was written meanwhile is read again (`perform`).
   */
  private takeStored(events: readonly QueuedEvent[], along: boolean): StoredAnswers {
    const { boot, snapshot, records } = this.readAhead;
    const stored: StoredAnswers = records === undefined || this.liveReadArrived ? {} : { records };
    if (!along && !events.some(({ event }) => event.type === 'start')) return stored;
    if (boot !== undefined && this.prefetchedBoot !== null) {
      this.prefetchedBoot = null;
      stored.readComposerBoot = this.bootAnswers(boot).map((event) => JSON.stringify(event));
    }
    if (snapshot !== undefined && this.prefetchedSnapshot !== null) {
      this.prefetchedSnapshot = null;
      stored.readRetainedSnapshot = [JSON.stringify(this.snapshotAnswer(snapshot))];
    }
    return stored;
  }

  // ---- effects -----------------------------------------------------------------------------------

  private async perform(effect: ChatCoreEffect, answers: ChatCoreEvent[]): Promise<void> {
    const stats = this.state.stats;
    stats.effects[effect.type] = (stats.effects[effect.type] ?? 0) + 1;
    const nowMs = Date.now();
    switch (effect.type) {
      case 'sendRpc':
        this.sendRpc(effect.requestId, effect.method, effect.params, answers);
        return;
      case 'subscribe': {
        // A page's box shares the chat's one live read with nobody (`ChatMachineLink.follow` keeps one listener a
        // chat): the core's own read of the chat brings its agent and its lists, and no transcript shows here.
        if (this.target.pageBox === undefined) this.poll.start(effect.limit);
        const catalog = chatMachineLink(this.target.machine).currentModelCatalog();
        if (effect.catalog && catalog !== null) answers.push({ type: 'modelCatalogChanged', catalog });
        return;
      }
      case 'unsubscribe':
        this.poll.stop();
        return;
      case 'reconnect':
        if (this.target.pageBox === undefined) this.poll.restart();
        return;
      case 'readStorage':
        answers.push({ type: 'storageLoaded', key: effect.key, value: await this.read(effect.key, nowMs) });
        return;
      case 'readStorageBatch': {
        const records: { key: ChatStorageKey; value: string | null }[] = [];
        for (const key of effect.keys) records.push({ key, value: await this.read(key, nowMs) });
        answers.push({ type: 'storageBatchLoaded', records });
        return;
      }
      case 'writeStorage':
        delete this.readAhead.records?.[recordName(effect.key)];
        answers.push({
          type: 'storageWritten',
          key: effect.key,
          error: await this.write(effect.key, effect.value, nowMs),
        });
        return;
      case 'writeStorageBatch': {
        let error: string | null = null;
        for (const write of effect.writes) {
          delete this.readAhead.records?.[recordName(write.key)];
          const refused = await this.write(write.key, write.value, nowMs);
          error ??= refused;
        }
        answers.push({ type: 'storageBatchWritten', keys: effect.writes.map((write) => write.key), error });
        return;
      }
      case 'flushStorage':
        // Every AsyncStorage write has already landed when it resolves; what is left to wait for
        // is the draft outbox, which the retry ladder drains without holding the send.
        this.scheduleDraftRetry(0);
        answers.push({ type: 'storageWritten', key: { store: effect.store, suffix: '' }, error: null });
        return;
      case 'readComposerBoot': {
        const prefetched = this.prefetchedBoot;
        this.prefetchedBoot = null;
        answers.push(...this.bootAnswers(await (prefetched ?? readComposerBoot(this.sessionKey, nowMs))));
        return;
      }
      case 'readRetainedSnapshot': {
        const prefetched = this.prefetchedSnapshot;
        this.prefetchedSnapshot = null;
        const value = await (prefetched ?? readRetainedSnapshot(this.retainedKey, nowMs).catch(() => null));
        answers.push(this.snapshotAnswer(value));
        return;
      }
      case 'writeRetainedSnapshot':
        if (chatsForgotten(this.target.machine.id)) return;
        await writeRetainedSnapshot(this.retainedKey, effect.value, nowMs).catch(() => {
          stats.storageRefused += 1;
        });
        return;
      case 'updatePresentation':
        presentationCache.set(this.retainedKey, effect.state);
        return;
      case 'recordDeliveries':
        await recordDeliveries(effect.deliveries, nowMs).catch(() => {
          stats.storageRefused += 1;
        });
        return;
      case 'setTimer':
        this.arm(effect.delayMs);
        return;
      case 'setComposerText':
        this.composer.replace(effect.content, effect.caret, effect.fromHistory);
        return;
      case 'clearComposerIfUnchanged':
        this.composer.clearIfUnchanged(effect.text);
        return;
      case 'swapComposerText':
        this.composer.swap(effect.expected, effect.content);
        return;
      case 'restoreReturnedPrompt':
        this.composer.returnedPrompt(effect.text);
        return;
      case 'open':
        this.view({ kind: 'open', target: effect.target });
        return;
      case 'copy':
        this.view({ kind: 'copy', text: effect.text });
        return;
      case 'toast':
        this.view({ kind: 'toast', level: effect.level, message: effect.message });
        return;
      case 'markdownSaved':
        this.view({ kind: 'markdownSaved', path: effect.path });
        return;
      case 'hostAction':
        this.hostAction(effect.action, effect.params, answers);
        return;
      case 'speak':
        readAloudSpeak(this.retainedKey, effect.id, effect.segments);
        return;
      case 'stopSpeaking':
        readAloudStopSpeaking(this.retainedKey, effect.id);
        return;
      case 'setReadAloudAuto':
        readAloudSetAuto(this.retainedKey, effect.on);
        return;
      case 'unknown':
        this.unknownEffect(effect.name);
        return;
      default:
        this.unknownEffect((effect as { type?: unknown }).type);
    }
  }

  private unknownEffect(name: unknown): void {
    this.state.stats.unknownEffects += 1;
    const label = typeof name === 'string' ? name : 'unnamed';
    if (this.unknownEffectNames.has(label)) return;
    this.unknownEffectNames.add(label);
    console.warn(`[rust-chat] effect with no phone arm: ${label}`);
  }

  /**
   * Where one `hostAction` goes, mirroring `gx_chat/effects.rs` (`host_action`, `dispatched`) and
   * the view arms of `native_chat/state.rs`.
   */
  private hostAction(action: string, params: unknown, answers: ChatCoreEvent[]): void {
    const fields = (typeof params === 'object' && params !== null ? params : {}) as Record<string, unknown>;
    switch (action) {
      // A gesture the core asked to have replayed at itself.
      case 'selectOption':
        answers.push({ type: 'action', action: fields as UserAction });
        return;
      // Deliberately nothing: desktop's view already sends instead (`SWALLOWED_HOST_ACTIONS`).
      case 'suggestionSend':
        return;
      // The offline-computer card: a message got no answer for 10 s, or its Retry (`computer.ts`).
      case 'pictureQueueRefused':
        try {
          this.pictures.refused(fields.sendRequestId);
        } catch {
          this.pictureWarning("Couldn't update this picture on the phone. Check free space before trying again.");
        }
        this.composer.failed(typeof fields.text === 'string' ? fields.text : '');
        return;
      case 'pictureQueueReady':
        try {
          for (const queued of this.pictures.recover(Array.isArray(fields.ids) ? fields.ids : [])) {
            answers.push({ type: 'action', action: queued });
          }
        } catch {
          this.pictureWarning("Couldn't read the saved pictures. Open the chat again to retry.");
        }
        return;
      case 'uploadKeptPictures':
        void this.uploadKeptPictures(fields);
        return;
      case 'checkComputer':
        void checkComputer(this.target.machine);
        return;
      // Stop on a message that waits for a connection.
      case 'giveUpSend':
        giveUpSend(this.target.machine.id, fields);
        return;
      case 'reconnectComputer': {
        if (this.target.pageBox === undefined) this.poll.restart();
        // The card's Retry rebuilds the link (forward, connection check, handshake) before it checks again, so a
        // forward that died under the chat is not what the check finds.
        const machine = this.target.machine;
        void chatMachineLink(machine)
          .gxserverLink({ repair: true })
          .catch(() => null)
          .then(() => checkComputer(machine));
        return;
      }
      // What only the user may allow (gx-chat-core `extras/owner_asks.rs`), answered in the chat's Inbox.
      case 'answerOwnerAsk':
        void answerOwnerAsk(this.target.machine, fields).then((settled) =>
          this.enqueue({ type: 'action', action: { type: 'ownerAskSettled', ...settled } }),
        );
        return;
      // "In all chats" on an approval card: the core sends its request once the computer was raised.
      case 'skipPermissionsOnThisComputer': {
        const id = typeof fields.id === 'string' ? fields.id : '';
        void skipPermissionsEverywhere(this.target.machine, () => asksToSkipEverywhere(this.state.document, id))
          .catch((failure: unknown) => (failure instanceof Error ? failure.message : String(failure)))
          .then((message) =>
            this.enqueue({
              type: 'action',
              action:
                message === null
                  ? { type: 'stopAsking', op: 'raised', id }
                  : { type: 'stopAsking', op: 'notRaised', id, message },
            }),
          );
        return;
      }
      case 'attachmentReferences':
        this.composer.insertAttachments(fields.paths);
        return;
      // A page card's picture; the card reads it from its own store (`pageThumbnails.ts`).
      case 'pageThumbnail': {
        const pageId = typeof fields.pageId === 'string' ? fields.pageId.toLowerCase() : '';
        const meta = pageId.length > 0 ? this.pageThumbnailRpcMeta.get(pageId) : undefined;
        if (meta !== undefined) this.pageThumbnailRpcMeta.delete(pageId);
        if (
          meta !== undefined &&
          (fields.theme === undefined || fields.transparent === undefined || fields.format === undefined)
        ) {
          receivePageThumbnail({
            ...fields,
            ...(fields.theme === undefined && meta.theme !== null ? { theme: meta.theme } : {}),
            ...(fields.transparent === undefined ? { transparent: meta.transparent } : {}),
            ...(fields.format === undefined ? { format: meta.format } : {}),
          });
        } else {
          receivePageThumbnail(fields);
        }
        return;
      }
      case 'chatImage': {
        const path = typeof fields.path === 'string' ? fields.path : '';
        const image = fields.image as { base64Data?: unknown; mediaType?: unknown } | undefined;
        const loaded =
          image !== undefined && typeof image.base64Data === 'string'
            ? ({
                status: 'loaded',
                base64Data: image.base64Data,
                mediaType: typeof image.mediaType === 'string' ? image.mediaType : 'image/png',
              } as const)
            : ({
                status: 'failed',
                error: typeof fields.error === 'string' ? fields.error : '',
                reason: typeof fields.reason === 'string' && fields.reason.length > 0 ? fields.reason : 'unreadable',
              } as const);
        this.update({ images: { ...this.state.images, [path]: loaded } });
        return;
      }
      case 'draftSubmitted': {
        // `adopt_park_answer`: every send adopts a fresh revision; a handoff carries what the park
        // minted, which is the host's.
        const method = typeof fields.method === 'string' ? fields.method : 'send';
        const adopted: Record<string, unknown> = { ...fields, nextVersion: nextDraftVersion() };
        if (method === 'handoff' && this.parked !== null) {
          adopted.handoffId = this.parked.handoffId;
          adopted.content = this.parked.content;
          adopted.draftVersion = this.parked.draftVersion;
          this.parked = null;
        }
        this.composer.submitted(method, adopted);
        return;
      }
      case 'submissionFailed':
        this.composer.failed(typeof fields.text === 'string' ? fields.text : '');
        if (this.target.pageBox !== undefined) this.view({ kind: 'hostAction', action: 'pageChangeFailed', params: {} });
        return;
      case 'draftReceived':
        this.composer.received(fields);
        return;
      case 'dictationInserted':
        this.dictationInserted(params, answers);
        return;
      // Ask-on-Enter compact-before-sending "Don't ask again: Always" (Q4396): persists
      // `offerCompactBeforeSending: false` on this chat's computer so it does not revert.
      case 'disableOfferCompactBeforeSending':
        void chatMachineLink(this.target.machine)
          .rpc(
            'dispatchRendererCommand',
            {
              action: 'updateSettingsPatch',
              payload: {
                patch: { offerCompactBeforeSending: false },
                source: 'chat:compactBeforeSend',
              },
            },
            15_000,
          )
          .catch(() => undefined);
        return;
      // The compact card's pick, kept app-wide on this chat's computer for the card's countdown
      // (CDXC:SessionChat 2026-12-22 at `PICKED_COMPACT` in
      // packages/gx-chat-core/src/composer/compact_prompt.rs). A computer with an older Ghostex does
      // not give a picked Compact back, and the countdown there sends.
      case 'rememberCompactBeforeSendingChoice': {
        const choice = fields.choice;
        if (choice !== 'compact-picked' && choice !== 'send') return;
        void chatMachineLink(this.target.machine)
          .rpc(
            'dispatchRendererCommand',
            {
              action: 'updateSettingsPatch',
              payload: {
                patch: { compactBeforeSendingChoice: choice },
                source: 'chat:compactBeforeSend',
              },
            },
            15_000,
          )
          .catch(() => undefined);
        return;
      }
      default:
        this.view({ kind: 'hostAction', action, params });
    }
  }

  /**
   * `insertDictation` from the screen (`useDictation.ts`): the request for the core to type a
   * recording's words. The chat box's text is this host's, so the request carries the field as it
   * is now. A recording has one request at a time, on the whole phone (`wordsAsked`), and this
   * chat ends the ones it makes: with the words in a draft (`dictationAnswered`,
   * `dictationInserted`), or without (`endDictationRequest`).
   */
  private dictate(action: UserAction & { type: 'insertDictation' }): void {
    const { id } = action;
    if (id !== undefined) {
      if (this.disposed || this.state.status === 'failed' || !wordsAsked(id)) return;
      this.dictating.set(id, elapsedMs());
      this.watchDictations();
    }
    const now = this.composer.dictationPoint();
    const anchor = this.dictationAnchor;
    this.dictationAnchor = null;
    // The caret or selection the recording started with, while the text is still what it was then;
    // after an edit, where the reader is now.
    const at = anchor !== null && anchor.text === now.text ? anchor : now;
    this.enqueue({ type: 'action', action: { ...action, draft: now.text, start: at.start, end: at.end } });
  }

  /**
   * The core's effects for `event` are back, and none is performed yet. If `event` asked for a
   * recording's words and a form box took them, they are in the box's draft now: the recording is
   * retired here, as the chat box's is when the field shows its words (`dictationInserted`), and
   * not behind the draft's stored write, which comes first among the effects. A request the core
   * did not answer is over.
   */
  private dictationAnswered(event: ChatCoreEvent | undefined, effects: readonly ChatCoreEffect[]): void {
    const id = dictationRequest(event);
    if (id === undefined) return;
    const answer = effects
      .map((effect) =>
        effect.type === 'hostAction' && effect.action === 'dictationInserted' ? dictationInserted(effect.params) : null,
      )
      .find((result) => result?.id === id);
    if (answer === undefined || answer === null) this.endDictationRequest(id);
    else if (answer.box !== null) this.dictationAccepted(id);
  }

  /** Recording `id`'s words are in a draft: this chat's request is over, and the recording is retired. */
  private dictationAccepted(id: string): void {
    if (!this.dictating.delete(id)) return;
    this.watchDictations();
    void forgetRecording(id);
  }

  /** This chat's request for recording `id` is over without its words in a draft: the recording waits again. */
  private endDictationRequest(id: string | undefined): void {
    if (id === undefined || !this.dictating.delete(id)) return;
    this.watchDictations();
    requestEnded(id);
  }

  /** This chat's core is gone (the chat ended, or the core was lost or failed): no request of its can be answered. */
  private endDictationRequests(): void {
    for (const id of [...this.dictating.keys()]) this.endDictationRequest(id);
  }

  /**
   * Gives the requests this chat has open a certain end: with the app in front, the core has
   * `DICTATION_ANSWER_MS` to end the oldest of them, and then its page counts as stopped. A
   * request that joins does not move that moment (it is no sign of the page answering); when the
   * oldest ends, the next one's own time runs. The time stops in the background, where the page
   * is held back with the app, and begins again in front (`resumeDictationWatch`).
   *
   * CDXC:Dictate 2026-11-10 WHY: A page that is up but no longer answers gives no sign, neither an answer nor a loss. A request waited on it for good, its words nowhere and its recording kept out of the row, where the released phone wrote the words into the chat box without the core. Offering the recording again after a wait, as an earlier version did, let a second request type words the first could still commit. So the wait ends the first attempt for certain before anything is offered: the page is declared stopped (`stalled`, the path a crashed page takes), which rejects what it still owes and replaces every chat's core, so that an answer that still came would find no core of this chat to apply to (`drive`), and only then are the requests ended (`teardownCore`) and the recordings offered. The page starts again, so the retry has a core to ask.
   */
  private watchDictations(): void {
    if (this.dictationDeadline !== null) clearTimeout(this.dictationDeadline);
    this.dictationDeadline = null;
    const [oldest] = this.dictating.values();
    if (oldest === undefined || AppState.currentState === 'background') return;
    this.dictationDeadline = setTimeout(
      () => {
        this.dictationDeadline = null;
        this.core?.stalled();
        // Still open when the page was only starting (it has its own wait): they wait anew.
        this.resumeDictationWatch();
      },
      Math.max(0, oldest + DICTATION_ANSWER_MS - elapsedMs()),
    );
  }

  /** The open requests' wait begins now: the app is in front again, or the page is only starting. */
  private resumeDictationWatch(): void {
    const now = elapsedMs();
    for (const id of this.dictating.keys()) this.dictating.set(id, now);
    this.watchDictations();
  }

  /**
   * The core's `dictationInserted`, taken here whether or not a chat box is on screen.
   *
   * A form box's draft has the words when the answer comes (its recording went with
   * `dictationAnswered`), and the box's drawn copies are told (`dictationTarget.ts`). The chat
   * box's text is this host's (`composer`, as the desktop view holds its draft,
   * `dictation_inserted` in native_chat/dictation.rs): it takes the core's text if it still holds
   * what the words were put into, and the recording is retired with that, as the released phone
   * retires it when it writes the words into the chat box; a field that changed meanwhile asks
   * again, as it is now.
   *
   * CDXC:Dictate 2026-11-10 WHY: The chat box's screen took the answer first. Its copy of the draft changes with the next render, so two recordings answered in one moment were both put into the same text, the second over the first, and both were forgotten; and a chat that was closed before the answer never heard that a form's draft had the words, so the recording was offered and typed again. The field's text lives here and changes in this step, and the recording is retired here, so neither depends on what is drawn.
   */
  private dictationInserted(params: unknown, answers: ChatCoreEvent[]): void {
    const result = dictationInserted(params);
    if (result === null) return;
    const { id } = result;
    if (result.box !== null) {
      this.view({ kind: 'hostAction', action: 'dictationInserted', params });
      return;
    }
    // Not this chat's request any more (the recording was dismissed meanwhile): types nothing.
    if (id !== null && !(this.dictating.has(id) && wordsAwaited(id))) {
      this.endDictationRequest(id);
      return;
    }
    const { text, start, end } = this.composer.dictationPoint();
    if (result.supersedes.includes(text)) {
      this.composer.replace(result.content, result.caret, false);
      if (id !== null) this.dictationAccepted(id);
    } else if (result.text !== null) {
      answers.push({
        type: 'action',
        action: {
          type: 'insertDictation',
          text: result.text,
          spacing: result.spacing,
          ...(id === null ? {} : { id }),
          draft: text,
          start,
          end,
        },
      });
    } else if (id !== null) {
      this.endDictationRequest(id);
    }
  }

  // ---- RPC ---------------------------------------------------------------------------------------

  private sendRpc(requestId: number, method: string, params: unknown, answers: ChatCoreEvent[]): void {
    const fields = { ...((typeof params === 'object' && params !== null ? params : {}) as Record<string, unknown>) };
    // The composer's text is the HOST's to answer, not gxserver's (`native_chat/state.rs`, `rpc`).
    if (method === 'readNativeComposer') {
      answers.push({ type: 'rpcSettled', requestId, result: this.composer.state.text, error: null });
      return;
    }
    this.state.stats.rpcsSent += 1;
    if (method === 'importNativeAttachments') {
      const paths = Array.isArray(fields.paths)
        ? fields.paths.filter((path): path is string => typeof path === 'string')
        : [];
      const files = paths.map((uri) => ({ uri }));
      const epoch = pairingEpoch(this.target.machine.id);
      void this.uploadLocalFiles(files, undefined, epoch)
        .then((uploaded): RpcAnswer => ({ result: uploaded, error: null }))
        .catch((error: unknown): RpcAnswer => ({
          error: {
            message: error instanceof Error ? error.message : 'The attachment could not be uploaded.',
            endpoint: '/api/importNativeAttachments',
          },
        }))
        .then((answer) => this.settle(requestId, answer));
      return;
    }
    // Desktop adds the session to every call (`native_chat/state.rs`, `rpc`).
    fields.projectId = this.target.projectId;
    fields.sessionId = this.target.sessionId;
    if (method === 'readSessionChat' && fields.beforeOffset === undefined && fields.subagent === undefined) {
      // The core's own tail reads carry its window; the live poll must never answer smaller.
      if (typeof fields.limit === 'number') this.poll.widen(fields.limit);
    }
    if (method === 'setSessionChatDraft') void this.noteDraftSave(requestId, fields);
    // A message held while the computer is offline waits on another computer (`computer.ts`).
    if (HELD_SEND_METHODS.has(method)) {
      void heldSendRpc(this.target.machine.id, this.retainedKey, method, fields).then((answer) =>
        this.settle(requestId, answer),
      );
      return;
    }
    let thumbnailPageId = '';
    let thumbnailRequestedTheme: PageThumbnailTheme | null = null;
    if (method === 'readVisualPageThumbnail') {
      thumbnailPageId = typeof fields.pageId === 'string' ? fields.pageId.toLowerCase() : '';
      fields.acceptWebp = true;
      if (fields.theme === 'dark' || fields.theme === 'light') {
        thumbnailRequestedTheme = fields.theme;
      } else if (thumbnailPageId.length > 0) {
        const remembered = this.pageThumbnailRequestedTheme.get(thumbnailPageId);
        if (remembered !== undefined) {
          fields.theme = remembered;
          thumbnailRequestedTheme = remembered;
        }
      }
    }
    const liveRead = method === 'readSessionChat' && fields.beforeOffset === undefined && fields.subagent === undefined;
    const ahead = liveRead ? this.takePrefetchedRead(fields) : null;
    const oneRow = liveRead && fields.limit === 1;
    if (oneRow) this.firstFrame.expect();
    if (GO_FIRST.has(method)) this.readGivesWay?.();
    const pending =
      ahead?.answer ??
      (liveRead && !oneRow && this.firstFrame.owed()
        ? this.readAll(fields)
        : sessionChatRpc(this.target.machine, method, fields));
    if (method === 'sendSessionChatMessage') {
      const step = netSpan(this.target.machine.id, 'chat.sendAccepted');
      void pending.then((answer) => step.end(answer.error === null ? 'ok' : 'failed'));
    }
    // An exec long poll starts from this read's fingerprint instead of reading it all again.
    if (liveRead) this.poll.seed(pending);
    if (ahead?.arrived) {
      // Here already: settled in this same round, so the chat is drawn with its messages at once, not empty first.
      const event = this.settled(requestId, ahead.arrived);
      if (ahead.arrived.error === null) this.liveEvents.add(event);
      answers.push(event);
      return;
    }
    void pending.then((answer) => {
      if (
        method === 'readVisualPageThumbnail' &&
        thumbnailPageId.length > 0 &&
        answer.error === null &&
        typeof answer.result === 'object' &&
        answer.result !== null
      ) {
        const result = answer.result as Record<string, unknown>;
        const resolvedTheme: PageThumbnailTheme | null =
          result.theme === 'dark' || result.theme === 'light' ? result.theme : thumbnailRequestedTheme;
        this.pageThumbnailRpcMeta.set(thumbnailPageId, {
          theme: resolvedTheme,
          transparent: result.transparent === true,
          format: result.format === 'webp' ? 'webp' : 'png',
        });
      }
      if (
        answer.error === null &&
        (method === 'sendSessionChatMessage' || method === 'queueSessionChatPrompt') &&
        !isDemoMachine(this.target.machine)
      ) {
        recordOnboardingStep('first_prompt', this.target.machine);
      }
      if (method === 'setSessionChatDraft') this.settleDraftSave(requestId, answer);
      if (oneRow) this.firstFrame.answered(answer.result);
      const event = this.settled(requestId, answer);
      if (liveRead && answer.error === null) {
        this.liveEvents.add(event);
        markSessionAnswer(this.openTraceKey, 'read');
      }
      this.enqueue(event);
    });
  }

  /**
   * The read of all rows, which the core asks for when the chat's first frame isn't there in time. It is held while that
   * frame is still coming in (`firstFrame.ts`), and a message goes ahead of it: what is on its way is waited for, and a
   * message sent later calls the read off, once.
   */
  private async readAll(fields: Record<string, unknown>): Promise<RpcAnswer> {
    const { machine } = this.target;
    const { firstFrame } = this;
    // Not `unreachable`: with the frame there, the core takes this as nothing more to come.
    const came: RpcAnswer = { error: { code: 'frameCame', message: '', endpoint: '/api/readSessionChat' } };
    await firstFrame.hold();
    await writtenOrAfter(machine.id, WRITES_FIRST_MS);
    if (!firstFrame.owed()) return came;
    const off = new AbortController();
    const giveWay = (): void => off.abort();
    this.readGivesWay = giveWay;
    const answer = await sessionChatRpc(machine, 'readSessionChat', fields, undefined, off.signal);
    if (this.readGivesWay === giveWay) this.readGivesWay = null;
    if (!off.signal.aborted || answer.error === null) return answer;
    await writtenOrAfter(machine.id, WRITES_FIRST_MS);
    return firstFrame.owed() ? sessionChatRpc(machine, 'readSessionChat', fields) : came;
  }

  /** The read `start` sent ahead, when it is the one the core asks for. */
  private takePrefetchedRead(fields: Record<string, unknown>): PrefetchedRead | null {
    const ahead = this.prefetchedRead;
    this.prefetchedRead = null;
    return ahead !== null && jsonValuesEqual(ahead.params, fields) ? ahead : null;
  }

  private settle(requestId: number, answer: RpcAnswer): void {
    this.enqueue(this.settled(requestId, answer));
  }

  private settled(requestId: number, answer: RpcAnswer): ChatCoreEvent {
    if (answer.error === null) return { type: 'rpcSettled', requestId, result: answer.result, error: null };
    this.state.stats.rpcsRefused += 1;
    return { type: 'rpcSettled', requestId, error: answer.error };
  }

  private async uploadLocalFiles(
    files: readonly { uri: string; name?: string }[],
    log: { origin: UploadOrigin; retry?: 'retried' | 'retry' } = { origin: 'chat' },
    epoch: number,
  ): Promise<string[]> {
    const uploaded: string[] = [];
    for (const file of files) {
      const name = file.name ?? fileName(file.uri);
      uploaded.push(
        await uploadSessionChatLocalFile(
          this.target.machine,
          file.uri,
          name,
          isImagePath(name) ? 'image' : 'file',
          log,
          epoch,
        ),
      );
    }
    this.carrier.noteOnSessionComputer(uploaded);
    return uploaded;
  }

  // ---- the draft save outbox ---------------------------------------------------------------------

  /** The outbox row goes in BEFORE the call, so a crash in between leaves it to be retried. */
  private async noteDraftSave(requestId: number, params: Record<string, unknown>): Promise<void> {
    const version = (params.draftVersion ?? params.version) as { draftId?: unknown; revision?: unknown } | undefined;
    if (typeof version?.draftId !== 'string' || typeof version.revision !== 'number') return;
    const content =
      typeof params.content === 'string' ? params.content : typeof params.text === 'string' ? params.text : '';
    this.draftSaves.set(requestId, { draftId: version.draftId, revision: version.revision });
    await queueDraftSave(
      {
        ...(typeof params.clientId === 'string' ? { clientId: params.clientId } : {}),
        sessionKey: this.sessionKey,
        content,
        version: { draftId: version.draftId, revision: version.revision },
        updatedAt: Date.now(),
      },
      Date.now(),
    ).catch(() => {
      this.state.stats.storageRefused += 1;
    });
  }

  private settleDraftSave(requestId: number, answer: RpcAnswer): void {
    const version = this.draftSaves.get(requestId);
    this.draftSaves.delete(requestId);
    if (version === undefined) return;
    if (answer.error !== null && !draftRefusedForGood(answer)) {
      this.draftRetryFailures += 1;
      this.scheduleDraftRetry(draftRetryDelayMs(this.draftRetryFailures));
      return;
    }
    this.draftRetryFailures = 0;
    void acknowledgeDraftSaves(this.sessionKey, version, Date.now()).catch(() => {
      this.state.stats.storageRefused += 1;
    });
  }

  private scheduleDraftRetry(delayMs: number): void {
    if (this.disposed) return;
    if (this.draftRetryTimer !== null) clearTimeout(this.draftRetryTimer);
    this.draftRetryTimer = setTimeout(() => {
      this.draftRetryTimer = null;
      void this.drainDraftOutbox();
    }, delayMs);
  }

  /** Delivers the oldest pending save, one at a time, in the order the revisions were typed. */
  private async drainDraftOutbox(): Promise<void> {
    if (this.draftRetryBusy || this.disposed) return;
    this.draftRetryBusy = true;
    try {
      const [draft] = await pendingDraftSaves(this.sessionKey, Date.now());
      if (draft === undefined) return;
      const answer = await sessionChatRpc(this.target.machine, 'setSessionChatDraft', {
        projectId: this.target.projectId,
        sessionId: this.target.sessionId,
        content: draft.content,
        draftVersion: draft.version,
        ...(draft.clientId !== undefined ? { clientId: draft.clientId } : {}),
      });
      if (answer.error !== null && !draftRefusedForGood(answer)) {
        this.draftRetryFailures += 1;
        this.scheduleDraftRetry(draftRetryDelayMs(this.draftRetryFailures));
        return;
      }
      this.draftRetryFailures = 0;
      await acknowledgeDraftSaves(this.sessionKey, draft.version, Date.now());
      this.scheduleDraftRetry(0);
    } catch {
      this.state.stats.storageRefused += 1;
    } finally {
      this.draftRetryBusy = false;
    }
  }

  // ---- storage -----------------------------------------------------------------------------------

  /** One stored read, or the one store that is a query (`composerHistory`). Refusals read as absent. */
  private async read(key: ChatStorageKey, nowMs: number): Promise<string | null> {
    try {
      if (key.store === 'composerHistory') return await composerHistory(nowMs);
      // Read as absent, the messages kept for the computer would be gone with the next one's record.
      if (key.store === 'unsend') return await readRecord(key, nowMs).catch(() => readRecord(key, nowMs));
      return await readRecord(key, nowMs);
    } catch {
      this.state.stats.storageRefused += 1;
      return null;
    }
  }

  /** One stored write, or one of the three draft operations the core names as a store. */
  private async write(key: ChatStorageKey, value: string | null, nowMs: number): Promise<string | null> {
    try {
      switch (key.store) {
        case 'draftSubmitted':
          await draftSubmitted(this.sessionKey, value, nowMs);
          return null;
        case 'draftPark':
          this.parked = await draftPark(this.sessionKey, value, nowMs);
          return null;
        case 'draftReceive':
          // Desktop's arm only writes a recovery checkpoint, which the phone does not keep.
          return null;
        default: {
          const drafts = key.store === 'drafts' ? this.pictures.draftIds(key.suffix) : undefined;
          await writeRecord(key, value, nowMs);
          if (key.suffix === this.sessionKey && this.pictures.tracks(key.suffix)) {
            if (key.store === 'unsend') this.pictures.written(key.suffix, value);
            if (drafts?.size && value) {
              const draft = JSON.parse(value);
              this.pictures.draftWritten(key.suffix, draft.submitted ? '' : (draft.text ?? ''), drafts);
            }
          }
          return null;
        }
      }
    } catch (error) {
      this.state.stats.storageRefused += 1;
      return error instanceof Error ? error.message : 'Chat storage refused the record.';
    }
  }

  // ---- timers, frames, view requests -------------------------------------------------------------

  private arm(delayMs: number | null): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    if (delayMs === null) return;
    this.timer = setTimeout(
      () => {
        this.timer = null;
        this.enqueue({ type: 'tick' });
      },
      Math.max(1, delayMs),
    );
  }

  /** Asks for a frame of its own and shows it. */
  private async publish(core: ChatCoreBackend): Promise<void> {
    // Judged before the frame is asked for: a frame asked for after the core's re-mask is masked with those values.
    const held = this.masksHeld();
    let frame: ChatFrame;
    try {
      frame = await core.frame(this.lastRevision, Date.now());
    } catch (error) {
      if (this.core === core) this.coreFailed(error);
      return;
    }
    if (this.core === core) this.showFrame(frame, held);
  }

  /**
   * Shows whatever a frame changed. Every frame the core made has to come through here, in order: it counts them as
   * shown. A round's own frame is masked as the round's events left the core (`maskHandled`), so `held` is judged now.
   */
  private showFrame(frame: ChatFrame, held = false): void {
    const patch = frame.documentPatch;
    if (patch !== undefined) {
      if (this.sent === null || patch.base !== this.sent.revision) {
        // It can't be put together any more. A frame that got lost took rows with it too, so the chat starts over.
        console.warn('[rust-chat] a change of the document has nothing to change');
        if (this.core !== null) this.restartCore(this.core);
        return;
      }
      this.sent = { document: patchDocument(this.sent.document, patch), revision: frame.revision };
    } else if (frame.snapshot) {
      this.sent = { document: keeping(this.sent?.document ?? null, frame.snapshot), revision: frame.revision };
    }
    this.lastRevision = frame.revision;
    // Answers that read the core's state may have changed with it; argument-only ones stay.
    for (const key of [...this.queryCache.keys()]) {
      if (!PURE_QUERIES.has(key.slice(0, key.indexOf('\u0000')) as ChatCoreQuery)) this.queryCache.delete(key);
    }
    const next: Partial<RustChatState> = {};
    if (frame.itemsSplice) next.items = applyItemsSplice(this.state.items, frame.itemsSplice);
    if (frame.subagentSplice) next.subagentItems = applyItemsSplice(this.state.subagentItems, frame.subagentSplice);
    if (frame.minimap) next.minimap = frame.minimap;
    if (frame.rowDetails) next.rowDetails = frame.rowDetails;
    if ((frame.snapshot || patch !== undefined) && this.sent !== null) {
      next.document = holdAnswered(this.retainedKey, this.sent.document);
      next.status = 'running';
    }
    // Values that changed while the frame was made hold it too.
    const stale = held || this.masksHeld();
    if (stale !== (this.state.masksStale === true)) next.masksStale = stale;
    if (Object.keys(next).length === 0) return;
    if (this.live(next)) markSessionOpen(this.openTraceKey, 'livePaint');
    else if (this.retainedTranscriptLoaded && (next.items?.length ?? 0) > 0)
      markSessionOpen(this.openTraceKey, 'cachedPaint');
    this.state.stats.framesPublished += 1;
    this.update({ ...next, revision: frame.revision });
    if (next.document) this.showKeptPlace();
  }

  /** Draws the document again after `holdAnsweredApproval`. */
  drawAnswered(): void {
    const { document } = this.state;
    if (document !== null) this.update({ document: holdAnswered(this.retainedKey, document) });
  }

  private update(next: Partial<RustChatState>): void {
    this.state = { ...this.state, ...next, stats: { ...this.state.stats } };
    for (const listener of this.listeners) listener();
  }

  private view(request: ChatViewRequest): void {
    if (this.viewTaker !== null) {
      this.viewTaker(request);
      return;
    }
    if (this.viewListeners.size === 0) {
      if (!this.attended) return;
      if (this.heldViewRequests.length < MAX_HELD_VIEW_REQUESTS) this.heldViewRequests.push(request);
      return;
    }
    for (const listener of this.viewListeners) listener(request);
  }

  /** `report_send_blocked` in `native_chat/send_control.rs`: the core's toast for the reason. */
  private async sendBlockedToast(reason: string): Promise<ChatViewRequest> {
    try {
      const answer = (await this.queryAsync('sendBlockedToast', [reason])) as {
        title?: unknown;
        description?: unknown;
        level?: unknown;
      } | null;
      if (answer !== null && typeof answer.title === 'string') {
        return {
          kind: 'toast',
          level: typeof answer.level === 'string' ? answer.level : 'error',
          title: answer.title,
          message: typeof answer.description === 'string' ? answer.description : '',
        };
      }
    } catch {
      // The reason itself is still worth showing.
    }
    return { kind: 'toast', level: 'error', message: reason };
  }

  /** Exposes the storage key and live draft state so OTA reload can flush any in-flight edit. Rejects on write failure. */
  flushDraftToStorage(): Promise<void> {
    const doc = this.state.document;
    const composer = this.composer.state;
    if (!composer.ready || composer.text.length === 0 || doc?.draftKeptOnDevice === true || looksLikeSecret(composer.text)) {
      return Promise.resolve();
    }
    const nowMs = Date.now();
    const payload = JSON.stringify({
      text: composer.text,
      updatedAt: nowMs,
      version: { draftId: composer.draftId, revision: Math.max(1, composer.revision) },
      submitted: false,
      parked: false,
    });
    return writeRecord({ store: 'drafts', suffix: this.sessionKey }, payload, nowMs);
  }

  private fail(
    message: string,
    { detail = null, restartApp = false }: { detail?: string | null; restartApp?: boolean } = {},
  ): void {
    this.poll.stop();
    if (this.timer !== null) clearTimeout(this.timer);
    this.takeHeldFrames();
    this.queue = [];
    this.unsubscribeCoreLost?.();
    this.unsubscribeCoreLost = null;
    try {
      this.core?.dispose();
    } catch {
      // Already gone.
    }
    this.core = null;
    this.endDictationRequests();
    this.update({ status: 'failed', error: message, errorDetail: detail, errorRestartApp: restartApp });
  }
}

// ---- approvals answered outside the chat ---------------------------------------------------------

/**
 * An approval answered from a widget or the Live Activity, past the chat: the hook's call and command, and the
 * `detectedAt` of the screen's card when the answer went to that one.
 */
export type AnsweredApproval = { toolUseId: string; command: string; noticeDetectedAt: string | null };

/**
 * The last one of each chat, by `retainedKey`, also for a chat that opens later. It lives here because the core holds
 * only the answers it sent itself, and Claude Code's hook approval stands until the allowed command is done: a Deny
 * tapped there would stop that command. It outlasts its card, as the core's own dismissal does, so a frame without the
 * card cannot give the buttons back.
 */
const answeredOutside = new Map<string, AnsweredApproval>();

/**
 * Which of the document's cards is the answered approval, shown or not. No single field tells it from the next one,
 * which must never be held: that can ask the same command; Codex asks for a command and for its network access under
 * one id; and gxserver gives a screen prompt that comes back with the same words within ten minutes its old
 * `detectedAt`. So the screen's card counts only without another call's approval beside it.
 */
function answeredCard(key: string, document: ChatDocument | null): 'notice' | 'prompt' | null {
  const answered = answeredOutside.get(key);
  if (answered === undefined || document === null) return null;
  const { prompt, terminalNotice } = document;
  const command = str(prompt, 'realSummary') || str(prompt, 'summary');
  const same = str(prompt, 'toolUseId') === answered.toolUseId && command === answered.command;
  if (!same && obj(prompt) !== null) return null;
  return str(terminalNotice, 'detectedAt') === answered.noticeDetectedAt ? 'notice' : same ? 'prompt' : null;
}

/**
 * The document with the answered approval's card and its dock row dimmed and held, as the core does for an answer sent
 * in the chat (gx-chat-core `questions/pending_approval.rs`, `extras/dock_approvals.rs`).
 * An answer the core holds itself stays as it is.
 */
function holdAnswered(key: string, document: ChatDocument): ChatDocument {
  const card = answeredCard(key, document);
  if (card === null || document.approvalPending) return document;
  if (card === 'notice' ? !document.noticeVisible : !document.questionCard.visible) return document;
  const held: ChatDocument = { ...document, approvalPending: { label: '', card, sending: 'Sending…' } };
  // The hook's card beside its screen's card, after the computer refused an answer to that one. Not the other way round:
  // `busy` holds the buttons of a notice too, and the one beside the answered hook's card may be the next question.
  if (card === 'notice' && document.questionCard.visible) held.questionCard = { ...document.questionCard, busy: true };
  if (document.approvalInDock === card) {
    const dock = obj(document.workDock);
    const rows = arr(dock?.rows).map((row) => (str(row, 'kind') === 'approval' ? { ...obj(row), busy: true } : row));
    held.workDock = asJson({ ...dock, rows });
    // Catch up draws the row a second time, its answers in a list of their own.
    const catchUp = obj(dock?.catchUp);
    const ask = obj(catchUp?.ask);
    if (str(ask?.row, 'kind') === 'approval' && Array.isArray(ask?.answers)) {
      const answers = arr(ask?.answers).map((answer) => ({ ...obj(answer), busy: true }));
      const heldAsk = { ...ask, row: { ...obj(ask?.row), busy: true }, answers };
      held.workDock = asJson({ ...dock, rows, catchUp: { ...catchUp, ask: heldAsk } });
    }
  }
  return held;
}

/** The computer took an answer to this approval that did not go through the session's chat: its card is held there. */
export function holdAnsweredApproval(
  machineId: string,
  projectId: string,
  sessionId: string,
  answered: AnsweredApproval,
): void {
  const key = hostKey(machineId, projectId, sessionId);
  answeredOutside.set(key, answered);
  hosts.get(key)?.host.drawAnswered();
}

/** The approval last answered outside the chat, and whether the chat, if it is open, shows it still or another one. */
export function answeredApproval(machineId: string, projectId: string, sessionId: string) {
  const key = hostKey(machineId, projectId, sessionId);
  const answered = answeredOutside.get(key);
  if (answered === undefined) return null;
  const document = hosts.get(key)?.host.getState().document ?? null;
  const asks = (obj(document?.prompt) ?? obj(document?.terminalNotice)) !== null;
  const shown = answeredCard(key, document) !== null ? 'answered' : asks ? 'another' : 'nothing';
  return { ...answered, shown: document === null ? 'unknown' : shown };
}

// ---- one host per chat ---------------------------------------------------------------------------

type HostEntry = {
  host: RustChatHost;
  references: number;
  machineId: string;
  pageBox: boolean;
  /** Every screen left it while a file was going up or a message waited: `closeOnceSettled` ends it. */
  closing?: boolean;
  /** Its key in `hosts`; another one once its chat moved (`retargetRustChatHost`). */
  key: string;
  /** Ends the hold of `openRustChatAhead`, while no screen has the chat yet. */
  ahead?: () => void;
  /** How many of `references` are somebody who looks at it, not `readAhead.ts`. */
  seen: number;
  /** When the first of them came. */
  seenAt?: number;
  /** Somebody looked at it at least once. */
  used?: true;
  /** It was made but not started (`later` in `acquireRustChatHost`). */
  waits?: true;
};

const hosts = new Map<string, HostEntry>();
/** The failed pictures each closed chat still had in its chat box, for as long as the app runs. */
const leftPictures = new Map<string, readonly LeftPicture[]>();
const hostStartedListeners = new Set<(machineId: string, host: RustChatHost) => void>();

/** Registers a listener invoked whenever a new `RustChatHost` starts (e.g. to replay in-flight Live page submits). */
export function onRustChatHostStarted(listener: (machineId: string, host: RustChatHost) => void): () => void {
  hostStartedListeners.add(listener);
  return () => {
    hostStartedListeners.delete(listener);
  };
}

/**
 * Why an open chat should block an automatic OTA reload right now, or `null` when safe.
 * Never auto-reloads while ANY unsent composer text exists (`chat-draft`), or during active
 * streaming/working turns, in-flight sends or uploads, failed pictures, secret drafts, open
 * resource/prompt modals, or any inline form or question card with typed answers or picks.
 */
export function busyChatHostReason(): string | null {
  const snapshots = [];
  // One that was left and only runs on counts while something of it is still under way. Nobody typed or answered anything
  // in a chat that was only read ahead, and it starts again after the reload.
  for (const { host, seen, closing, used } of hosts.values()) {
    const underWay = used && (host.uploading() || host.holdingMessage() || host.settlingUpload() || host.finishing());
    if (seen > 0 || closing || underWay) snapshots.push(host.getState());
  }
  return chatHostsBlockReason(snapshots);
}

/** Whether any open chat currently blocks an automatic OTA reload. */
export function hasBusyChatHost(): boolean {
  return busyChatHostReason() !== null;
}

/** Flushes every open chat's live composer draft straight to AsyncStorage before reload. Rejects if ANY write fails. */
export function flushOpenChatDrafts(): Promise<void> {
  const pending: Promise<void>[] = [];
  for (const entry of hosts.values()) pending.push(entry.host.flushDraftToStorage());
  return flushAllStrictly(pending);
}

/** Every open `RustChatHost` currently mounted for `machineId`; a page's "Ask for changes" box is none of them. */
export function openRustChatHostsForMachine(machineId: string): RustChatHost[] {
  const result: RustChatHost[] = [];
  for (const entry of hosts.values()) {
    if (entry.machineId === machineId && !entry.pageBox) result.push(entry.host);
  }
  return result;
}

function hostKey(machineId: string, projectId: string, sessionId: string): string {
  return JSON.stringify([machineId, projectId, sessionId]);
}

function startHost(entry: HostEntry): void {
  entry.waits = undefined;
  entry.host.start();
  for (const listener of entry.pageBox ? [] : hostStartedListeners) {
    try {
      listener(entry.machineId, entry.host);
    } catch {
      // Keep chat startup isolated from listeners.
    }
  }
}

/** Starts a chat that was only made so far (`later` in `acquireRustChatHost`). */
export function startRustChatHost(target: RustChatTarget): void {
  const entry = hosts.get(rustChatKey(target));
  if (entry?.waits) startHost(entry);
}

/**
 * The host for a chat, created and started on first use and shared by every caller until the last
 * one releases it (a dev shadow and the future native screen can hold the same chat at once). The last
 * release disposes it a microtask later (once its uploads and what was just tapped ended, `closeOnceSettled`), unless it was taken
 * again by then: a chat screen that moves to another place in one React commit (the terminal screen's chat into one of the iPhone Duo's panes and
 * back, `src/panes/`) releases its host and takes it again in the same effects pass, and keeps its
 * transcript, its composer and its live read rather than starting over.
 *
 * `later` only makes it: the chat beside the one that opens is drawn from its saved rows (`paintedChat.ts`) and asks
 * for nothing until it is started, by `startRustChatHost` or by whoever takes it without `later`.
 */
export function acquireRustChatHost(
  target: RustChatTarget,
  unseen = false,
  later = false,
): { host: RustChatHost; release: () => void; rest: () => void } {
  const key = rustChatKey(target);
  let entry = hosts.get(key);
  if (entry === undefined) {
    const pageBox = target.pageBox !== undefined;
    entry = { host: new RustChatHost(target, unseen), references: 0, seen: 0, machineId: target.machine.id, pageBox, key };
    hosts.set(key, entry);
    if (later) entry.waits = true;
    else startHost(entry);
  } else if (!later && entry.waits) startHost(entry);
  entry.references += 1;
  if (!unseen) {
    noteChatAttention();
    // It was left, or only read ahead so far: it is looked at from now on.
    if (entry.closing || entry.seen === 0) entry.host.setShown(true);
    entry.host.setAttended(true);
    entry.used = true;
    if (entry.seen === 0) entry.seenAt = Date.now();
    entry.seen += 1;
    if (!entry.pageBox) for (const listener of seenListeners) listener(key);
  }
  entry.ahead?.();
  const held = entry;
  let released = false;
  /** Runs on like a parked chat while nobody looks at it (`WarmChats.tsx`). */
  const rest = (): void => {
    if (held.seen > 0 || held.references === 0) return;
    held.host.setAttended(false);
    held.host.setShown(false);
  };
  return {
    host: held.host,
    rest,
    release: () => {
      if (released) return;
      released = true;
      held.references -= 1;
      if (!unseen) held.seen -= 1;
      queueMicrotask(() => {
        rest();
        if (held.references > 0 || held.closing || hosts.get(held.key) !== held) return;
        if (held.host.uploading() || held.host.holdingMessage() || held.host.finishing()) {
          held.closing = true;
          void closeOnceSettled(held);
          return;
        }
        hosts.delete(held.key);
        held.host.dispose();
      });
    },
  };
}

const seenListeners = new Set<(key: string) => void>();

/** Told each time a screen takes a chat (`rustChatKey`); one that is only read ahead is not. */
export function onRustChatSeen(listener: (key: string) => void): void {
  seenListeners.add(listener);
}

/**
 * The chat's host when it runs already, for a screen's first render; the screen still acquires it to keep it. With
 * `orWaits` also one that was only made so far.
 */
export function runningRustChatHost(target: RustChatTarget, orWaits = false): RustChatHost | null {
  const entry = hosts.get(rustChatKey(target));
  return entry === undefined || entry.closing === true || (entry.waits && !orWaits) ? null : entry.host;
}

/** A chat of a screen that isn't live by then waits for its computer, and holds up nothing else on the phone. */
const OPENING_MS = 10_000;

/**
 * Whether a chat opens now: it shows nothing yet, or somebody looks at it and its first text of the computer is still
 * to come. `but` is the key of a chat that isn't asked about, such as a new one, which has no text to come.
 */
export function anyRustChatOpening(but: string | null = null): boolean {
  return [...hosts].some(([key, { host, seen, seenAt = 0, closing, waits }]) => {
    if (key === but || waits) return false;
    const { status } = host.getState();
    // Left already: nobody waits for it.
    if (closing === true) return false;
    if (status === 'starting') return true;
    return seen > 0 && status !== 'failed' && !host.live() && Date.now() - seenAt < OPENING_MS;
  });
}

/** Longer than a screen takes to mount after a tap; a chat whose screen never came ends then. */
const AHEAD_HOLD_MS = 10_000;

/**
 * Starts a chat at the tap that opens it; its screen takes the host over once it is mounted.
 *
 * CDXC:SessionChat 2026-12-31 WHY: a chat asked for nothing until its screen was mounted (0.2 s on an emulator), and its
 * first question to the page then waited behind Android's main thread, which was busy with that screen. Asked in the
 * tap, the computer and the page answer while the screen is made.
 */
export function openRustChatAhead(target: RustChatTarget): void {
  const key = rustChatKey(target);
  // One that runs already is held too: it may only run ahead (`readAhead.ts`) and end before its screen is there.
  if (target.projectId.length === 0 || target.sessionId.length === 0 || hosts.get(key)?.ahead !== undefined) return;
  const { release } = acquireRustChatHost(target);
  const entry = hosts.get(key);
  if (entry === undefined) return;
  const timer = setTimeout(() => entry.ahead?.(), AHEAD_HOLD_MS);
  entry.ahead = () => {
    clearTimeout(timer);
    entry.ahead = undefined;
    release();
  };
}

/**
 * CDXC:Clipboard 2026-12-24 WHY: a chat left while a photo was going up ended at once, and the photo with it: the draft
 * kept only its stand-in, so the user came back to their words and a picture that was gone. The chat now stays, hidden,
 * until its uploads ended and the draft (or the message that waited for them) is on its way, and a screen that opens it
 * meanwhile gets it back as it is. The times bound a transfer or a send that never answers. A new chat's message that
 * waits for its move (`holdText`) keeps it the same way: left meanwhile, it was not sent.
 */
async function closeOnceSettled(held: HostEntry): Promise<void> {
  const leftAt = Date.now();
  let endedAt: number | null = null;
  while (held.references === 0 && hosts.get(held.key) === held) {
    held.host.setShown(false);
    const now = Date.now();
    if ((held.host.uploading() || held.host.holdingMessage()) && now - leftAt < LEFT_UPLOAD_MAX_MS) {
      endedAt = null;
    } else {
      endedAt ??= now;
      if ((!held.host.settlingUpload() && !held.host.finishing()) || now - endedAt >= LEFT_SETTLE_MAX_MS) {
        hosts.delete(held.key);
        held.host.dispose();
        break;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, LEFT_CHECK_MS));
  }
  held.closing = false;
}

/** Whether somebody holds this chat, or this page's box, open now. */
export function rustChatOpen(target: RustChatTarget): boolean {
  return hosts.has(rustChatKey(target));
}

/**
 * The host of a chat that is open now (a mounted chat screen holds it), or null; unlike
 * {@link acquireRustChatHost} it never starts one. For text another screen adds to that chat's draft (Files'
 * Reference in Session): a host started for that alone would close again before the draft reached the computer.
 */
export function openRustChatHost(machineId: string, projectId: string, sessionId: string): RustChatHost | null {
  return hosts.get(hostKey(machineId, projectId, sessionId))?.host ?? null;
}

/**
 * Moves an active host entry in `hosts` to `to` and rebinds its core in place so switching a
 * draft's `projectId` (or `machine`/`sessionId`) on Send keeps the exact same host mounted with
 * zero teardown flash.
 */
export function retargetRustChatHost(from: RustChatTarget, to: RustChatTarget): RustChatHost | null {
  const oldKey = hostKey(from.machine.id, from.projectId, from.sessionId);
  const newKey = hostKey(to.machine.id, to.projectId, to.sessionId);
  const entry = hosts.get(oldKey);
  if (entry === undefined) return null;
  if (oldKey !== newKey) {
    hosts.delete(oldKey);
    const existing = hosts.get(newKey);
    if (existing !== undefined && existing !== entry) {
      existing.host.dispose();
    }
    entry.machineId = to.machine.id;
    entry.key = newKey;
    hosts.set(newKey, entry);
  }
  entry.host.retarget(to);
  return entry.host;
}
