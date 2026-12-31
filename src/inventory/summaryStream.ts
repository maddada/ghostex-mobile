/**
 * A computer's pushed sessions list: `/api/events?stream=sessionsList` over the chat link's SSH port
 * forward. While it is live, the inventory reads the list from here instead of running
 * `ghostex sessions --json --mobile-summary` over SSH every 5 s (`client.ts`), and a change reaches the
 * list as soon as gxserver sends it.
 *
 * CDXC:StateSync 2026-11-12 DECISION:
 * The user chose to push the sessions list ("push the sessions list over the existing socket") and to keep the poll for
 * every pairing that cannot: "let's please not break things on older versions at all, so we might need to keep both".
 * The stream opens only when the computer's `ghostex server endpoint` lists `sessionsListStream`; otherwise, and
 * whenever this stream is not live (not open yet, no whole list yet, nothing heard for `STALE_MS`, closed), the SSH
 * poll runs exactly as before. A gxserver without that capability would treat the unknown `stream` as its whole event
 * hub, so it is never opened there.
 * SEE-ALSO: server/src/server/sessions_list_stream.rs, src/inventory/summaryPatch.ts
 */

import { GhostexNative } from '../../modules/ghostex-native/src';
import { chatMachineLink, frameText, LINK_COMPRESSION_CAPABILITY } from '../chat/rust/machine-link';
import { knownGxserverPort } from '../chat/rust/serverEndpoint';
import { FrameInflater } from '../remote/inflate';
import type { MachineConnectionTarget } from '../machines/credentials';
import { onPairingChanged, pairingEpoch, samePairing } from '../machines/pairingEpoch';
import { enabledMachines, useMachinesStore } from '../machines/store';
import { netSpan } from '../netlog/netlog';
import { gxserverPortFailed } from '../remote/gxserverPort';
import { askForServer, stopAskingForServer } from '../remote/serverReturn';
import { noteAsked } from '../remote/linkActivity';
import { hasNetFeature } from '../remote/netFeatures';
import { onConnectionReplaced } from '../remote/oldConnection';
import { onSignInRefused } from '../remote/signInRefusal';
import { isCloudBoxMachineId } from '../cloudBoxes/types';
import { isDemoMachine } from '../demo/identity';
import { foldListFrame, type ListState } from './summaryPatch';

export const SESSIONS_LIST_STREAM_CAPABILITY = 'sessionsListStream';
/**
 * CDXC:StateSync 2026-11-12 DECISION: the user asked to fold the Cloud Boxes list into the same push ("ride the same push,
 * same capability rules"). A computer that lists this sends `cloudBoxesList` (the answer of `POST /api/cloudBoxes {action:
 * list}`) on this stream whenever it changes, and `cloudBoxes/sync.ts` reads it instead of asking every 5 s.
 */
const CLOUD_BOXES_PUSH_CAPABILITY = 'cloudBoxesPush';
/** Lists carry a position, and a socket opened with one gets what changed since (summaryPatch.ts). */
const SESSIONS_LIST_RESUME_CAPABILITY = 'sessionsListResume';

/** `GXSERVER_PROTOCOL_VERSION`, as the chat socket speaks it. */
const PROTOCOL_VERSION = 1;
const PROTOCOL_HEADER = 'x-gxserver-protocol-version';
/** gxserver sends at least an alive frame every 20 s; a stream silent longer than this is not trusted. */
const STALE_MS = 45_000;
/** How long a fresh read waits for its answer on the stream before the caller runs the SSH read instead. */
const FRESH_READ_MS = 4_000;
/** How long a normal read waits for the handshake that tells whether the computer pushes its list. */
const HANDSHAKE_WAIT_MS = 4_000;
/**
 * How long it then waits for the opening stream's first list before it reads over SSH.
 *
 * CDXC:StateSync 2026-12-26 WHY: every start read the whole list over SSH beside the handshake and then got it again
 * from the stream. With 3,000 sessions that was 3.8 MB as plain text before the stream's 0.26 MB, the computer built the
 * list twice at once, and both came seconds later than the stream does on its own. Only a stream that says nothing for
 * this long is given up on.
 */
const OPENING_STREAM_WAIT_MS = 12_000;
/**
 * The same wait once a stream here sent nothing in time, and what is left of it when a newer list is wanted. Not for a
 * stream whose socket is open: the computer is making its list, and a copy over SSH only asks it for the same again.
 */
