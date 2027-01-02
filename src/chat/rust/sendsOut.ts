/**
 * The messages on their way to a computer, by the `sendRequestId` each goes under, and the saves of their text before
 * them. A request waits for a lost connection and then goes again; once the core took the message back (Stop, or another
 * computer is to hold it) it must not, or the text would be in the box and with the agent as well.
 */

import { GhostexNative } from '../../../modules/ghostex-native/src';

export type SendOut = { givenUp: boolean; onGivenUp?: () => void };

const sendsOut = new Map<string, Set<SendOut>>();

function sendIdOf(params: unknown): string | null {
  const id = (params as { sendRequestId?: unknown } | null)?.sendRequestId;
  return typeof id === 'string' && id.length > 0 ? id : null;
}

/** The save of a message's text has no id: it goes by the draft it saves. */
function draftOf(params: unknown): string | null {
  const draft = (params as { draftVersion?: unknown } | null)?.draftVersion;
  return draft ? JSON.stringify(draft) : null;
}

/** Runs one request; `out.givenUp` turns true once its message was taken back, or `goes` says no. */
export async function whileOut<T>(
  params: unknown,
  request: (out: SendOut) => Promise<T>,
  goes: () => boolean = () => true,
): Promise<T> {
  let takenBack = false;
  const out: SendOut = {
    get givenUp() {
      return takenBack || !goes();
    },
    set givenUp(is) {
      takenBack = is;
    },
  };
  const id = sendIdOf(params) ?? draftOf(params);
  if (id === null) return request(out);
  const same = sendsOut.get(id) ?? new Set();
  sendsOut.set(id, same.add(out));
  try {
    return await request(out);
  } finally {
    same.delete(out);
    if (same.size === 0 && sendsOut.get(id) === same) sendsOut.delete(id);
  }
}

/** The core took this message back: what is still out for it goes no further. Sending it again later is a new request. */
export function giveUpSend(machineId: string, params: unknown): void {
  foundNoConnection.delete(machineId);
  for (const id of [sendIdOf(params), draftOf(params)]) {
    for (const out of (id === null ? undefined : sendsOut.get(id)) ?? []) {
      out.givenUp = true;
      out.onGivenUp?.();
    }
  }
}

/** The messages and saves whose last try found no connection, by computer. */
const foundNoConnection = new Map<string, Set<string>>();

/** What makes a repeat the same message or the same save of its text; null for every other request. */
function deliveryKey(method: string, params: unknown): string | null {
  if (method === 'setSessionChatDraft') return draftOf(params);
  if (method !== 'sendSessionChatMessage' && method !== 'queueSessionChatPrompt') return null;
  return sendIdOf(params);
}

/** Notes how a try ended: `connected` false when there was no connection to the computer. */
export function noteDelivery(machineId: string, method: string, params: unknown, connected: boolean): void {
  const key = deliveryKey(method, params);
  if (key === null) return;
  const keys = foundNoConnection.get(machineId) ?? new Set();
  if (connected) keys.delete(key);
  else foundNoConnection.set(machineId, keys.add(key));
}

/**
 * Before the same message or save goes again: waits for the connection, for `waitMs` at most.
 *
 * The core repeats every few seconds, and each request to a computer without a connection dials it. Beside the reconnect
 * ladder those dials would make the phone stop dialling for 30 s sooner (remote/dialBackoff.ts). So only a first try
 * dials, and the repeats leave that to the ladder.
 */
export async function untilConnected(
  machineId: string,
  method: string,
  params: unknown,
  out: SendOut,
  waitMs: number,
): Promise<void> {
  const key = deliveryKey(method, params);
  if (key === null || foundNoConnection.get(machineId)?.has(key) !== true) return;
  let resolve: () => void = () => {};
  const connected = new Promise<void>((done) => (resolve = done));
  // Listened to before native is asked: the connection may come up in between.
  const connections = GhostexNative.addListener('onConnectionState', (event) => {
    if (event.machineId === machineId && event.state === 'connected') resolve();
  });
  const timer = setTimeout(resolve, waitMs);
  out.onGivenUp = resolve;
  try {
    if (!(await GhostexNative.isConnected(machineId).catch(() => false))) await connected;
  } finally {
    connections.remove();
    clearTimeout(timer);
    delete out.onGivenUp;
  }
}
