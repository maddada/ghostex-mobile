/**
 * The phone's warm chat connection to one computer: one `/api/events?stream=sessionChat` socket for
 * every open chat on it, and each chat request as a direct `POST /api/<method>`, both through the
 * SSH port forward to that computer's gxserver. It is the TypeScript twin of
 * `packages/gx-chat-client` (socket, followers, reconnect ladder) plus the desktop chat's
 * `native_chat/rpc.rs` (one call, one envelope); the chat rules stay in gx-chat-core, which folds
 * these frames exactly as it folds the desktop's.
 *
 * CDXC:Mobile 2026-10-08 DECISION:
 * User picked "Phone: one warm connection" from the chat-open report: each chat request was its
 * own SSH exec + login shell + `ghostex` CLI + HTTP call, with only 3 SSH command slots per
 * computer. Hard rule: "pls dont break things for users who set default to terminal at all". So
 * chat traffic (reads, the live stream, sends, prompt answers) rides one socket and plain HTTP over
 * an SSH port forward, which leaves the SSH command slots to
 * inventory and terminals; the terminal attach path is untouched. Old computers keep the exec path
 * (`transport.ts`): the handshake is `ghostex server endpoint` (missing verb or another wire
 * protocol means old) plus the forward's own probe (an sshd that refuses forwarding), decided
 * before any chat request is sent, never by a request failing first.
 *
 * The socket lives in JavaScript rather than in the phone library's Rust (`gx-chat-client` behind
 * UniFFI) because it is transport, not a chat rule: React Native's WebSocket and fetch reach the
 * loopback forward directly, and a Rust socket would need a thread calling back into JS through new
 * Kotlin and Swift event plumbing plus an HTTP client, and a native rebuild for every change.
 * SEE-ALSO: packages/gx-chat-client/src/wire.rs, apps/desktop/src/app/native_chat/rpc.rs,
 * server/src/server/ws.rs (`handle_events`), apps/mobile/app/src/chat/rust/serverEndpoint.ts
 */

import { AppState, Platform, type AppStateStatus } from 'react-native';

import { GhostexNative } from '../../../modules/ghostex-native/src';
import { ensureConnected } from '../../inventory/client';
import type { MachineConnectionTarget } from '../../machines/credentials';
import { machineNameById, savedMachine } from '../../machines/store';
import {
  ENDPOINT_TIMEOUT_MS,
  forgetCachedServerEndpoint,
  GXSERVER_FORWARD_HOST,
  noteServerEndpointIdentity,
  probeServerHealth,
  readServerEndpoint,
  tryFastPathServerEndpoint,
} from './serverEndpoint';
import { lookWhenSilent } from './silentLook';
import { boxForward, boxHandshake, closeBoxForward, type BoxEndpoint } from '../../cloudBoxes/boxLink';
import { cloudBoxEntryOfMachine, homeMachineOf } from '../../cloudBoxes/store';
import { isCloudBoxMachineId, isReachable } from '../../cloudBoxes/types';
import { isDemoMachine } from '../../demo/identity';
import type { ReadCost } from './olderRows';
import type { RpcAnswer } from './transport';
import type { SendOut } from './sendsOut';
import type { ChatRpcProblem } from './core-types';
import {
  beginLinkTransfer,
  lineBroughtAt,
  linkProgressAt,
  linkTransferring,
  noteAsked,
  noteLinkProgress,
  noteOldProgress,
  TRANSFER_SILENCE_MS,
} from '../../remote/linkActivity';
import { answerText } from '../../remote/answerText';
import { onPairingChanged, pairingEpoch, samePairing } from '../../machines/pairingEpoch';
import { onPhonePaired } from '../../machines/phonePaired';
import { FrameInflater } from '../../remote/inflate';
import { logAppEvent } from '../../app/appLog';
import { networkChangesHeard } from '../../app/networkChanges';
import { noteGxserverVersion, readGxserverVersion, routeLabel } from '../../remote/connectionTrace';
import { protectOpeningHandshake } from '../../remote/stallWatch';
import { replacedByPhoneSince } from '../../remote/connection';
import { oldConnectionRuns, readAlsoOverNew } from '../../remote/oldConnection';
import { earlyOutcomes } from '../../remote/earlyConnect';
import { connectionGeneration, isChannelRefusal } from '../../remote/channelBudget';
import {
  aheadOfSsh,
  gxserverPort,
  gxserverPortFailed,
  gxserverPortStands,
  isDirectPort,
} from '../../remote/gxserverPort';
import { netLinkQuery } from '../../netlog/netLink';
import { netEvent, netSpan } from '../../netlog/netlog';

/** `GXSERVER_PROTOCOL_VERSION`: the only wire this client speaks. */
const PROTOCOL_VERSION = 1;
const PROTOCOL_HEADER = 'x-gxserver-protocol-version';
/**
 * A computer that lists this sends deflated socket frames when asked (`encoding=deflate`) and gzips JSON answers to a
 * request carrying `COMPRESS_HEADER` (server/src/server/link_compression.rs); the phone's HTTP stack undoes the gzip.
 */
export const LINK_COMPRESSION_CAPABILITY = 'linkCompression';
export const COMPRESS_HEADER = 'x-gxserver-compress';
/** A computer that lists this skips the model catalog on a socket opened with the revision the phone holds. */
const CATALOG_REVISION_CAPABILITY = 'modelCatalogRevision';
/**
 * CDXC:SessionChat 2026-11-12 DECISION: the user chose "Head and tail plus counts" for long tool outputs (Q2729). A
 * computer that lists this cuts them on a chat socket opened with `toolOutputs=cut` and on reads with `cutToolOutputs`
 * (the core sets that from its start config, `host.ts`), keeping what open rows and card labels show; an opened row
 * reads the whole text back for Copy (gx-chat-core `transcript/output_cut.rs`).
 */
export const TOOL_OUTPUT_CUT_CAPABILITY = 'toolOutputCut';
/** `RECONNECT_DELAYS_MS` in `packages/gx-chat-client/src/wire.rs`; the last step repeats. */
const RECONNECT_DELAYS_MS = [500, 1_000, 2_000];
/** The ladder in the background, for Voice mode's computer only: the SSH reconnect's steps. */
const BACKGROUND_RECONNECT_DELAYS_MS = [2_000, 5_000, 15_000, 30_000];
/** Opens that failed in a row before the endpoint is asked for again (port or token may have moved). */
const FAILED_OPENS_BEFORE_RECHECK = 3;
/** How long an older Ghostex is taken at its word before the handshake runs again (it may update). */
const LEGACY_RECHECK_MS = 10 * 60_000;
/** How long "Ghostex is not answering" is kept before the handshake runs again. */
const UNAVAILABLE_RECHECK_MS = 5_000;
/** A handshake the computer was too busy to answer (out of channels) is asked again this soon. */
const BUSY_RECHECK_MS = 1_500;
/** The socket stays open this long after its last chat closes, so the next chat reuses it. */
const IDLE_CLOSE_MS = 30_000;
/** How long a socket that survived the background has to answer its fresh subscribes. */
const RESUME_ANSWER_MS = 5_000;
/** How long a socket that survived the background is waited for alone before a second one is opened beside it. */
const RIVAL_AFTER_MS = 400;
/** The four chat frame types a chat-only stream carries (`FRAME_TYPES` in `wire.rs`). */
const FRAME_TYPES = new Set(['sessionChatSnapshot', 'sessionChatReplaced', 'sessionChatAppended', 'sessionChatState']);
/** A forward is rebuilt at most this often; failures in between go straight to the exec route. */
const REPAIR_MIN_INTERVAL_MS = 5_000;
/** A watched socket that heard nothing from gxserver this long asks it whether it is still there. */
const QUIET_MS = 2_000;
/** The same once nothing has happened for `ATTENTIVE_MS`: asking every 2 s would keep a phone's radio awake. */
const CALM_QUIET_MS = 10_000;
/** How long the link stays quick to ask after a chat opened, the app came back, the network changed or a touch. */
const ATTENTIVE_MS = 30_000;
/** How long that question (`GET /api/health`) may go unanswered before the chat counts as cut off. */
const PROBE_TIMEOUT_MS = 5_000;
/** How often a watched link looks at how long it has been quiet while the app is in the background. */
const QUIET_CHECK_MS = 2_500;
/** The soonest a watched link looks again. */
const QUIET_CHECK_MIN_MS = 250;
/** A silence check answered slower than this gets its own log line with the time. */
const SLOW_QUIET_ANSWER_MS = 1_000;
/**
 * How long a snapshot the socket asked for may take to arrive before the link counts as idle again.
 * Until then a quiet socket is loading it, not lost (CDXC:RemoteMachines 2026-11-10 in
 * src/remote/linkActivity.ts).
 */
const SNAPSHOT_TRANSFER_MAX_MS = 25_000;
/** Reads whose answer can be large (a page of rows, a picture): the link is busy while they run. */
const HEAVY_READ_METHODS = new Set([
  'readSessionChat',
  'readSessionChatImage',
  'readVisualPageThumbnail',
  'readVisualPageSource',
  'readSessionTerminalTail',
  'readSessionChatReport',
]);
/** The heavy reads that bring a picture or a page, which can be many times larger than a chat. */
const FILE_READ_METHODS = new Set(['readSessionChatImage', 'readVisualPageThumbnail', 'readVisualPageSource']);
/** What the answers of a chat's reads cost (`olderRows.ts`). */
const readCosts = new WeakMap<object, ReadCost>();
export function readAnswerCost({ result }: RpcAnswer): ReadCost | undefined {
  return typeof result === 'object' && result !== null ? readCosts.get(result) : undefined;
}
/** What an answer that came in one piece took for the way there and back, and for the computer's own work, at most. */
const WAY_AND_WORK_MS = 800;
/** Requests that only read, so a lost one may simply be asked again. */
const READ_ONLY_METHODS = new Set([
  'readSessionChat',
  'readSessionChatSkills',
  'readSessionChatFiles',
  'readSessionFilesLinks',
  'readSessionChatSent',
  'readSessionChatImage',
  'readVisualPageThumbnail',
  'readVisualPageSource',
  'readSessionTerminalTail',
  'readSessionChatReport',
  'readSessionAgentNote',
  'readCoordinator',
  'readCoordinatorPlaybook',
  'readCoordinatorGuide',
  'readCoordinatorThreads',
  'sessionForkBranches',
  'agentAccounts',
  'listStashedPrompts',
  'browseProjectDirectories',
  'readSharedSettings',
  'readAutomationState',
  'readPresentationSnapshot',
  'readSessionWhere',
  'readVoiceAgent',
  'listHeldSessionChatSends',
]);

function onlyReads(method: string, params: unknown): boolean {
  if (READ_ONLY_METHODS.has(method)) return true;
  if (method === 'projectPickerPlaces') {
    const record = params as { pin?: unknown; unpin?: unknown } | null;
    return record?.pin === undefined && record?.unpin === undefined;
  }
  if (method === 'coordinatorControlPanel') {
    const op = (params as { op?: unknown } | null)?.op;
    return op === 'read' || op === 'stamp' || op === 'ruleList' || op === 'preview';
  }
  return false;
}

/** Whether a request may change something. One of the Accounts screen's can carry a sign-in code. */
export function mayChange(method: string, params: unknown): boolean {
  return method === 'agentAccounts' || !onlyReads(method, params);
}

/** What the app sends on its own again and again or as the person leaves it. Nothing the person did is in it. */
const ON_ITS_OWN = new Set([
  'computerIcon',
  'computerPhones',
  'boosts',
  'easyConnectAddresses',
  'holdSessionChatGrid',
  'pairedDevices',
]);

/** Whether something the person wrote or did may be in a request: what must not be cut off on its way. */
function theirs(method: string, params: unknown): boolean {
  if (ON_ITS_OWN.has(method) || /^(read|list)[A-Z]/.test(method) || !mayChange(method, params)) return false;
  return method !== 'cloudBoxes' || (params as { action?: unknown } | null)?.action !== 'list';
}

/** How many requests with something of the person in them are not over yet, by computer, and who waits for that. */
const openWrites = new Map<string, number>();
const whenWritten = new Map<string, (() => void)[]>();

/**
 * Resolves once nothing the person wrote or did, a message among them, is on its way to `machineId` any more; null when
 * nothing is. Between a message and the save of its draft before it nothing is open for a moment. What goes to a Cloud Box
 * counts for its own computer too, whose connection carries it.
 */