const HURRIED_WAIT_MS = 2_000;
/**
 * After a stream closed, it is opened again no sooner than this (the SSH poll covers the gap), unless its server answers
 * before (`reopenWithServer`).
 */
const REOPEN_AFTER_MS = 5_000;
/** A stream that lasted this long and ended with its server still there is opened again at once. */
const STEADY_STREAM_MS = 30_000;

type HeaderWebSocket = new (
  url: string,
  protocols: string | string[] | undefined,
  options: { headers: Record<string, string> },
) => WebSocket;

export type PushedSummary = {
  /** Folded summary object held by the stream; avoids JSON.stringify + JSON.parse on every delta. */
  summary: Record<string, unknown>;
  /** Monotonic stream+sequence fingerprint; changes only when the computer pushes a new list or delta. */
  fingerprint: string;
  /** Epoch ms when the stream last heard from the computer (change or alive frame). */
  heardAt: number;
  /** Set when it came over the connection before the one in use (`moveStream`). */
  overOld?: true;
};

type Stream = {
  id: number;
  socket: WebSocket | null;
  state: ListState | null;
  /** Monotonic fingerprint (`stream:<id>:<seq>`); changes only when the list does. */
  fingerprint: string | null;
  heardAt: number;
  pendingReads: Map<string, () => void>;
  closed: boolean;
  /** Resolves once the stream delivers its first snapshot (`true`) or closes (`false`). */
  firstReady: Promise<boolean>;
  /** The computer took the socket, so its first list is on the way. */
  opened: boolean;
  startedAt: number;
  resolveFirstReady: (ready: boolean) => void;
  /** The latest `cloudBoxesList` answer, when the computer pushes it. */
  cloudBoxes: unknown;
  pushesCloudBoxes: boolean;
  /** Ends what it still owes on its connection: its first list. */
  owes: ((delivered: boolean, bytes?: number) => void) | null;
  /** It is on the connection before the one in use. */
  overOld: boolean;
};

/** Streams on the connection before the one in use, beside the next one until one of the two brings a list (`moveStream`). */
const leftBehind = new Map<string, Stream>();
const streams = new Map<string, Stream>();
/**
 * The last list of each computer whose stream closed, for the next stream to go on from. Kept only while the app runs.
 * Another computer behind the same entry does not know the position's epoch, so it answers with its own whole list.
 */
const lastLists = new Map<string, ListState>();
const closedAt = new Map<string, number>();
const pendingHandshakes = new Map<string, Promise<void>>();
/** Computers whose stream opened and sent no list in time: waited for only briefly until one comes. */
const silent = new Set<string>();
const hurry = new Map<string, () => void>();
let streamsAllowed = true;
let changeListener: ((machineId: string) => void) | null = null;
let readCounter = 0;
let nextStreamId = 1;

/** Controls whether background handshakes may proactively open pushed streams (tracks `polling`). */
export function setPushedListsAllowed(allowed: boolean): void {
  streamsAllowed = allowed;
}

/** Called with the machine id whenever its pushed list changed. */
export function onPushedListChanged(listener: (machineId: string) => void): void {
  changeListener = listener;
}

function live(stream: Stream | undefined): stream is Stream & { state: ListState; fingerprint: string } {
  return (
    stream !== undefined &&
    !stream.closed &&
    stream.state !== null &&
    stream.fingerprint !== null &&
    stream.socket !== null &&
    Date.now() - stream.heardAt < STALE_MS
  );
}

function close(machineId: string, stream: Stream): void {
  if (stream.closed) return;
  stream.closed = true;
  if (streams.get(machineId) === stream) streams.delete(machineId);
  if (leftBehind.get(machineId) === stream) leftBehind.delete(machineId);
  stream.owes?.(false);
  if (stream.state?.position !== undefined) lastLists.set(machineId, stream.state);
  closedAt.set(machineId, Date.now());
  stream.resolveFirstReady(false);
  for (const resolve of stream.pendingReads.values()) resolve();
  stream.pendingReads.clear();
  try {
    stream.socket?.close();
  } catch {
    // Already closed.
  }
}

/**
 * The pushed list's folded object and fingerprint when the stream is live, else null (and the stream is opened
 * in the background when this computer offers it, for the next read).
 */
export function pushedSummary(machine: MachineConnectionTarget): PushedSummary | null {
  const stream = streams.get(machine.id);
  if (live(stream)) {
    return pushedBy(stream);
  }
  if (stream !== undefined && stream.socket !== null && stream.fingerprint !== null) close(machine.id, stream);
  ensureStream(machine);
  return null;
}

/**
 * Like `pushedSummary`, but waits for the list of a stream that is on its way: for the handshake that tells whether the
 * computer pushes its list at all, then for the first list of the stream it opened, instead of reading the whole list
 * over SSH beside it. Null at once for a computer that does not push.
 */
export async function pushedSummaryOrWait(machine: MachineConnectionTarget): Promise<PushedSummary | null> {
  const immediate = pushedSummary(machine);
  if (immediate !== null) return immediate;
  const hurried = new Promise<void>((resolve) => {
    hurry.set(machine.id, () =>
      setTimeout(() => {
        if (streams.get(machine.id)?.opened !== true) resolve();
      }, HURRIED_WAIT_MS),
    );
  });
  const handshake = pendingHandshakes.get(machine.id);
  if (handshake !== undefined) await within(Promise.race([handshake, hurried]), HANDSHAKE_WAIT_MS);
  const stream = streams.get(machine.id);
  if (stream === undefined || stream.closed) return null;
  if (!live(stream)) {
    if (stream.state !== null) return null;
    await within(
      Promise.race([stream.firstReady, hurried]),
      silent.has(machine.id) ? HURRIED_WAIT_MS : OPENING_STREAM_WAIT_MS,
    );
    if (!stream.closed && stream.state === null) silent.add(machine.id);
    // Its endpoint was not confirmed: the stream that opens on the new one brings the list.
    if (stream.closed && pendingHandshakes.has(machine.id)) return pushedSummaryOrWait(machine);
  }
  const latest = streams.get(machine.id);
  if (!live(latest)) return null;
  return pushedBy(latest);
}

/** The first list of the computer's stream that is still opening, whenever it comes; never settles when none does. */
export function firstPushedSummary(machineId: string): Promise<PushedSummary> {
  return new Promise((resolve) => {
    const stream = streams.get(machineId);
    if (stream === undefined || stream.state !== null) return;
    void stream.firstReady.then(() => {
      const latest = live(stream) ? stream : streams.get(machineId);
      if (live(latest)) resolve(pushedBy(latest));
    });
  });
}

/** The user did something whose result this computer's read under way has to show: it waits for a pushed list no longer. */
export function hurryPushedList(machineId: string): void {
  hurry.get(machineId)?.();
}

/** Resolves once `promise` settled or `ms` passed, whichever is first. */
async function within(promise: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  try {
    await Promise.race([promise, timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Asks gxserver to build the list now and waits for the answer: the list after something the user just did.
 * Null when the stream is not live or did not answer in time, so the caller reads over SSH.
 */
export async function pushedSummaryFresh(machine: MachineConnectionTarget): Promise<PushedSummary | null> {
  const stream = streams.get(machine.id);
  if (stream !== undefined && stream.opened && stream.state === null) {
    await within(stream.firstReady, silent.has(machine.id) ? HURRIED_WAIT_MS : OPENING_STREAM_WAIT_MS);
    if (!stream.closed && stream.state === null) silent.add(machine.id);
  }
  if (!live(stream)) return pushedSummary(machine);
  readCounter += 1;
  const requestId = `r${readCounter}`;
  const answered = await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      stream.pendingReads.delete(requestId);
      resolve(false);
    }, FRESH_READ_MS);
    stream.pendingReads.set(requestId, () => {
      clearTimeout(timer);
      resolve(true);
    });
    try {
      stream.socket?.send(JSON.stringify({ type: 'readSessionsList', requestId }));
    } catch {
      stream.pendingReads.delete(requestId);
      clearTimeout(timer);
      resolve(false);
    }
  });
  return answered && live(stream) && streams.get(machine.id) === stream ? pushedBy(stream) : null;
}

/**
 * The computer's Cloud Boxes list as its stream last pushed it (`{boxes, machines}`), or undefined when it does not push it
 * or the stream is not live; the caller then asks for it.
 */
export function pushedCloudBoxes(machineId: string): unknown {
  const stream = streams.get(machineId);
  if (!live(stream) || !stream.pushesCloudBoxes) return undefined;
  return stream.cloudBoxes;
}