export function chatWritesEnd(machineId: string): Promise<void> | null {
  if (!openWrites.has(machineId)) return null;
  return new Promise((resolve) => whenWritten.set(machineId, [...(whenWritten.get(machineId) ?? []), resolve]));
}

/** Runs `work`, which carries this request to `machineId`, and counts it for `chatWritesEnd` until it ended. */
export async function whileWriting<T>(
  machineId: string,
  method: string,
  params: unknown,
  work: () => Promise<T>,
): Promise<T> {
  if (!theirs(method, params)) return work();
  const home = cloudBoxEntryOfMachine(machineId)?.homeMachineId;
  const ids = home === undefined ? [machineId] : [machineId, home];
  for (const id of ids) openWrites.set(id, (openWrites.get(id) ?? 0) + 1);
  try {
    return await work();
  } finally {
    for (const id of ids) {
      const left = (openWrites.get(id) ?? 1) - 1;
      if (left > 0) {
        openWrites.set(id, left);
        continue;
      }
      openWrites.delete(id);
      const waiting = whenWritten.get(id) ?? [];
      whenWritten.delete(id);
      for (const resolve of waiting) resolve();
    }
  }
}

/**
 * The sends gxserver delivers at most once per `sendRequestId` (`session_chat_send_requests.rs`), and the request to
 * hold one for another computer: held under the same id it is one message (`connected_computers/held_sends.rs`), and
 * one that was delivered meanwhile is known by its id to the computer it is for.
 */
const LEDGER_SEND_METHODS = new Set([
  'sendSessionChatMessage',
  'queueSessionChatPrompt',
  'answerSessionChatPrompt',
  'holdSessionChatSend',
]);

/**
 * What the user reads when a request never got an answer: one plain sentence naming the computer
 * (`machineName`), never a Java exception.
 */
export function unreachableMessage(computer: string): string {
  return `Couldn't reach Ghostex on ${computer}; try again in a moment.`;
}
function timeoutMessage(computer: string): string {
  return `Ghostex on ${computer} didn't answer in time.`;
}

/**
 * How this computer's chat traffic travels: `socket` (the warm link), `legacy` (an older Ghostex, or
 * an sshd that refuses forwarding: one SSH exec per request), or `unavailable` (the handshake could
 * not finish, usually because Ghostex is not running; requests use exec until it is asked again).
 */
export type ChatRoute = 'socket' | 'legacy' | 'unavailable';

/**
 * `sendLedger`: the daemon advertised `sendRequestLedger`, so a send may be retried under its id.
 * `capabilities`: everything `ghostex server endpoint` listed (`voiceAgent` gates Voice mode).
 */
type Endpoint = {
  port: number;
  /** Loopback port last established for this authenticated gxserver, if using SSH. */
  localPort?: number;
  authToken: string;
  sendLedger: boolean;
  capabilities: readonly string[];
  /** Whether gxserver confirmed an endpoint kept from before; absent for one the computer just gave. */
  confirmed?: Promise<boolean>;
  /** A Cloud Box's gxserver (`cloudbox:` machine): reached through `cloudBoxes/boxLink.ts`, not SSH. */
  box?: BoxEndpoint;
};

/** The phone's loopback forward to a computer's gxserver, for sockets other than the chat's. */
export type GxserverLink = { localPort: number; authToken: string; capabilities: readonly string[] };

/**
 * How one request over the link ended: an answer for the core, or `fallBack` when nothing reached
 * gxserver (or a lost request was safe to repeat) and the exec route should carry it instead.
 */
export type LinkAnswer = { kind: 'answered'; answer: RpcAnswer } | { kind: 'fallBack' };

/** One HTTP attempt: answered, never sent (no forward), or lost after it may have been sent. */
type Attempt = { kind: 'answered'; answer: RpcAnswer } | { kind: 'notSent' } | { kind: 'lost'; timedOut: boolean };

/** Whether a heavy read still waits for its way there, such as the end of a dial, and the connection it went out over. */
type Trip = { waiting: boolean; over: number | null };

/**
 * A socket message's text: a text frame as it is, a binary frame inflated when the socket asked for deflated frames,
 * else null (a frame this socket cannot read, or bytes that do not decode).
 */
export function frameText(data: unknown, inflater: FrameInflater | null): string | null {
  if (typeof data === 'string') return data;
  if (inflater === null || !(data instanceof ArrayBuffer)) return null;
  try {
    return inflater.frame(data);
  } catch {
    return null;
  }
}

function unreachable(endpoint: string, message: string): LinkAnswer {
  return { kind: 'answered', answer: { error: { code: 'unreachable', message, endpoint } } };
}

type LinkState =
  | { kind: 'unknown' }
  | { kind: 'probing'; done: Promise<ChatRoute> }
  | { kind: 'socket'; endpoint: Endpoint }
  | { kind: 'legacy' | 'unavailable'; until: number };

/** React Native's WebSocket constructor, whose third argument the DOM typings do not know. */
type HeaderWebSocket = new (
  url: string,
  protocols: string | string[] | undefined,
  options: { headers: Record<string, string> },
) => WebSocket;

/** A place in a chat's stream, as a read of the chat names it: the frames after it are what came since. */
export type StreamPlace = { epoch: number; seq: number };

/** One conversation the socket follows. */
type Follower = {
  projectId: string;
  sessionId: string;
  limit: number;
  onFrame(frame: Record<string, unknown>, rawJson?: string): void;
  /** The newest frame handed to this chat, which a resubscribe resumes from (`CHAT_RESUME_CAPABILITY`). */
  position?: { serverId: string } & StreamPlace;
  /** Until the first frame is here: where the chat's first read ended, or `waits` while that read is still out. */
  from?: 'waits' | StreamPlace;
};

/**
 * CDXC:SessionChat 2026-11-12 DECISION:
 * The user chose to resume a chat from where it was after a reconnect (Q2720): every new socket and every return to the
 * app resubscribed each followed chat and got its whole snapshot again. On a computer that lists this, the resubscribe
 * carries the position of the newest frame this chat got, and gxserver answers `sessionChatResumed` plus only the frames
 * after it, or the snapshot as before when it cannot (server/src/session_chat_stream.rs).
 */
const CHAT_RESUME_CAPABILITY = 'chatResume';
/** gxserver reads the first messages of a socket out of its request (`first=`, server/src/server/ws.rs). */
const FIRST_MESSAGES_CAPABILITY = 'firstMessages';
/** What gxserver takes there at most; past it, it ignores them all (`MAX_FIRST_MESSAGES`, `MAX_FIRST_CHARS`). */
const MAX_FIRST_MESSAGES = 16;
const MAX_FIRST_CHARS = 8 * 1024;

/** Whether a socket message is a chat's own: a snapshot, a frame, or the word that it goes on from where it was. */
function bringsChat(text: string | null): boolean {
  if (text === null) return false;
  try {
    const { type } = JSON.parse(text) as { type?: unknown };
    return type === 'sessionChatResumed' || (typeof type === 'string' && FRAME_TYPES.has(type));
  } catch {
    return false;
  }
}

function followerKey(projectId: string, sessionId: string): string {
  return JSON.stringify([projectId, sessionId]);
}