/**
 * Closes every stream: the app left the foreground or the poll stopped. Clears the error-reopen cooldown
 * so a quick return to the foreground (< 5 s) reopens the pushed stream instead of falling back to SSH CLI polls.
 */
export function closePushedLists(): void {
  stopAskingForServer();
  for (const [machineId, stream] of [...streams.entries(), ...leftBehind.entries()]) {
    close(machineId, stream);
    closedAt.delete(machineId);
  }
}

/**
 * The phone moved to a new connection. The next stream opens over that one and goes on from the last list. One whose first
 * list is still on its way over the connection in `old` stays for it: on a slow link it may be nearly here. So does one
 * that has its list, until either brings what is new: after a change of network the old connection can be the first. Only
 * where the app build sees the bytes that come in; others measure the line to know whether the old one lives, which would
 * hold up the new list.
 */
function moveStream(machineId: string, old: string | null): void {
  const stream = streams.get(machineId);
  if (stream === undefined || stream.socket === null) return;
  const machine = enabledMachines(useMachinesStore.getState()).find(({ id }) => id === machineId);
  if (old !== null && stream.opened && (stream.state === null || hasNetFeature('linkPing'))) {
    const before = leftBehind.get(machineId);
    if (before !== undefined) close(machineId, before);
    stream.overOld = true;
    streams.delete(machineId);
    leftBehind.set(machineId, stream);
    if (stream.state !== null) {
      if (stream.state.position !== undefined) lastLists.set(machineId, stream.state);
      // A fresh read is asked over the new connection instead.
      for (const resolve of stream.pendingReads.values()) resolve();
      stream.pendingReads.clear();
      stream.owes = noteAsked(machineId, old);
    }
  } else close(machineId, stream);
  closedAt.delete(machineId);
  if (machine !== undefined) ensureStream(machine);
}

/** `stream` brought its first list: the other one of the two that ran beside each other is not needed any more. */
function firstOfTwo(machineId: string, stream: Stream): void {
  const old = leftBehind.get(machineId);
  if (old === undefined) return;
  if (old !== stream) {
    // Whoever waited for its list finds it on the new one.
    close(machineId, old);
    closedAt.delete(machineId);
    return;
  }
  leftBehind.delete(machineId);
  const next = streams.get(machineId);
  streams.set(machineId, stream);
  if (next !== undefined) {
    next.closed = true;
    next.owes?.(false);
    next.socket?.close();
    void stream.firstReady.then(() => next.resolveFirstReady(true));
  }
  // Read by those who waited for it first; then the next stream goes on from this list over the new connection.
  setTimeout(() => {
    if (streams.get(machineId) === stream) moveStream(machineId, null);
  }, 0);
}

onConnectionReplaced(moveStream);

/** What `stream` holds, for a reader. */
function pushedBy(stream: Stream & { state: ListState; fingerprint: string }): PushedSummary {
  const { state, fingerprint, heardAt, overOld } = stream;
  return { summary: state.summary, fingerprint, heardAt, ...(overOld ? { overOld } : {}) };
}

/** The computer answers again: its list's next read opens a stream at once, however lately the last one ended. */
export function endPushedListPause(machineId: string): void {
  closedAt.delete(machineId);
  triedEarlyAt.delete(machineId);
}

/** Closes one computer's stream (removed, re-paired). */
export function closePushedList(machineId: string): void {
  stopAskingForServer(machineId);
  for (const stream of [streams.get(machineId), leftBehind.get(machineId)]) if (stream !== undefined) close(machineId, stream);
  lastLists.delete(machineId);
  lastPorts.delete(machineId);
}

onPairingChanged((machineId) => {
  lastLists.delete(machineId);
  lastPorts.delete(machineId);
});

// A list it already sent must not cover what the refusal shows.
onSignInRefused(closePushedList);