function errorCode(error: unknown): string | null {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function foreground(): boolean {
  return AppState.currentState !== 'background';
}

/** The computer whose chat link keeps reconnecting in the background (Read aloud's Voice mode). */
let backgroundMachineId: string | null = null;

/**
 * Lets one computer's chat link reconnect while the app is in the background, or none (`null`).
 *
 * CDXC:VoiceMode 2026-10-22 WHY: in the background nothing reconnects, so a cell handover while driving would end Auto-read without a word. While Voice mode reads a chat, its computer alone keeps retrying (SSH on its own ladder in `src/app/autoReconnect.ts`, the socket here on the same slower steps), and only until Voice mode stops.
 */
export function keepChatLinkInBackground(machineId: string | null): void {
  backgroundMachineId = machineId;
}

/** Whether `machineId` is the computer Voice mode keeps reconnecting in the background. */
export function chatLinkKeptInBackground(machineId: string): boolean {
  return backgroundMachineId === machineId;
}

function mayReconnect(machineId: string): boolean {
  return foreground() || chatLinkKeptInBackground(machineId);
}

const cutOffListeners = new Set<(machineId: string) => void>();

/**
 * Hears a computer whose open chat just went silent: its socket heard nothing and gxserver did not
 * answer `GET /api/health` either (`watchSilence`). Once per silence, not on every failed check.
 *
 * CDXC:RemoteMachines 2026-11-07 WHY: until then a tunnel that stalled mid-chat (a Wi-Fi to cellular
 * handover on iOS, which reports no network change, or a relay path that died) was replaced only
 * when the Sessions poll's own command timed out, 20 s later, and the chat said "Reconnecting…" all
 * that time (#490). The silent chat is the earliest sign, about 10 s in, so it starts the reconnect.
 */
export function onChatLinkCutOff(listener: (machineId: string) => void): () => void {
  cutOffListeners.add(listener);
  return () => cutOffListeners.delete(listener);
}

const suspectListeners = new Set<(machineId: string, reason: string) => void>();

/**
 * Hears a computer that left a chat's request or silence check unanswered for `SILENT_MS`, with nothing else
 * coming back from it either, in front. That only asks for a look at the connection, which stays when it answers, so
 * it comes long before the chat counts as cut off (`onChatLinkCutOff`).
 */
export function onChatLinkSuspect(listener: (machineId: string, reason: string) => void): () => void {
  suspectListeners.add(listener);
  return () => suspectListeners.delete(listener);
}

const stuckListeners = new Set<(machineId: string) => void>();

/**
 * How long after an open chat went silent it is called stuck, a step at a time while it stays silent: the
 * "Reconnecting to …" card shows at 5 s (`ConnectionLostNotice.tsx`), so the first step is 10 s of it.
 */
export const STUCK_AFTER_MS = [15_000, 45_000, 105_000] as const;

/**
 * Hears a computer whose open chat is still silent `STUCK_AFTER_MS` after it went silent, in front.
 *
 * CDXC:RemoteMachines 2026-12-17 WHY: issue #1163 (reopened): "Reconnecting…" spun for minutes after a return to the
 * front and only a force-quit dialled again. A chat that stays silent without recent progress gives up on its connection
 * and dials again from nothing (`redialFresh` in src/app/autoReconnect.ts), twice more on later steps, and the card
 * shows Retry for the person to do the same.
 */
export function onChatLinkStuck(listener: (machineId: string) => void): () => void {
  stuckListeners.add(listener);
  return () => stuckListeners.delete(listener);
}

/**
 * Hooks for pairing over SSH (`machines/sshPairing.ts`, GitHub #495), which registers them when the
 * app loads it, so this module stays free of it: a finished handshake (with the computer's
 * capabilities), and a bearer token the computer refused (HTTP 401).
 */
type HandshakeListener = (machine: MachineConnectionTarget, capabilities: readonly string[]) => void;
type RefusedTokenListener = (machine: MachineConnectionTarget, token: string) => void;
const handshakeListeners = new Set<HandshakeListener>();
const refusedTokenListeners = new Set<RefusedTokenListener>();

export function onChatLinkHandshake(listener: HandshakeListener): () => void {
  handshakeListeners.add(listener);
  return () => handshakeListeners.delete(listener);
}

export function onChatLinkTokenRefused(listener: RefusedTokenListener): () => void {
  refusedTokenListeners.add(listener);
  return () => refusedTokenListeners.delete(listener);
}

class ChatMachineLink {
  private state: LinkState = { kind: 'unknown' };
  /** The last handshake found the computer out of channels (`unavailable`, busy), until the next one settles. */
  private lastHandshakeBusy = false;
  /** The endpoint kept from before was not confirmed: the next handshake asks the computer itself. */
  private unconfirmed = false;
  /** Bumped by `forgetEndpoint` so an in-flight handshake started before a token change is discarded. */
  private endpointEpoch = 0;
  /** The route the last handshake settled on, so listeners hear only real changes. */
  private lastRoute: ChatRoute | null = null;
  private readonly routeListeners = new Set<(route: ChatRoute) => void>();
  private readonly followers = new Map<string, Follower>();
  /** The model catalog this computer's gxserver last pushed on the socket, or null before its first. */
  private modelCatalog: unknown = null;
  /** The `catalogRevision` of `modelCatalog`, sent when a socket opens so it need not start with the catalog again. */
  private modelCatalogRevision: string | null = null;
  private readonly catalogListeners = new Set<(catalog: unknown) => void>();
  private socket: WebSocket | null = null;
  private socketOpen = false;
  /** Bumped for every socket, so a late callback of a replaced one does nothing. */
  private socketGeneration = 0;
  private connecting = false;
  private failedOpens = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private repairing: Promise<void> | null = null;
  private lastRepairAt = 0;
  /** Set when the app went to the background, so the next `active` checks the open socket. */
  private wasBackgrounded = false;
  /** Armed while a socket that survived the background owes an answer (`checkResumedSocket`). */
  private resumeTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly socketListeners = new Set<(open: boolean) => void>();
  /** When gxserver was last heard: the socket opened or sent something, or a request was answered. */
  private lastHeardAt = 0;
  /** `silentSince`. */
  private silence: number | null = null;
  private readonly silenceListeners = new Set<() => void>();
  private quietTimer: ReturnType<typeof setTimeout> | null = null;
  /** The next `STUCK_AFTER_MS` step of this silence, and which step it is. */
  private stuckTimer: ReturnType<typeof setTimeout> | null = null;
  private stuckStep = 0;
  /** When the app last came to the front: a silence counts toward `STUCK_AFTER_MS` only from then. */
  private frontSince = Date.now();
  /** From when a silence counts for whoever looks at a chat of this computer, and when the last one stopped looking. */
  private watchedSince = 0;
  private unwatchedAt = 0;
  private connectedAt: number | null = null;
  /** Which gxserver numbers the places in its chats, as its last socket said. */
  private serverId: string | null = null;
  /** Whether the socket was opened straight through the tunnel before the SSH connection was up. */
  private besideSsh = false;
  /** The socket is still on the connection before the one in use, for the chat it is about to bring (`moveOver`). */
  private moving = false;
  /** How many times it moved. */
  private moves = 0;
  /** Ends each running request that may simply go out again. */
  private readonly repeatable = new Set<() => void>();
  private probing = false;
  /** Ends the heavy transfer of a snapshot the socket asked for, once its first frame arrives. */
  private owedSnapshot: ((delivered: boolean) => void) | null = null;
  private owedSince = 0;

  constructor(private machine: MachineConnectionTarget) {
    if (Platform.OS === 'ios') {
      const early = earlyOutcomes().find(({ machineId, state }) => machineId === machine.id && state === 'connected');
      this.connectedAt = early?.at ?? null;
    }
    AppState.addEventListener('change', (next: AppStateStatus) => {
      if (next === 'background') this.wasBackgrounded = true;
      if (next === 'active' && this.wasBackgrounded) this.frontSince = Date.now();
      this.armStuck();
      if (next !== 'active') return;
      noteChatAttention();
      const resumed = this.wasBackgrounded;
      this.wasBackgrounded = false;
      if (resumed && this.socket !== null) this.checkResumedSocket();
      else this.reconnectNow();
    });
    GhostexNative.addListener('onConnectionState', (event) => {
      if (event.machineId !== this.machine.id) return;
      this.connectedAt = event.state === 'connected' && Platform.OS === 'ios' ? Date.now() : null;
      this.armStuck();
      if (event.state !== 'connected') {
        if (event.state !== 'connecting') this.besideSsh = false;
        return;
      }
      // A new SSH connection means the old forward, and any socket riding it, is gone. One that opened straight
      // through the tunnel while this connection signed in stays.
      if (this.socket === null) {
        this.askAgainOverNew();
        this.reconnectNow();
      } else if (!this.besideSsh) this.moveOver();
      this.besideSsh = false;
      // CDXC:RemoteMachines 2026-12-21 WHY: #1924. The first endpoint read shares the iPhone's
      // two slots with the sessions list. A slow echo at 8 + 8 s could kill both before the
      // endpoint's own 20 s deadline. A confirmed closed socket still recovers immediately.
      if (this.connectedAt !== null && this.state.kind === 'probing' && this.silence !== null) {
        protectOpeningHandshake(this.machine.id, this.state.done, this.connectedAt + ENDPOINT_TIMEOUT_MS);
      }
    });
  }

  /** The newest connection target for this computer (credentials can change while the app runs). */
  retarget(machine: MachineConnectionTarget): void {
    this.machine = machine;
  }

  /** The route already known, or `null` when the handshake has to run (again). */
  current(): ChatRoute | null {
    const state = this.state;
    if (state.kind === 'socket') return 'socket';
    if ((state.kind === 'legacy' || state.kind === 'unavailable') && Date.now() < state.until) return state.kind;
    return null;
  }

  /** The route for the next request, running the handshake when nothing current is known. */
  route(): Promise<ChatRoute> {
    // The demo computer has no gxserver. Stay off the socket so a handshake cannot dial.
    if (isDemoMachine(this.machine)) {
      this.state = { kind: 'unavailable', until: Date.now() + UNAVAILABLE_RECHECK_MS };
      this.lastRoute = 'unavailable';
      return Promise.resolve('unavailable');
    }
    const known = this.current();
    if (known !== null) return Promise.resolve(known);
    if (this.state.kind === 'probing') return this.state.done;
    const handshakeAt = Date.now();
    const endpointEpoch = this.endpointEpoch;
    const done = this.handshake().then((outcome) => {
      if (this.endpointEpoch !== endpointEpoch) {
        if (this.state.kind === 'probing' && this.state.done === done) this.state = { kind: 'unknown' };
        return this.route();
      }
      const previous = this.lastRoute;
      this.lastRoute = outcome.route;
      const busy = outcome.route === 'unavailable' && outcome.busy === true;
      this.lastHandshakeBusy = busy;
      this.state =
        outcome.route === 'socket'
          ? { kind: 'socket', endpoint: outcome.endpoint }
          : {
              kind: outcome.route,
              until:
                Date.now() +
                (outcome.route === 'legacy' ? LEGACY_RECHECK_MS : busy ? BUSY_RECHECK_MS : UNAVAILABLE_RECHECK_MS),
            };
      // Every handshake, with its time and the connection's route: a slow or failing one is part of a drop's story.
      logAppEvent(
        `Chat link: ${this.machine.id} handshake ${outcome.route} in ${Date.now() - handshakeAt}ms over ${routeLabel(this.machine)}${
          busy ? ' (computer busy, asking again soon)' : ''
        }`,
      );
      if (outcome.route !== previous) for (const listener of this.routeListeners) listener(outcome.route);
      if (outcome.route === 'socket') this.ensureSocket();
      return outcome.route;
    });
    this.state = { kind: 'probing', done };
    return done;
  }

  /**
   * The route for a user's own read of this computer (its updates, tools and skills): when it reads `unavailable`, the
   * link is repaired once (a stale forward, a handshake the computer was too busy for) before the caller says the
   * computer can't be reached.
   */
  /** Whether an `unavailable` route came from a computer that was only busy (out of channels), not unreachable. */
  routeBusy(): boolean {
    return this.state.kind === 'unavailable' && this.lastHandshakeBusy;
  }

  async routeOrRepair(): Promise<ChatRoute> {
    const first = await this.route();
    if (first !== 'unavailable' || isDemoMachine(this.machine)) return first;
    this.forgetRoute();
    await this.repair();
    return this.route();
  }

  /**
   * CDXC:AgentModelCatalog 2026-10-17 WHY: gxserver serves the model lineups its own CLIs print, so
   * each computer's catalog is its own (the Mac's Cursor account lists other models than the
   * Windows machine's). The catalog a computer pushes reaches only that computer's chats, as on
   * desktop (`adopt_catalog` in apps/desktop/src/app/gx_chat/transport.rs); until 2026-10-17 the
   * phone dropped the pushes and every chat showed the build's bundled list.
   */
  currentModelCatalog(): unknown {
    return this.modelCatalog;
  }

  /** Hears every model catalog this computer pushes. */
  onModelCatalog(listener: (catalog: unknown) => void): () => void {
    this.catalogListeners.add(listener);
    return () => this.catalogListeners.delete(listener);
  }

  /** Called with each new route once the handshake settles on a different one. */
  onRouteChange(listener: (route: ChatRoute) => void): () => void {
    this.routeListeners.add(listener);
    return () => this.routeListeners.delete(listener);
  }

  /** Whether the chat socket is open now (Voice mode's "reconnecting" line and 5-minute rule). */
  socketUp(): boolean {
    return this.socketOpen;
  }

  /** Whether the chat socket is open and goes through the SSH connection, which knows how much came in over it. */
  socketOverSsh(): boolean {
    return this.socketOpen && !this.besideSsh;
  }

  /** Hears the chat socket open and close. */
  onSocketChange(listener: (open: boolean) => void): () => void {
    this.socketListeners.add(listener);
    return () => this.socketListeners.delete(listener);
  }

  private setSocketOpen(open: boolean): void {
    if (this.socketOpen === open) return;
    this.socketOpen = open;
    if (open) this.heard(this.moving);
    else if (this.followers.size > 0) this.setSilence(this.silence ?? Date.now());
    for (const listener of this.socketListeners) listener(open);
  }

  /**
   * Since when this computer's open chats have heard nothing from gxserver (a `Date.now()` time),
   * or null while they do: their socket is down (closed, or not open yet), or it went quiet and
   * gxserver did not answer `GET /api/health` in time (`watchSilence`). A chat on the exec route
   * follows no socket and is never silent here.
   */
  silentSince(): number | null {
    return this.silence === null ? null : Math.max(this.silence, this.watchedSince);
  }

  /**
   * Hears every change of `silentSince` while a chat on this computer is on screen. While anyone
   * watches, a socket that has heard nothing for `quietLimit` asks gxserver whether it is still there.
   *
   * CDXC:SessionChat 2026-10-23 WHY: the socket rides an SSH port forward, so when the network stops
   * carrying packets (Wi-Fi gone dead, a stalled tunnel) nothing closes: SSH notices only once its
   * keepalives go unanswered, minutes later at the default 30-second interval, and until then the
   * chat looked live. An iPhone test cut the network for 20 seconds and the chat said nothing; the
   * user asked for that to be fixed. The question is gxserver's open `GET /api/health`, which every
   * version answers without a token.
   */
  watchSilence(listener: () => void): () => void {
    if (this.silenceListeners.size === 0) this.watchedAgain();
    this.silenceListeners.add(listener);
    if (this.quietTimer === null) this.armQuiet();
    this.armStuck();
    return () => {
      this.silenceListeners.delete(listener);
      if (this.silenceListeners.size === 0) this.unwatchedAt = Date.now();
      this.armStuck();
      if (this.silenceListeners.size > 0 || this.quietTimer === null) return;
      clearTimeout(this.quietTimer);
      this.quietTimer = null;
    };
  }

  /**
   * Somebody opens a chat of this computer, and nobody had one open.
   *
   * CDXC:SessionChat 2026-12-31 WHY: chats that run ahead (`readAhead.ts`) keep a computer's silence going without anyone
   * waiting for it. After a minute of that, a tap showed "Reconnecting to …" at once and gave up a dial that was almost
   * through. So only the time somebody looks counts. Going from one chat to the next only stops the count for that long:
   * whoever keeps looking for one that works would otherwise never get a new connection.
   */
  private watchedAgain(): void {
    const now = Date.now();
    const gone = now - this.unwatchedAt;
    if (gone >= STUCK_AFTER_MS[0]) {
      this.watchedSince = now;
      this.stuckStep = 0;
      return;
    }
    const from = Math.max(this.silence ?? 0, this.frontSince, this.watchedSince);
    this.watchedSince = Math.min(now, from + gone);
  }

  private setSilence(since: number | null): void {
    if (this.silence === since) return;
    this.silence = since;
    if (since === null) this.stuckStep = 0;
    this.armStuck();
    for (const listener of this.silenceListeners) listener();
  }

  /** Times this silence's next `STUCK_AFTER_MS` step while a chat on this computer is on screen, in front. */
  private armStuck(): void {
    if (this.stuckTimer !== null) clearTimeout(this.stuckTimer);
    this.stuckTimer = null;
    const since = this.silence;
    const step = STUCK_AFTER_MS[this.stuckStep];
    if (since === null || step === undefined || this.silenceListeners.size === 0 || !foreground()) return;
    // Time in the background does not count: the return to the front checks or dials first (`recoverConnections`).
    const from = Math.max(since, this.frontSince, this.watchedSince);
    // The foreground dial can take most of the first step. Give the new link one endpoint
    // timeout, without delaying recovery when no connection came up.
    const due = this.connectedAt === null ? from + step : Math.max(from + step, this.connectedAt + ENDPOINT_TIMEOUT_MS);
    this.stuckTimer = setTimeout(
      () => {
        this.stuckTimer = null;
        if (this.silence !== since || this.silenceListeners.size === 0 || !foreground()) return;
        this.stuckStep += 1;
        logAppEvent(
          `Chat link: ${this.machine.id} still reconnecting after ${Math.round((Date.now() - from) / 1000)} s in front`,
        );
        const progress = linkProgressAt(this.machine.id);
        if (
          this.connectedAt !== null &&
          progress > Math.max(from, this.connectedAt) &&
          Date.now() - progress < STUCK_AFTER_MS[0] &&
          (!this.connecting || this.stuckStep === 1)
        ) {
          // A read on this link answered. Leave the other reads alone and retry only chat.
          if (!this.connecting) this.replaceSocket();
        } else {
          for (const listener of stuckListeners) listener(this.machine.id);
        }
        this.armStuck();
      },
      Math.max(0, due - Date.now()),
    );
  }

  /**
   * gxserver answered something. Until the socket is open the chat is not live, so it stays silent. `overOld`: the
   * socket is still on the connection before, and what it brings says nothing about the one in use.
   */
  private heard(overOld = false): void {
    this.lastHeardAt = Date.now();
    if (overOld) noteOldProgress(this.machine.id);
    else noteLinkProgress(this.machine.id);
    if (this.socketOpen) this.setSilence(null);
  }

  /**
   * The socket asked for a snapshot: until its first frame, a quiet link is loading it. A sleeping chat gets no frame, so
   * its time may be over when the next chat asks. That one counts anew only if the link brought something since: on a
   * dead one, chats that keep asking would hold off the check that finds it dead.
   */
  private oweSnapshot(): void {
    const over = Date.now() - this.owedSince >= SNAPSHOT_TRANSFER_MAX_MS && this.lastProgressAt() > this.owedSince;
    if (this.owedSnapshot !== null && !over) return;
    this.owedSince = Date.now();
    // A socket on the connection before asks nothing of the one in use.
    this.owedSnapshot = this.moving ? () => undefined : beginLinkTransfer(this.machine.id, SNAPSHOT_TRANSFER_MAX_MS);
  }

  private settleOwedSnapshot(delivered: boolean): void {
    const owed = this.owedSnapshot;
    this.owedSnapshot = null;
    owed?.(delivered);
  }

  /** When anything last came back over this computer's connection: on this socket (`heard`) or any other call. */
  private lastProgressAt(): number {
    return linkProgressAt(this.machine.id);
  }

  private quietLimit(): number {
    return attentive() ? QUIET_MS : CALM_QUIET_MS;
  }

  /** Times the next look at a watched link anew, now that it may be asked sooner. */
  askSooner(): void {
    if (this.quietTimer === null) return;
    clearTimeout(this.quietTimer);
    this.armQuiet();
  }

  /** Looks at a watched link again when it has been quiet for `quietLimit`. */
  private armQuiet(): void {
    const due = this.quietLimit() - (Date.now() - this.lastProgressAt());
    const wait = foreground() ? Math.max(QUIET_CHECK_MIN_MS, due) : QUIET_CHECK_MS;
    this.quietTimer = setTimeout(() => {
      this.checkQuiet();
      this.armQuiet();
    }, wait);
  }

  /** Calls the connection suspect when it falls silent before the answer is here. Returns how to stop. */
  suspectUnlessAnswered(reason: string): () => void {
    const askedAt = Date.now();
    return lookWhenSilent(this.machine.id, {
      // On a slow line the answer waits while the connection before still brings its chat.
      heardAt: () => lineBroughtAt(this.machine.id),
      // What was asked on the connection before says nothing about the one in use.
      counts: () => foreground() && !replacedByPhoneSince(this.machine.id, askedAt),
      suspect: () => {
        for (const listener of suspectListeners) listener(this.machine.id, reason);
      },
    });
  }

  /**
   * CDXC:RemoteMachines 2026-11-10 WHY: the socket's own frames are not the only sign of life. A
   * big transfer on the same SSH connection (a snapshot, an upload) can hold the socket quiet for
   * longer than `quietLimit` while everything works, and `GET /api/health` would only queue behind
   * it; then a quiet link is busy, not cut off, and an answer to any other call proves it alive
   * (src/remote/linkActivity.ts).
   */
  private checkQuiet(): void {
    const state = this.state;
    if (this.probing || !this.socketOpen || state.kind !== 'socket' || !foreground()) return;
    const lastProgress = this.lastProgressAt();
    if (this.silence !== null && lastProgress > this.silence) this.heard();
    if (Date.now() - lastProgress < this.quietLimit()) return;
    if (linkTransferring(this.machine.id)) return;
    this.probing = true;
    const askedAt = Date.now();
    const generation = this.socketGeneration;
    const settled = this.suspectUnlessAnswered('a quiet chat got no answer');
    void this.probe(state.endpoint).then((answered) => {
      settled();
      this.probing = false;
      // A quick answer is written the same way each time so a long quiet chat collapses to one line ("×N").
      const tookMs = Date.now() - askedAt;
      logAppEvent(
        answered && tookMs < SLOW_QUIET_ANSWER_MS
          ? `Chat link: ${this.machine.id} quiet, gxserver check answered`
          : `Chat link: ${this.machine.id} quiet ${Math.round((askedAt - lastProgress) / 1000)} s, gxserver check ${
              answered ? `answered in ${tookMs}ms` : 'got no answer'
            }`,
      );
      if (answered) this.heard();
      // A socket replaced meanwhile, or a frame that came in while the question hung, says nothing about now.
      else if (
        generation === this.socketGeneration &&
        this.lastProgressAt() < askedAt &&
        !linkTransferring(this.machine.id) &&
        this.socketOpen &&
        this.followers.size > 0
      ) {
        const wasHeard = this.silence === null;
        if (wasHeard) {
          const silentMs = Date.now() - this.lastHeardAt;
          netEvent(this.machine.id, 'drop.detected', { cause: 'chatSilent', silentMs });
        }
        this.setSilence(this.silence ?? this.lastHeardAt);
        if (wasHeard) for (const listener of cutOffListeners) listener(this.machine.id);
      }
    });
  }

  /**
   * Whether gxserver answers `GET /api/health` over the forward within `PROBE_TIMEOUT_MS`. Any answer
   * counts. It asks the forward as it is and never dials: that is the reconnect's job.
   */
  private async probe(endpoint: Endpoint): Promise<boolean> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<false>((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve(false);
      }, PROBE_TIMEOUT_MS);
    });
    const asked = (async () => {
      const localPort =
        endpoint.box !== undefined
          ? await boxForward(this.machine.id, endpoint.box)
          : endpoint.localPort !== undefined && isDirectPort(this.machine.id, endpoint.localPort)
            ? endpoint.localPort
            : (await GhostexNative.startPortForward(this.machine.id, endpoint.port, GXSERVER_FORWARD_HOST)).localPort;
      const response = await fetch(`http://127.0.0.1:${localPort}/api/health`, { signal: controller.signal });
      await response.text();
      return true;
    })().catch(() => false);
    try {
      return await Promise.race([asked, timedOut]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** What this computer's gxserver advertised, once a handshake settled on the socket route. */
  capabilities(): readonly string[] | null {
    return this.state.kind === 'socket' ? this.state.endpoint.capabilities : null;
  }

  /**
   * The loopback forward and token for another socket to this computer's gxserver (the voice
   * agent's `/api/voice`), or null when the computer has no socket route. `repair` first rebuilds
   * a forward a socket was just lost on (the same repair a lost chat request runs). A socket
   * that only reads passes `replaced` and does not wait until gxserver confirmed an endpoint kept from
   * before: `replaced` closes it when gxserver did not.
   */
  async gxserverLink(options: { repair?: boolean; replaced?: () => void } = {}): Promise<GxserverLink | null> {
    if (options.repair === true) await this.repair();
    if ((await this.route()) !== 'socket') return null;
    if (options.replaced === undefined) await this.confirmed();
    const state = this.state;
    if (state.kind !== 'socket') return null;
    if (options.replaced !== undefined) {
      const { replaced } = options;
      void state.endpoint.confirmed?.then((confirmed) => {
        if (!confirmed) replaced();
      });
    }
    const localPort = await this.forward(state.endpoint);
    return { localPort, authToken: state.endpoint.authToken, capabilities: state.endpoint.capabilities };
  }

  private endpointInUse(): Endpoint | null {
    return this.state.kind === 'socket' ? this.state.endpoint : null;
  }

  /** Waits until gxserver confirmed the endpoint in use or, when it did not, the computer gave a new one. */
  private async confirmed(): Promise<void> {
    let endpoint = this.endpointInUse();
    while (endpoint?.confirmed !== undefined) {
      // Not confirmed, or replaced while this waited (`repair`): what is in use now has to be confirmed too.
      await endpoint.confirmed;
      if (this.state.kind === 'probing') await this.state.done;
      if (this.endpointInUse() === endpoint) return;
      endpoint = this.endpointInUse();
    }
  }

  /**
   * Loopback port to this computer's gxserver for passive round-trip checks when the socket route and
   * SSH connection are already up, or null otherwise. Never dials SSH or runs the handshake, so a
   * disconnected or reconnecting computer cannot stall passive health checks.
   */
  async healthLocalPort(timeoutMs: number): Promise<number | null> {
    const state = this.state;
    if (state.kind !== 'socket' || state.endpoint.box !== undefined) return null;
    if (!(await GhostexNative.isConnected(this.machine.id).catch(() => false))) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const forward = GhostexNative.startPortForward(this.machine.id, state.endpoint.port, GXSERVER_FORWARD_HOST)
      .then(({ localPort }) => {
        if (this.state === state && !isDirectPort(this.machine.id, state.endpoint.localPort)) {
          state.endpoint.localPort = localPort;
        }
        return localPort;
      })
      .catch(() => null);
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), Math.max(0, timeoutMs));
    });
    try {
      return await Promise.race([forward, late]);
    } finally {
      clearTimeout(timer);
    }
  }

  // ---- the handshake -----------------------------------------------------------------------------

  private async handshake(): Promise<
    { route: 'socket'; endpoint: Endpoint } | { route: 'legacy' } | { route: 'unavailable'; busy?: boolean }
  > {
    if (isCloudBoxMachineId(this.machine.id)) return this.boxHandshake();
    // An answer read over the connection of a pairing the entry no longer has is that computer's
    // endpoint and token, not this entry's (machines/pairingEpoch.ts).
    const epoch = pairingEpoch(this.machine.id);
    try {
      // Fast path: when gxserverPort and token are already known, open the forward directly instead of spawning a
      // remote shell; one authenticated `/api/health/server` call confirms them meanwhile.
      const fast = this.unconfirmed ? null : await tryFastPathServerEndpoint(this.machine);
      this.unconfirmed = false;
      if (!samePairing(this.machine.id, epoch)) return { route: 'unavailable' };
      if (fast !== null) {
        const sendLedger = fast.capabilities.includes('sendRequestLedger');
        const machine = this.machine;
        setTimeout(() => handshakeListeners.forEach((listener) => listener(machine, fast.capabilities)), 0);
        const endpoint: Endpoint = {
          port: fast.port,
          localPort: fast.localPort,
          authToken: fast.authToken,
          sendLedger,
          capabilities: fast.capabilities,
          confirmed: fast.confirmed,
        };
        void fast.confirmed.then((confirmed) => {
          if (!confirmed) this.askEndpointAgain(endpoint);
        });
        return { route: 'socket', endpoint };
      }
      const answer = await readServerEndpoint(this.machine);
      if (!samePairing(this.machine.id, epoch)) return { route: 'unavailable' };
      if (answer.kind === 'unsupported') return { route: 'legacy' };
      if (answer.kind === 'failed') return { route: 'unavailable' };
      // A computer on another wire protocol keeps the exec path, whose CLI speaks its own daemon's.
      if (answer.protocolVersion !== PROTOCOL_VERSION) return { route: 'legacy' };
      const localPort = await gxserverPort(this.machine, answer.port);
      // Record the daemon's version & build identity (for logs and future cold-launch fast-path verification).
      void probeServerHealth(localPort, answer.authToken).then((health) => {
        if (health !== null && health.status === 200 && health.version !== null) {
          noteGxserverVersion(this.machine.id, health.version);
          noteServerEndpointIdentity(this.machine.id, answer.port, health.version, health.buildIdentity ?? undefined);
        } else {
          void readGxserverVersion(this.machine.id, localPort);
        }
      });
      const sendLedger = answer.capabilities.includes('sendRequestLedger');
      const machine = this.machine;
      // After this handshake settles, so a listener's own requests don't wait on it.
      setTimeout(() => handshakeListeners.forEach((listener) => listener(machine, answer.capabilities)), 0);
      return {
        route: 'socket',
        endpoint: {
          port: answer.port,
          localPort,
          authToken: answer.authToken,
          sendLedger,
          capabilities: answer.capabilities,
        },
      };
    } catch (error) {
      // An sshd with `AllowTcpForwarding no` will never carry the link; anything else may pass.
      const code = errorCode(error);
      if (code === 'E_FORWARDING_PROHIBITED') return { route: 'legacy' };
      // Out of channels, or the phone's own slots full: the computer is there, just busy (src/remote/channelBudget.ts).
      return { route: 'unavailable', busy: isChannelRefusal(error) || code === 'E_BUSY' };
    }
  }

  /**
   * A Cloud Box's handshake: its connect info from the box's computer (or the phone's stored copy),
   * then a probe of the forward. A box that is not up answers `unavailable` without any network
   * call, so opening a sleeping box's chat never wakes it (Q1013); a box is never `legacy`.
   */
  private async boxHandshake(): Promise<{ route: 'socket'; endpoint: Endpoint } | { route: 'unavailable' }> {
    try {
      const box = await boxHandshake(this.machine.id);
      if (box === null) return { route: 'unavailable' };
      const localPort = await boxForward(this.machine.id, box);
      return {
        route: 'socket',
        endpoint: {
          port: box.info.gxserverPort,
          localPort,
          authToken: box.info.gxserverToken,
          // A box runs the gxserver its creator installed, which has the send ledger.
          sendLedger: true,
          capabilities: [],
          box,
        },
      };
    } catch {
      return { route: 'unavailable' };
    }
  }

  /**
   * Forgets the known route of a woken Cloud Box, so the next request runs the handshake at once:
   * a box that slept may come back on another address or port (a `local` box's Docker port, a Boat
   * box on a new machine), and an `unavailable` answer would otherwise wait out its recheck time.
   */
  forgetRoute(): void {
    if (this.state.kind !== 'probing') this.state = { kind: 'unknown' };
  }

  /** The route by a handshake that starts now: one still running may be with what the phone had there before. */
  async newRoute(): Promise<ChatRoute> {
    if (this.state.kind === 'probing') await this.state.done;
    this.forgetRoute();
    return this.route();
  }

  /** gxserver did not confirm the endpoint in use: the computer is asked for it, and the chat socket opens anew. */
  private askEndpointAgain(endpoint: Endpoint): void {
    if (this.state.kind !== 'socket' || this.state.endpoint !== endpoint) return;
    this.unconfirmed = true;
    this.forgetRoute();
    this.replaceSocket();
    void this.route();
  }

  /** Forgets the endpoint so the next request or reconnect asks the computer again. */
  private recheck(): void {
    if (this.state.kind === 'socket') this.state = { kind: 'unknown' };
  }

  /** The next request shakes hands again: this phone just got (or lost) a token of its own here. */
  forgetEndpoint(): void {
    this.endpointEpoch += 1;
    forgetCachedServerEndpoint(this.machine.id);
    this.recheck();
  }

  /**
   * Rebuilds the route after a request or socket was lost on the forward.
   *
   * CDXC:Mobile 2026-10-09 WHY: the forward's loopback listener accepts every connection even when
   * the SSH channel behind it cannot be opened (SSH dropped, the tunnel stalled, gxserver
   * restarting), and it closes each one at once, which OkHttp reports as "unexpected end of
   * stream". `startPortForward` hands back a cached listener without probing it, so asking it again
   * kept every request and the chat socket on the dead one. Here the cached forward is closed, the
   * SSH connection is verified (`ensureConnected` with `verify`, the reconnect rule), and the
   * handshake runs again, which opens and probes a fresh forward. Once per `REPAIR_MIN_INTERVAL_MS`.
   */
  private repair(): Promise<void> {
    if (this.repairing !== null) return this.repairing;
    if (Date.now() - this.lastRepairAt < REPAIR_MIN_INTERVAL_MS) return Promise.resolve();
    this.lastRepairAt = Date.now();
    const state = this.state;
    this.repairing = (async () => {
      if (state.kind === 'socket') {
        this.state = { kind: 'unknown' };
        if (state.endpoint.box !== undefined) await closeBoxForward(this.machine.id, state.endpoint.box);
        else {
          gxserverPortFailed(this.machine.id, state.endpoint.localPort);
          await GhostexNative.stopPortForward(this.machine.id, state.endpoint.port).catch(() => undefined);
        }
      }
      if (!isCloudBoxMachineId(this.machine.id)) {
        await ensureConnected(this.machine, { verify: true, reason: 'the chat link repair' }).catch(() => undefined);
      }
      await this.route();
    })().finally(() => {
      this.repairing = null;
    });
    return this.repairing;
  }

  /**
   * Whether a request lost on the forward may be sent again. Reads may. A send may only when
   * gxserver advertised its send ledger and the request names its `sendRequestId`: the first attempt
   * may already have typed the message, and the ledger answers a repeat from that attempt instead of
   * typing it twice. A draft save may when it names its `draftVersion`: gxserver keeps each version once, and
   * a message waits behind the save of its text, so losing the save on a change of network would give the
   * message up although the new connection is there. Every other request is left to the user.
   */
  private retrySafe(method: string, params: unknown, endpoint: Endpoint): boolean {
    if (onlyReads(method, params)) return true;
    if (!endpoint.sendLedger) return false;
    const named = params as { sendRequestId?: unknown; draftVersion?: unknown } | null;
    if (method === 'setSessionChatDraft') return typeof named?.draftVersion === 'object' && named.draftVersion !== null;
    return LEDGER_SEND_METHODS.has(method) && typeof named?.sendRequestId === 'string';
  }

  /**
   * The phone's loopback port for this computer's gxserver. Both calls are cheap when the SSH
   * connection and the forward are alive; after a reconnect (which closes every forward) they
   * dial and forward again.
   */
  private async forward(endpoint: Endpoint): Promise<number> {
    if (endpoint.box !== undefined) {
      try {
        const localPort = await boxForward(this.machine.id, endpoint.box);
        endpoint.localPort = localPort;
        return localPort;
      } catch (error) {
        this.recheck();
        throw error;
      }
    }
    try {
      const localPort = await gxserverPort(this.machine, endpoint.port);
      endpoint.localPort = localPort;
      return localPort;
    } catch (error) {
      // Nothing listens on the old port: gxserver is down or moved.
      if (errorCode(error) === 'E_PORT_NOT_LISTENING') {
        forgetCachedServerEndpoint(this.machine.id);
        this.recheck();
      }
      throw error;
    }
  }

  // ---- requests ----------------------------------------------------------------------------------

  /**
   * One chat request over the forward, answered in the core's terms like `native_chat/rpc.rs`.
   * Never throws. A request lost on the forward repairs the link, then a read (or a ledger send) is
   * sent once more over the fresh forward and, failing that, handed to the exec route; anything
   * else answers `unreachable` with one plain sentence, which the core treats like a failed SSH
   * command (a read retries quietly, a send returns to the composer under the same
   * `sendRequestId`).
   */
  request(
    method: string,
    params: unknown,
    timeoutMs: number,
    out?: SendOut,
    /** Calls a read off, which answers as one that took too long. */
    signal?: AbortSignal,
  ): Promise<LinkAnswer> {
    return whileWriting(this.machine.id, method, params, () => this.carry(method, params, timeoutMs, out, signal));
  }

  private async carry(
    method: string,
    params: unknown,
    timeoutMs: number,
    out?: SendOut,
    signal?: AbortSignal,
  ): Promise<LinkAnswer> {
    const endpoint = `/api/${method}`;
    // What the person wrote or changed goes only to a gxserver that confirmed it is the one paired with.
    // While SSH has not checked the computer yet, only a chat is loaded (remote/gxserverPort.ts).
    const waits =
      mayChange(method, params) ||
      (aheadOfSsh(this.machine.id) && !method.startsWith('readSession'));
    if (waits) await this.confirmed();
    if (out?.givenUp) return unreachable(endpoint, unreachableMessage(machineNameById(this.machine.id)));
    const state = this.state;
    if (state.kind !== 'socket') return { kind: 'fallBack' };
    const retrySafe = this.retrySafe(method, params, state.endpoint);
    const askedAt = Date.now();
    const trip: Trip = { waiting: false, over: null };
    let newest: Promise<Attempt> | null = null;
    const ask = (): Promise<Attempt> => {
      // Not sent twice over the new connection: one that still waited for its way goes out there by itself.
      const goesThere = trip.waiting || trip.over === connectionGeneration(this.machine.id);
      if (newest === null || !goesThere) {
        newest = this.attempt(state.endpoint, method, params, timeoutMs, out, signal, trip);
      }
      return newest;
    };
    // A picture nearly here over the connection before is not thrown away, nor waited for when that one is dead.
    const first = HEAVY_READ_METHODS.has(method)
      ? (await readAlsoOverNew(this.machine.id, ask, {
          usable: ({ kind }) => kind === 'answered',
          file: FILE_READ_METHODS.has(method),
        })).answer
      : await ask();
    if (first.kind === 'answered') return first;
    if (first.kind === 'notSent') return { kind: 'fallBack' };
    // A timed-out request may still be running on the computer; the core decides what follows.
    if (first.timedOut) return unreachable(endpoint, timeoutMessage(machineNameById(this.machine.id)));
    // Replaced by the phone under this request, on a change of network: the new connection is up and the chat's socket
    // opens on it already, which a repair would close again.
    if (!replacedByPhoneSince(this.machine.id, askedAt)) await this.repair();
    if (!retrySafe) return unreachable(endpoint, unreachableMessage(machineNameById(this.machine.id)));
    if (waits) await this.confirmed();
    if (out?.givenUp) return unreachable(endpoint, unreachableMessage(machineNameById(this.machine.id)));
    const repaired = this.state;
    if (repaired.kind === 'socket') {
      const second = await this.attempt(repaired.endpoint, method, params, timeoutMs, out, signal);
      if (second.kind === 'answered') return second;
      if (second.kind === 'lost' && second.timedOut) {
        return unreachable(endpoint, timeoutMessage(machineNameById(this.machine.id)));
      }
    }
    return { kind: 'fallBack' };
  }

  /**
   * Already-established loopback port to this computer's gxserver for passive background work
   * (such as preloading upcoming Inbox Live pages), or null if not currently live.
   * Never calls `ensureConnected`, `startPortForward`, `boxHandshake`, `boxForward`, or `repair()`,
   * so background prefetch cannot dial offline computers, open new SSH channels, or wake sleeping
   * Cloud Boxes.
   */
  async passiveGxserverLocalPort(): Promise<number | null> {
    const state = this.state;
    if (state.kind !== 'socket') return null;
    const { port, localPort, box } = state.endpoint;
    if (!localPort) return null;
    if (box !== undefined) {
      const entry = cloudBoxEntryOfMachine(this.machine.id);
      if (entry === null || !isReachable(entry.box.state)) return null;
      if (box.info.transport === 'direct') {
        const home = homeMachineOf(box.info.boxId);
        if (home === null || !(await GhostexNative.isConnected(home.id).catch(() => false))) return null;
        const forwards = await GhostexNative.listPortForwards(home.id).catch(() => []);
        if (!forwards.some((f) => f.localPort === localPort)) return null;
      }
      return state === this.state && state.endpoint.localPort === localPort ? localPort : null;
    }
    if (!(await GhostexNative.isConnected(this.machine.id).catch(() => false))) return null;
    const stands = await gxserverPortStands(this.machine.id, port, localPort);
    if (state !== this.state || state.endpoint.localPort !== localPort || !stands) {
      return null;
    }
    return localPort;
  }

  /**
   * Passive, non-dialing, non-repairing HTTP request over an already-established forward.
   * Never calls `ensureConnected`, `startPortForward`, `boxForward`, or `repair()`, so background
   * prefetches cannot dial offline computers, open new forwards, trigger reconnect storms, or
   * probe paused/stopped Cloud Boxes. `signal` calls it off.
   */
  async passiveRequest(
    method: string,
    params: unknown,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<LinkAnswer> {
    const state = this.state;
    if (state.kind !== 'socket') return { kind: 'fallBack' };
    const { port, localPort, box } = state.endpoint;
    if (!localPort) return { kind: 'fallBack' };
    if (box !== undefined) {
      const entry = cloudBoxEntryOfMachine(this.machine.id);
      if (entry === null || !isReachable(entry.box.state)) return { kind: 'fallBack' };
      if (box.info.transport === 'direct') {
        const home = homeMachineOf(box.info.boxId);
        if (home === null || !(await GhostexNative.isConnected(home.id).catch(() => false))) {
          return { kind: 'fallBack' };
        }
        const forwards = await GhostexNative.listPortForwards(home.id).catch(() => []);
        if (!forwards.some((f) => f.localPort === localPort)) return { kind: 'fallBack' };
      }
    } else {
      if (!(await GhostexNative.isConnected(this.machine.id).catch(() => false))) return { kind: 'fallBack' };
      const stands = await gxserverPortStands(this.machine.id, port, localPort);
      if (state !== this.state || state.endpoint.localPort !== localPort || !stands) {
        return { kind: 'fallBack' };
      }
    }
    if (state !== this.state || state.endpoint.localPort !== localPort) return { kind: 'fallBack' };
    if (signal?.aborted) return { kind: 'fallBack' };
    const result = await this.attemptOnce(state.endpoint, method, params, timeoutMs, localPort, undefined, signal);
    if (state !== this.state || result.kind !== 'answered') return { kind: 'fallBack' };
    return result;
  }

  /** Device checks observe the existing link. Never run request's repair or token recovery. */
  async deviceChecks(trial?: ConfirmedTrial): Promise<RpcAnswer | null> {
    if (trial || aheadOfSsh(this.machine.id)) await this.confirmed();
    const state = this.state;
    if (state.kind !== 'socket' || state.endpoint.box) return null;
    // startPortForward can replace a listener. Only use the existing pair
    // of ports established for this authenticated endpoint.
    const { port, localPort } = state.endpoint;
    if (!localPort) return null;
    const deadline = Date.now() + (trial ? 45_000 : 18_000);
    const stands = await gxserverPortStands(this.machine.id, port, localPort);
    if (state !== this.state || state.endpoint.localPort !== localPort || !stands) return null;
    const remaining = deadline - Date.now();
    if (remaining <= 0) return null;
    const result = await this.attemptOnce(
      state.endpoint,
      trial ? 'deviceAgentTrial' : 'deviceChecks',
      trial ?? { check: true, offerTrial: true },
      remaining,
      localPort,
    );
    if (state !== this.state) return null;
    return result.kind === 'answered' ? result.answer : null;
  }

  /** `request` for a caller with no exec route of its own: a fall-back answers `unreachable`. */
  async rpc(method: string, params: unknown, timeoutMs: number): Promise<RpcAnswer> {
    const sent = await this.request(method, params, timeoutMs);
    if (sent.kind === 'answered') return sent.answer;
    const message = unreachableMessage(machineNameById(this.machine.id));
    return { error: { code: 'unreachable', message, endpoint: `/api/${method}` } };
  }

  /**
   * One HTTP attempt through the forward, sent again while gxserver answers that it is still
   * starting (HTTP 503 `serverStarting`), after the delay it advises and within `timeoutMs`: such a
   * request used to wait in the starting gxserver's listen backlog, and nothing ran behind that
   * answer, so a resend cannot run it twice (the rule: packages/gx-protocol/src/starting.rs).
   */
  private async attempt(
    endpointInfo: Endpoint,
    method: string,
    params: unknown,
    timeoutMs: number,
    out?: SendOut,
    signal?: AbortSignal,
    trip?: Trip,
  ): Promise<Attempt> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const left = Math.max(1, deadline - Date.now());
      const result = await this.attemptOnce(endpointInfo, method, params, left, undefined, out, signal, trip);
      const retryAfterMs = result.kind === 'answered' ? result.startingRetryAfterMs : undefined;
      if (retryAfterMs === undefined || Date.now() + retryAfterMs >= deadline) return result;
      await new Promise((resolve) => setTimeout(resolve, retryAfterMs));
    }
  }

  /** The way there over the connection in use, also when that one took the place of another while this waited for it. */
  private async newestWay(endpointInfo: Endpoint, trip: Trip): Promise<number> {
    trip.waiting = true;
    try {
      for (;;) {
        const generation = connectionGeneration(this.machine.id);
        const localPort = await this.forward(endpointInfo);
        if (generation !== connectionGeneration(this.machine.id)) continue;
        trip.over = generation;
        return localPort;
      }
    } finally {
      trip.waiting = false;
    }
  }

  private async attemptOnce(
    endpointInfo: Endpoint,
    method: string,
    params: unknown,
    timeoutMs: number,
    observedPort?: number,
    out?: SendOut,
    signal?: AbortSignal,
    trip?: Trip,
  ): Promise<Attempt & { startingRetryAfterMs?: number }> {
    const endpoint = `/api/${method}`;
    let localPort: number;
    try {
      const way = trip === undefined ? () => this.forward(endpointInfo) : () => this.newestWay(endpointInfo, trip);
      localPort = observedPort ?? (await way());
    } catch {
      return { kind: 'notSent' };
    }
    // Taken back while this waited for the way there, which can take a whole dial.
    if (out?.givenUp) return { kind: 'notSent' };
    if (signal?.aborted) return { kind: 'lost', timedOut: true };
    const controller = new AbortController();
    let timer = setTimeout(() => controller.abort(), timeoutMs);
    const calledOff = (): void => controller.abort();
    signal?.addEventListener('abort', calledOff);
    const askedAt = Date.now();
    const heavy = HEAVY_READ_METHODS.has(method);
    const transfer = heavy
      ? beginLinkTransfer(this.machine.id, timeoutMs, FILE_READ_METHODS.has(method) ? 'file' : 'answer')
      : null;
    const ended = transfer ?? noteAsked(this.machine.id);
    let firstPieceAt: number | null = null;
    const signOfRead = (): void => {
      if (method !== 'readSessionChat') return;
      const { projectId, sessionId } = params as { projectId: string; sessionId: string };
      this.readsCame.set(followerKey(projectId, sessionId), Date.now());
    };
    // While its pieces arrive it is only slow, however long it takes.
    const came = (bytes: number): void => {
      firstPieceAt ??= Date.now();
      signOfRead();
      transfer?.came(bytes);
      clearTimeout(timer);
      const left = Math.max(askedAt + timeoutMs - Date.now(), TRANSFER_SILENCE_MS);
      timer = setTimeout(() => controller.abort(), left);
    };
    let cut = false;
    const cutOff = (): void => {
      cut = true;
      controller.abort();
    };
    if (!heavy && observedPort === undefined && this.retrySafe(method, params, endpointInfo)) {
      this.repeatable.add(cutOff);
    }
    const settled = this.suspectUnlessAnswered('a chat request got no answer');
    try {
      const response = await fetch(`http://127.0.0.1:${localPort}${endpoint}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${endpointInfo.authToken}`,
          'Content-Type': 'application/json',
          [PROTOCOL_HEADER]: String(PROTOCOL_VERSION),
          ...(endpointInfo.capabilities.includes(LINK_COMPRESSION_CAPABILITY) ? { [COMPRESS_HEADER]: 'gzip' } : {}),
        },
        body: JSON.stringify({ protocolVersion: PROTOCOL_VERSION, params: params ?? {} }),
        signal: controller.signal,
      });
      signOfRead();
      const text = await (transfer === null ? response.text() : answerText(response, came));
      signOfRead();
      ended(true, text.length);
      if (observedPort === undefined && !replacedByPhoneSince(this.machine.id, askedAt)) this.heard();
      // A refused token means gxserver issued a new one; the next request asks for it.
      if (response.status === 401 && observedPort === undefined) {
        const machine = this.machine;
        refusedTokenListeners.forEach((listener) => listener(machine, endpointInfo.authToken));
        forgetCachedServerEndpoint(this.machine.id);
        this.recheck();
      }
      let envelope: Record<string, unknown> | null = null;
      try {
        const parsed = JSON.parse(text) as unknown;
        if (typeof parsed === 'object' && parsed !== null) envelope = parsed as Record<string, unknown>;
      } catch {
        // Answered below.
      }
      if (envelope === null) {
        const message = `Ghostex on ${machineNameById(this.machine.id)} sent an answer the phone couldn't read.`;
        return { kind: 'answered', answer: { error: { code: null, message, endpoint } } };
      }
      if (envelope.ok === false) {
        const error = {
          code: typeof envelope.error === 'string' ? envelope.error : null,
          message:
            typeof envelope.message === 'string'
              ? envelope.message
              : "Ghostex on the computer couldn't do that. Try again.",
          endpoint,
          approval:
            typeof envelope.approval === 'object' && envelope.approval !== null
              ? (envelope.approval as { id?: string; summary?: string; status?: string })
              : null,
          problem: readRpcProblem(envelope),
        };
        const startingRetryAfterMs =
          response.status === 503 && envelope.product === 'gxserver' && envelope.error === 'serverStarting'
            ? Math.min(2_000, Math.max(50, typeof envelope.retryAfterMs === 'number' ? envelope.retryAfterMs : 250))
            : undefined;
        return { kind: 'answered', answer: { error }, startingRetryAfterMs };
      }
      if (!response.ok || envelope.ok !== true) {
        // CDXC:Notices 2026-11-06: no program name or HTTP code in the chat (Q1410, Q1412).
        console.warn(`[machine-link] ${endpoint} answered HTTP ${response.status}`);
        const message = "Ghostex on the computer didn't answer properly. Check that it's open there, then try again.";
        return { kind: 'answered', answer: { error: { code: null, message, endpoint } } };
      }
      const result = envelope.result ?? null;
      if (method === 'readSessionChat' && typeof result === 'object' && result !== null) {
        const ms = Date.now() - (firstPieceAt ?? askedAt + WAY_AND_WORK_MS);
        const firstMs = firstPieceAt === null ? undefined : firstPieceAt - askedAt;
        readCosts.set(result, { bytes: text.length, ms: Math.max(0, ms), firstMs });
      }
      return { kind: 'answered', answer: { result, error: null } };
    } catch (error) {
      // The raw OkHttp text ("unexpected end of stream on http://127.0.0.1:…") is for logcat only.
      console.warn(`[chat-link] ${method} lost: ${errorMessage(error)}`);
      return { kind: 'lost', timedOut: controller.signal.aborted && !cut };
    } finally {
      settled();
      ended(false);
      signal?.removeEventListener('abort', calledOff);
      this.repeatable.delete(cutOff);
      clearTimeout(timer);
    }
  }

  // ---- the socket --------------------------------------------------------------------------------

  /**
   * Follows a conversation with at least `limit` messages. The first follow subscribes it on the
   * wire; a repeat only records the wider window for the next (re)subscribe, `ChatStreams::follow`'s
   * rule.
   */
  follow(
    projectId: string,
    sessionId: string,
    limit: number,
    onFrame: (frame: Record<string, unknown>, rawJson?: string) => void,
    unseen = false,
    /** `waits`: the chat is asked for once `followFrom` says from where. */
    from?: 'waits' | StreamPlace,
  ): void {
    const key = followerKey(projectId, sessionId);
    const existing = this.followers.get(key);
    if (existing !== undefined) {
      existing.limit = Math.max(existing.limit, limit);
      existing.onFrame = onFrame;
      return;
    }
    const follower: Follower = { projectId, sessionId, limit, onFrame, from };
    this.followers.set(key, follower);
    if (!unseen) noteChatAttention();
    // The chat is not live until the socket opens (`silentSince`).
    if (!this.socketOpen) this.setSilence(this.silence ?? Date.now());
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (this.socketOpen) this.subscribe([follower]);
    else this.ensureSocket();
  }

  /**
   * A chat followed with `waits` is asked for now: from the place its first read ended at, or all of it where that read
   * named none.
   *
   * CDXC:SessionChat 2027-01-02 WHY: gxserver has one follower a chat for all apps, whose window only grows. With the
   * chat open on the computer too, a subscribe for 40 rows brought all 300 (15.1.0, 15.2.0).
   */
  followFrom(projectId: string, sessionId: string, place?: StreamPlace): void {
    const follower = this.followers.get(followerKey(projectId, sessionId));
    if (follower?.from !== 'waits') return;
    follower.from = place;
    if (this.socketOpen) this.subscribe([follower]);
  }

  /** When something of the answer to one of a chat's reads last came in. */
  private readonly readsCame = new Map<string, number>();
  readCameAt(projectId: string, sessionId: string): number | undefined {
    return this.readsCame.get(followerKey(projectId, sessionId));
  }

  /** Whether it is asked for later: its first read is still out, or the socket hasn't said whose place that names. */
  private asksLater({ from, position }: Follower): boolean {
    if (from === undefined || position !== undefined) return false;
    return from === 'waits' || (this.serverId === null && this.resumes());
  }

  private resumes(): boolean {
    return this.capabilities()?.includes(CHAT_RESUME_CAPABILITY) === true;
  }

  /** Asks the open socket for these chats, but for those asked for later. */
  private subscribe(followers: Follower[], carried?: ReadonlyMap<string, string>): void {
    let asked = false;
    for (const follower of followers) {
      if (this.asksLater(follower)) continue;
      asked = true;
      const message = this.subscribeMessage(follower);
      if (carried?.get(followerKey(follower.projectId, follower.sessionId)) !== message) this.send(message);
    }
    if (asked) this.oweSnapshot();
  }

  /** Subscribes a followed conversation again, which makes gxserver send a fresh snapshot. */
  refresh(projectId: string, sessionId: string): void {
    const follower = this.followers.get(followerKey(projectId, sessionId));
    if (follower === undefined) return;
    // Clear the stored stream cursor so `subscribeMessage` omits `resume` and gxserver sends a
    // fresh authoritative snapshot + resets its per-socket `coordinatorThreadsPatch` base
    // (matching desktop `native.rs` and `web.rs`).
    follower.position = undefined;
    follower.from = undefined;
    if (this.socketOpen) this.subscribe([follower]);
  }

  /** Stops following a conversation. The socket closes a while after its last follower leaves. */
  unfollow(projectId: string, sessionId: string): void {
    const key = followerKey(projectId, sessionId);
    this.readsCame.delete(key);
    if (!this.followers.delete(key)) return;
    if (this.followers.size === 0) this.setSilence(null);
    if (this.socketOpen) this.send(JSON.stringify({ type: 'unsubscribeSessionChat', projectId, sessionId }));
    if (this.followers.size > 0 || this.idleTimer !== null) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.followers.size === 0) this.closeSocket();
    }, IDLE_CLOSE_MS);
  }

  /**
   * The subscribes the socket's own request can bring, by follower: gxserver answers them with the socket, one round
   * trip sooner than a message sent once it is open. None for a gxserver that would not read them.
   */
  private carriedSubscribes(endpoint: Endpoint): Map<string, string> {
    const carried = new Map<string, string>();
    if (!endpoint.capabilities.includes(FIRST_MESSAGES_CAPABILITY)) return carried;
    let chars = 2;
    for (const [key, follower] of this.followers) {
      if (this.asksLater(follower)) continue;
      const message = this.subscribeMessage(follower);
      chars += message.length + 1;
      if (carried.size === MAX_FIRST_MESSAGES || chars > MAX_FIRST_CHARS) break;
      carried.set(key, message);
    }
    return carried;
  }

  private subscribeMessage(follower: Follower): string {
    const { from, position } = follower;
    const { serverId } = this;
    const place = position ?? (typeof from === 'object' && serverId !== null ? { serverId, ...from } : undefined);
    const resume = place !== undefined && this.resumes() ? { resume: place } : {};
    return JSON.stringify({
      type: 'subscribeSessionChat',
      projectId: follower.projectId,
      sessionId: follower.sessionId,
      limit: follower.limit,
      ...resume,
      // CDXC:SessionChat 2026-11-10: a coordinator's thread list arrives as what changed, which this
      // build's chat core rebuilds (gx-chat-core session/thread_patch.rs). An older gxserver ignores it.
      coordinatorThreadsPatch: true,
    });
  }

  private send(message: string): void {
    try {
      this.socket?.send(message);
    } catch {
      // A socket that cannot send is closing; its close handler reconnects and resubscribes.
    }
  }

  /** Opens the socket when a chat follows this computer and none is open or opening. */
  private ensureSocket(): void {
    if (this.followers.size === 0 || this.socket !== null || this.connecting || this.retryTimer !== null) return;
    void this.connect();
  }

  /**
   * Starts opening the chat WebSocket ahead of `follow()` when the socket route is already
   * established, so the WS upgrade completes in parallel with `readComposerBoot` + WASM start
   * and the first chat to open finds it there.
   */
  warmSocket(): void {
    if (this.state.kind !== 'socket' || this.socket !== null || this.connecting || this.retryTimer !== null) return;
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    void this.connect({ allowWarm: true });
  }

  /** gxserver answers again after it stopped (remote/serverReturn.ts): the waits from before are over. */
  serverAnswers(): void {
    const { state } = this;
    if (state.kind === 'probing') {
      // This handshake may have asked before gxserver was back.
      void state.done.then((route) => {
        if (route === 'unavailable') this.serverAnswers();
      });
      return;
    }
    if (state.kind === 'unavailable') this.forgetRoute();
    this.reconnectNow();
  }

  /** Back in the foreground, or SSH just reconnected: try at once instead of waiting out the ladder. */
  private reconnectNow(): void {
    if (this.socket !== null || this.connecting || this.followers.size === 0) return;
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.failedOpens = 0;
    void this.connect();
  }

  /**
   * CDXC:RemoteMachines 2026-10-16 WHY:
   * iOS suspends the app's sockets in the background, and one it killed there can still read as
   * open on return, so the chat sat on a socket that would never deliver another frame. Back from
   * the background every follower subscribes again (gxserver answers each with a fresh snapshot,
   * which also replaces anything missed while suspended); a socket that sends nothing within
   * `RESUME_ANSWER_MS` is dropped and a new one opened. From a gxserver that takes the first
   * messages with the request, a second socket already starts after `RIVAL_AFTER_MS`, and the one
   * that speaks first stays.
   */
  private checkResumedSocket(): void {
    if (!this.socketOpen) {
      this.replaceSocket();
      return;
    }
    for (const follower of this.followers.values()) {
      if (!this.asksLater(follower)) this.send(this.subscribeMessage(follower));
    }
    if (this.resumeTimer !== null) clearTimeout(this.resumeTimer);
    const generation = this.socketGeneration;
    this.resumeTimer = setTimeout(() => {
      this.resumeTimer = null;
      if (generation === this.socketGeneration) void this.openRival(generation);
    }, RIVAL_AFTER_MS);
  }

  /** A second socket opened beside one that says nothing after a return to the app (`openRival`). */
  private readonly rivals = new Map<WebSocket, () => void>();

  /**
   * Opens a second socket beside the one that has not answered, and keeps whichever gxserver speaks on first. A socket
   * the background killed is replaced after one opening instead of a fixed wait, and one that is only slow is not lost.
   * A gxserver that takes no subscribes with the request would send nothing on the second one, so there the first one
   * is dropped after `RESUME_ANSWER_MS`, as before.
   */
  private async openRival(generation: number): Promise<void> {
    const state = this.state;
    const waited = Date.now();
    const answered = () => generation !== this.socketGeneration || this.lastHeardAt > waited;
    if (state.kind === 'socket' && state.endpoint.capabilities.includes(FIRST_MESSAGES_CAPABILITY)) {
      try {
        const localPort = await this.forward(state.endpoint);
        if (!answered() && this.state === state && this.followers.size > 0) {
          this.race(localPort, state.endpoint, generation);
        }
      } catch {
        // No way there now: the wait below ends in the ordinary reconnect.
      }
    }
    // Another return to the app meanwhile times its own wait.
    if (answered() || this.resumeTimer !== null) return;
    this.resumeTimer = setTimeout(
      () => {
        this.resumeTimer = null;
        if (generation === this.socketGeneration) this.replaceSocket();
      },
      Math.max(0, RESUME_ANSWER_MS - RIVAL_AFTER_MS - (Date.now() - waited)),
    );
  }

  /** The race itself: the second socket takes over at its first frame, and is dropped when the first one speaks. */
  private race(localPort: number, endpoint: Endpoint, generation: number): void {
    // While the phone moves, an earlier one may be about to bring the chat as well.
    if (!this.moving) this.dropRivals();
    const { socket, carried } = this.dial(localPort, endpoint);
    const { moves } = this;
    const owed = this.moving ? beginLinkTransfer(this.machine.id, SNAPSHOT_TRANSFER_MAX_MS) : () => undefined;
    this.rivals.set(socket, () => owed(false));
    // Also outside a move: one may begin before this socket has said anything.
    const inflater = endpoint.capabilities.includes(LINK_COMPRESSION_CAPABILITY) ? new FrameInflater() : null;
    const came: WebSocketMessageEvent[] = [];
    const lost = () => {
      this.rivals.delete(socket);
      owed(false);
    };
    socket.onclose = lost;
    socket.onmessage = (event: WebSocketMessageEvent) => {
      if (!this.rivals.has(socket)) return;
      came.push(event);
      // The first one may be about to bring its chat: only a chat is worth more than that.
      if (this.moving && !bringsChat(frameText(event.data, inflater))) return;
      this.rivals.delete(socket);
      owed(true);
      if (generation !== this.socketGeneration) {
        socket.close();
        return;
      }
      logAppEvent(`Chat link: ${this.machine.id} moved to a new socket, the old one said nothing`);
      this.closeSocket();
      this.adopt(socket, carried, localPort, endpoint);
      // Its own connection was replaced as well meanwhile: it moves on once it has brought its chat.
      this.moving = moves !== this.moves;
      socket.onopen?.(event as unknown as Event);
      for (const each of came) socket.onmessage?.(each as unknown as MessageEvent);
    };
  }

  /**
   * SSH has a new connection while the one before runs on: what may simply go out again does so over the new one now.
   *
   * CDXC:RemoteMachines 2027-01-01 WHY: this took place only where the chat had a socket to move. Without one, five
   * requests on a connection that had died kept the five places the phone has for a computer, and a message waited
   * 13.5 s for one.
   */
  private askAgainOverNew(): void {
    if (oldConnectionRuns(this.machine.id)) for (const cutOff of [...this.repeatable]) cutOff();
  }

  /**
   * SSH has a new connection. What may simply go out again does so over it at once. While the connection before runs on
   * and still owes a chat, its socket stays and a second one opens over the new connection: whichever brings a chat first
   * counts, so a snapshot that is nearly here is not asked for again on every change, and a dead connection holds up
   * nothing (src/remote/oldConnection.ts). A gxserver that takes no subscribes with the request would send nothing on the
   * second one, so there the socket is replaced at once.
   */
  private moveOver(): void {
    const { state } = this;
    this.moves += 1;
    this.askAgainOverNew();
    if (
      !oldConnectionRuns(this.machine.id) ||
      this.owedSnapshot === null ||
      !this.socketOpen ||
      state.kind !== 'socket' ||
      !state.endpoint.capabilities.includes(FIRST_MESSAGES_CAPABILITY)
    ) {
      this.replaceSocket();
      return;
    }
    this.moving = true;
    const generation = this.socketGeneration;
    void this.forward(state.endpoint).then(
      (localPort) => {
        if (this.moving && generation === this.socketGeneration && this.state === state) {
          this.race(localPort, state.endpoint, generation);
        }
      },
      // The old socket stays; when it ends, the ordinary reconnect follows.
      () => undefined,
    );
  }

  private dropRivals(): void {
    const rivals = [...this.rivals];
    this.rivals.clear();
    for (const [rival, ended] of rivals) {
      ended();
      try {
        rival.close();
      } catch {
        // Already closed.
      }
    }
  }

  /** Drops the current socket without waiting for its close and opens a fresh one now. */
  private replaceSocket(): void {
    this.closeSocket();
    this.reconnectNow();
  }

  private async connect(options: { allowWarm?: boolean } = {}): Promise<void> {
    if (this.connecting || !mayReconnect(this.machine.id)) return;
    this.connecting = true;
    try {
      const route = await this.route();
      // A computer that turned out to be old: its followers move to the exec long poll themselves.
      if (route === 'legacy' || (this.followers.size === 0 && options.allowWarm !== true)) return;
      const state = this.state;
      if (route !== 'socket' || state.kind !== 'socket') {
        if (this.followers.size > 0) this.openFailed();
        return;
      }
      let localPort: number;
      try {
        localPort = await this.forward(state.endpoint);
      } catch {
        if (this.followers.size > 0) this.openFailed();
        return;
      }
      if (this.followers.size === 0 && options.allowWarm !== true) return;
      if (this.state !== state) {
        // The endpoint was asked for again meanwhile: the socket opens on the new one.
        this.connecting = false;
        return await this.connect(options);
      }
      this.open(localPort, state.endpoint);
    } finally {
      this.connecting = false;
    }
  }

  private open(localPort: number, endpoint: Endpoint): void {
    const { socket, carried } = this.dial(localPort, endpoint);
    this.adopt(socket, carried, localPort, endpoint);
  }

  /** A new socket to gxserver, and the subscribes its request brings. */
  private dial(localPort: number, endpoint: Endpoint): { socket: WebSocket; carried: Map<string, string> } {
    const deflate = endpoint.capabilities.includes(LINK_COMPRESSION_CAPABILITY);
    const knownCatalog =
      endpoint.capabilities.includes(CATALOG_REVISION_CAPABILITY) && this.modelCatalogRevision !== null
        ? `&catalogRevision=${encodeURIComponent(this.modelCatalogRevision)}`
        : '';
    const cutOutputs = endpoint.capabilities.includes(TOOL_OUTPUT_CUT_CAPABILITY) ? '&toolOutputs=cut' : '';
    const carried = this.carriedSubscribes(endpoint);
    const first = carried.size > 0 ? `&first=${encodeURIComponent(`[${[...carried.values()].join(',')}]`)}` : '';
    const url = `ws://127.0.0.1:${localPort}/api/events?protocolVersion=${PROTOCOL_VERSION}&stream=sessionChat${deflate ? '&encoding=deflate' : ''}${knownCatalog}${cutOutputs}${first}${netLinkQuery(this.machine.id, 'sessionChat', endpoint.capabilities)}`;
    // React Native's WebSocket takes headers, so the token never travels in the URL.
    const socket = new (WebSocket as unknown as HeaderWebSocket)(url, undefined, {
      headers: { Authorization: `Bearer ${endpoint.authToken}`, [PROTOCOL_HEADER]: String(PROTOCOL_VERSION) },
    });
    if (deflate) socket.binaryType = 'arraybuffer';
    return { socket, carried };
  }

  /** Makes `socket` this computer's chat socket. */
  private adopt(socket: WebSocket, carried: Map<string, string>, localPort: number, endpoint: Endpoint): void {
    const generation = ++this.socketGeneration;
    const adoptedAt = Date.now();
    const inflater = endpoint.capabilities.includes(LINK_COMPRESSION_CAPABILITY) ? new FrameInflater() : null;
    this.socket = socket;
    this.besideSsh = isDirectPort(this.machine.id, localPort);
    const step = netSpan(this.machine.id, 'link.socketOpen', {
      stream: 'sessionChat',
      direct: this.besideSsh,
      chats: this.followers.size,
      carried: carried.size,
    });
    socket.onopen = () => {
      step.end('ok');
      if (generation !== this.socketGeneration) return;
      this.setSocketOpen(true);
      this.failedOpens = 0;
      // gxserver has no replay: every open subscribes every follower, and each answers with a
      // fresh snapshot that replaces whatever a dropped socket lost.
      this.subscribe([...this.followers.values()], carried);
      for (const [key, message] of carried) {
        // Left while the socket opened.
        if (this.followers.has(key)) continue;
        const { projectId, sessionId } = JSON.parse(message) as { projectId: string; sessionId: string };
        this.send(JSON.stringify({ type: 'unsubscribeSessionChat', projectId, sessionId }));
      }
      if (this.followers.size === 0 && this.idleTimer === null) {
        // Warmed before `follow()` arrived: close if no follower subscribes within the idle window.
        this.idleTimer = setTimeout(() => {
          this.idleTimer = null;
          if (this.followers.size === 0) this.closeSocket();
        }, IDLE_CLOSE_MS);
      }
    };
    socket.onmessage = (event: WebSocketMessageEvent) => {
      if (generation !== this.socketGeneration) return;
      const text = frameText(event.data, inflater);
      if (text === null) {
        // A deflated frame that does not decode leaves the stream unreadable: a fresh socket resubscribes.
        if (inflater !== null && typeof event.data !== 'string') socket.close();
        return;
      }
      if (this.resumeTimer !== null) {
        clearTimeout(this.resumeTimer);
        this.resumeTimer = null;
      }
      if (!this.moving) this.dropRivals();
      this.heard(this.moving);
      this.receive(text);
      // It brought its chat. The next one resumes from there over the new connection.
      if (this.moving && this.owedSnapshot === null) this.replaceSocket();
    };
    socket.onerror = () => {
      // `onclose` follows and does the work.
    };
    socket.onclose = () => {
      step.end(generation === this.socketGeneration ? 'failed' : 'cancelled');
      if (generation !== this.socketGeneration) return;
      const wasOpen = this.socketOpen;
      // One that ended with a connection the phone replaced is that drop, which is told already.
      if (wasOpen && this.followers.size > 0 && !replacedByPhoneSince(this.machine.id, adoptedAt)) {
        netEvent(this.machine.id, 'drop.detected', { cause: 'socketClosed' });
      }
      this.socket = null;
      this.settleOwedSnapshot(false);
      this.setSocketOpen(false);
      if (this.moving) {
        // The connection before ended without it.
        this.replaceSocket();
        return;
      }
      if (this.followers.size === 0) return;
      if (!wasOpen) gxserverPortFailed(this.machine.id, localPort);
      if (wasOpen) this.scheduleReconnect();
      else this.openFailed();
    };
  }

  private openFailed(): void {
    this.failedOpens += 1;
    if (this.failedOpens >= FAILED_OPENS_BEFORE_RECHECK) {
      this.failedOpens = 0;
      // The same dead listener would refuse every later open too (`repair`).
      void this.repair().then(() => this.scheduleReconnect());
      return;
    }
    this.scheduleReconnect();
  }

  /**
   * The next ladder step. In the background nothing is scheduled (`active` reconnects at once),
   * except for Voice mode's computer, on the slower background steps.
   */
  private scheduleReconnect(): void {
    if (this.retryTimer !== null || this.followers.size === 0 || !mayReconnect(this.machine.id)) return;
    const ladder = foreground() ? RECONNECT_DELAYS_MS : BACKGROUND_RECONNECT_DELAYS_MS;
    const delay = ladder[Math.min(this.failedOpens, ladder.length - 1)];
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.connect();
    }, delay);
  }

  private closeSocket(): void {
    this.moving = false;
    this.dropRivals();
    this.socketGeneration += 1;
    const socket = this.socket;
    this.socket = null;
    this.settleOwedSnapshot(false);
    this.setSocketOpen(false);
    if (this.resumeTimer !== null) {
      clearTimeout(this.resumeTimer);
      this.resumeTimer = null;
    }
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    try {
      socket?.close();
    } catch {
      // Already closed.
    }
  }

  /**
   * Routes one socket message to the chat that follows its conversation: the checks `route` in
   * `wire.rs` makes. A model catalog push is kept for this computer's chats; the
   * `eventStreamReady` header and frames for a conversation unfollowed a moment ago are dropped.
   */
  private receive(text: string): void {
    let frame: Record<string, unknown>;
    try {
      const parsed = JSON.parse(text) as unknown;
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return;
      frame = parsed as Record<string, unknown>;
    } catch {
      return;
    }
    if (frame.type === 'eventStreamReady' && typeof frame.serverId === 'string') {
      const later = this.serverId === null ? [...this.followers.values()].filter((each) => this.asksLater(each)) : [];
      this.serverId = frame.serverId;
      if (later.length > 0) this.subscribe(later);
      return;
    }
    if (frame.type === 'agentModelCatalogChanged' && typeof frame.catalog === 'object' && frame.catalog !== null) {
      this.modelCatalog = frame.catalog;
      this.modelCatalogRevision = typeof frame.catalogRevision === 'string' ? frame.catalogRevision : null;
      for (const listener of this.catalogListeners) listener(frame.catalog);
      return;
    }
    // The chat's view pick, pushed when another device changed it (gxserver session_chat_view.rs):
    // no stream position, handed to the chat that follows the conversation like a frame.
    if (frame.type === 'sessionChatViewChanged') {
      if (typeof frame.projectId === 'string' && typeof frame.sessionId === 'string') {
        this.followers.get(followerKey(frame.projectId, frame.sessionId))?.onFrame(frame);
      }
      return;
    }
    // A resumed subscribe's answer: the frames it missed follow, and the chat keeps what it holds.
    if (frame.type === 'sessionChatResumed') {
      this.settleOwedSnapshot(true);
      return;
    }
    if (
      typeof frame.type !== 'string' ||
      !FRAME_TYPES.has(frame.type) ||
      typeof frame.epoch !== 'number' ||
      typeof frame.seq !== 'number' ||
      typeof frame.serverId !== 'string' ||
      frame.protocolVersion !== PROTOCOL_VERSION ||
      typeof frame.projectId !== 'string' ||
      typeof frame.sessionId !== 'string'
    ) {
      return;
    }
    // A chat frame (never the stream's ready header) is what the socket was asked for.
    this.settleOwedSnapshot(true);
    const follower = this.followers.get(followerKey(frame.projectId, frame.sessionId));
    if (follower === undefined) return;
    const held = follower.position;
    if (
      held === undefined ||
      held.serverId !== frame.serverId ||
      frame.epoch > held.epoch ||
      (frame.epoch === held.epoch && frame.seq > held.seq)
    ) {
      follower.position = { serverId: frame.serverId, epoch: frame.epoch, seq: frame.seq };
    }
    follower.onFrame(frame, text);
  }
}

const links = new Map<string, ChatMachineLink>();

let attentiveAt = 0;

/**
 * Something happened after which a person notices a dead connection: a chat opened, the app came back, the network
 * changed, a finger touched the chat. For `ATTENTIVE_MS` quiet links are asked after `QUIET_MS`, one already quiet for
 * longer at once.
 */
export function noteChatAttention(): void {
  const calm = !attentive();
  attentiveAt = Date.now();
  if (calm) for (const link of links.values()) link.askSooner();
}

function attentive(): boolean {
  return Date.now() - attentiveAt < ATTENTIVE_MS;
}

if (networkChangesHeard(Platform.OS, GhostexNative)) GhostexNative.addListener('onNetworkChanged', noteChatAttention);

// An entry paired again asks its computer for the endpoint again (machines/pairingEpoch.ts).
onPairingChanged((machineId) => links.get(machineId)?.forgetEndpoint());
/*
 * CDXC:RemotePairing 2026-12-30 WHY: a computer first added with SSH details already holds a warm
 * link carrying the shared token. Connecting this phone with that computer's code saves its own
 * device token onto the same entry and calls `notePhonePaired` (machines/pairing.ts), without
 * firing `onPairingChanged` because the computer itself did not change. Forgetting the cached
 * endpoint here ensures the next request shakes hands again with the new device token instead of
 * staying on the shared token (which the server refuses for folder trust and higher levels).
 */