function ensureStream(machine: MachineConnectionTarget): void {
  if (!streamsAllowed || streams.has(machine.id) || isCloudBoxMachineId(machine.id) || isDemoMachine(machine)) return;
  if (Date.now() - (closedAt.get(machine.id) ?? 0) < REOPEN_AFTER_MS) return;
  const link = chatMachineLink(machine);
  const port = knownGxserverPort(machine.id);
  if (port !== null) lastPorts.set(machine.id, port);
  /** No stream came about though the computer is connected: its server may just be restarting. */
  const noStream = async (): Promise<void> => {
    if (link.routeBusy() || !(await GhostexNative.isConnected(machine.id).catch(() => false))) return;
    reopenWithServer(machine.id, { opened: false, startedAt: Date.now() }, false);
  };
  const capabilities = link.capabilities();
  if (capabilities === null) {
    // The handshake (one `ghostex server endpoint`, shared with chats and the notification feed) has not run yet.
    // Open the stream as soon as it finishes instead of waiting for the next 5s poll tick to run another SSH summary.
    if (!pendingHandshakes.has(machine.id)) {
      const handshake = link
        .route()
        .then((route) => {
          if (route === 'socket' && streamsAllowed) ensureStream(machine);
          else if (route === 'unavailable') return noStream();
        })
        .catch(() => undefined)
        .finally(() => pendingHandshakes.delete(machine.id));
      pendingHandshakes.set(machine.id, handshake);
    }
    return;
  }
  if (!capabilities.includes(SESSIONS_LIST_STREAM_CAPABILITY)) return;
  let resolveFirstReady!: (ready: boolean) => void;
  const firstReady = new Promise<boolean>((resolve) => {
    resolveFirstReady = resolve;
  });
  const stream: Stream = {
    id: nextStreamId++,
    socket: null,
    state: null,
    fingerprint: null,
    heardAt: 0,
    pendingReads: new Map(),
    closed: false,
    firstReady,
    resolveFirstReady,
    opened: false,
    startedAt: Date.now(),
    cloudBoxes: undefined,
    pushesCloudBoxes: capabilities.includes(CLOUD_BOXES_PUSH_CAPABILITY),
    owes: null,
    overOld: false,
  };
  streams.set(machine.id, stream);
  const epoch = pairingEpoch(machine.id);
  void link
    .gxserverLink({
      replaced: () => {
        close(machine.id, stream);
        // Opened again at once on the new endpoint, not after the pause of a stream that failed; not for a computer
        // paired again, edited, turned off or removed meanwhile.
        const inUse = enabledMachines(useMachinesStore.getState()).some(({ id }) => id === machine.id);
        if (!inUse || !samePairing(machine.id, epoch)) return;
        closedAt.delete(machine.id);
        ensureStream(machine);
      },
    })
    .then((gxserver) => {
      if (stream.closed) return;
      if (gxserver === null) {
        close(machine.id, stream);
        return noStream();
      }
      open(
        machine.id,
        stream,
        gxserver.localPort,
        gxserver.authToken,
        gxserver.capabilities.includes(LINK_COMPRESSION_CAPABILITY),
        gxserver.capabilities.includes(SESSIONS_LIST_RESUME_CAPABILITY),
      );
    })
    .catch(() => {
      if (stream.closed) return;
      close(machine.id, stream);
      return noStream();
    });
}