onPhonePaired((machineId) => links.get(machineId)?.forgetEndpoint());

/** The one chat link for a computer, created on first use and kept for the life of the app. */
/** A refusal's `title`, `steps` and `fixSteps` (a remote screen that did not start); `null` without a title. */
export function readRpcProblem(value: Record<string, unknown>): ChatRpcProblem | null {
  const text = (key: string) => (typeof value[key] === 'string' ? (value[key] as string).trim() : '');
  const title = text('title');
  if (title === '') return null;
  return { title, steps: text('steps'), fixSteps: text('fixSteps') };
}

export function chatMachineLink(asked: MachineConnectionTarget): ChatMachineLink {
  // An open chat may still know the address from before.
  const machine = savedMachine(asked);
  let link = links.get(machine.id);
  if (link === undefined) {
    link = new ChatMachineLink(machine);
    links.set(machine.id, link);
  } else {
    link.retarget(machine);
  }
  return link;
}

/** A check must not create or retarget a link, even for a configured machine. */
type ConfirmedTrial = { confirmedAgentTrial: string; confirmation: string };
export function checkExistingDeviceLink(machineId: string, trial?: ConfirmedTrial): Promise<RpcAnswer | null> {
  return links.get(machineId)?.deviceChecks(trial) ?? Promise.resolve(null);
}

export type { ChatMachineLink };