function open(
  machineId: string,
  stream: Stream,
  localPort: number,
  authToken: string,
  deflate: boolean,
  resumes: boolean,
): void {
  const from = resumes ? (lastLists.get(machineId) ?? null) : null;
  const listPosition =
    from?.position === undefined
      ? ''
      : `&listPosition=${encodeURIComponent(`${from.position.epoch}.${from.position.version}`)}`;
  // `iconRefs=1` and `chosenIconRefs=1` name project icons by ref (src/inventory/projectIcons.ts); a Ghostex without
  // them ignores the options.
  const url = `ws://127.0.0.1:${localPort}/api/events?protocolVersion=${PROTOCOL_VERSION}&stream=sessionsList&iconRefs=1&chosenIconRefs=1&recentPreview=1${deflate ? '&encoding=deflate' : ''}${listPosition}`;
  // React Native's WebSocket takes headers, so the token never travels in the URL.
  const socket = new (WebSocket as unknown as HeaderWebSocket)(url, undefined, {
    headers: { Authorization: `Bearer ${authToken}`, [PROTOCOL_HEADER]: String(PROTOCOL_VERSION) },
  });
  const inflater = deflate ? new FrameInflater() : null;
  if (deflate) socket.binaryType = 'arraybuffer';
  stream.socket = socket;
  stream.owes = noteAsked(machineId);
  const step = netSpan(machineId, 'link.socketOpen', { stream: 'list', resumed: listPosition !== '' });
  socket.onopen = () => {
    step.end('ok');
    stream.opened = true;
  };
  socket.onmessage = (event: WebSocketMessageEvent) => {
    if (stream.closed) return;
    const text = frameText(event.data, inflater);
    if (text === null) {
      // Deflated bytes that do not decode: the poll covers the gap and the next read opens a fresh stream.
      if (inflater !== null && typeof event.data !== 'string') close(machineId, stream);
      return;
    }
    let frame: unknown;
    try {
      frame = JSON.parse(text);
    } catch {
      return;
    }
    const kind = (frame as { type?: unknown } | null)?.type;
    if (kind === 'serverStopping') {
      close(machineId, stream);
      reopenWithServer(machineId, stream, true);
      return;
    }
    if (kind === 'cloudBoxesList') {
      stream.cloudBoxes = (frame as { result?: unknown }).result;
      return;
    }
    const result = foldListFrame(stream.state, frame, from);
    if (result.kind === 'ignored') return;
    if (result.kind === 'resync') {
      stream.state = null;
      lastLists.delete(machineId);
      // A missed or unreadable frame: the poll covers the gap and the next read opens a fresh stream.
      close(machineId, stream);
      closedAt.delete(machineId);
      return;
    }
    stream.heardAt = Date.now();
    // Nothing new over the connection before: the next stream's list is still waited for.
    if (result.kind === 'same' && leftBehind.get(machineId) === stream) return;
    stream.state = result.state;
    if (result.kind === 'changed') stream.fingerprint = `stream:${stream.id}:${result.state.seq}`;
    if (stream.fingerprint !== null) {
      silent.delete(machineId);
      stream.owes?.(true, text.length);
      firstOfTwo(machineId, stream);
      stream.resolveFirstReady(true);
    }
    const requestId = (frame as { requestId?: unknown }).requestId;
    if (typeof requestId === 'string') {
      const resolve = stream.pendingReads.get(requestId);
      stream.pendingReads.delete(requestId);
      resolve?.();
    }
    if (result.kind === 'changed') changeListener?.(machineId);
  };
  socket.onerror = () => {
    // `onclose` follows.
  };
  socket.onclose = () => {
    step.end(stream.closed ? 'cancelled' : 'failed');
    if (!stream.opened && !stream.closed) gxserverPortFailed(machineId, localPort);
    // The next stream is there already.
    const lost = !stream.closed && leftBehind.get(machineId) !== stream;
    close(machineId, stream);
    if (lost) reopenWithServer(machineId, stream, false);
  };
}

/** Where each computer's server was last: the link forgets that when it finds no server there. */
const lastPorts = new Map<string, number>();
/** When a computer's server was last asked for though its stream had ended soon. */
const triedEarlyAt = new Map<string, number>();

/**
 * The computer's server went away, or may have: once it answers, the list and the open chat are opened again at once.
 * A stream that ended soon after it began, or never opened, gets this once in `STEADY_STREAM_MS` (someone opens the app just
 * as Ghostex restarts), and only from a server that was seen away; the next one waits `REOPEN_AFTER_MS`, as before.
 */
function reopenWithServer(
  machineId: string,
  stream: Pick<Stream, 'opened' | 'startedAt'>,
  saidStopping: boolean,
): void {
  const port = knownGxserverPort(machineId) ?? lastPorts.get(machineId);
  const lasted = Date.now() - stream.startedAt;
  if (port === undefined || !streamsAllowed) return;
  if (!stream.opened || lasted < REOPEN_AFTER_MS) {
    if (Date.now() - (triedEarlyAt.get(machineId) ?? 0) < STEADY_STREAM_MS) return;
    triedEarlyAt.set(machineId, Date.now());
  }
  const epoch = pairingEpoch(machineId);
  const machine = (): MachineConnectionTarget | null =>
    (streamsAllowed && samePairing(machineId, epoch) && !live(streams.get(machineId))
      ? enabledMachines(useMachinesStore.getState()).find(({ id }) => id === machineId)
      : undefined) ?? null;
  askForServer(machineId, port, {
    machine,
    saidStopping,
    neverAway: stream.opened && lasted >= STEADY_STREAM_MS,
    back: (wasAway) => {
      const target = machine();
      if (target === null) return true;
      // One that was opening while the server was away: it fails first.
      if (streams.has(machineId)) return false;
      closedAt.delete(machineId);
      const link = chatMachineLink(target);
      // Asks where the server is before opening the list again.
      if (wasAway) link.forgetEndpoint();
      link.serverAnswers();
      ensureStream(target);
      return true;
    },
  });
}
