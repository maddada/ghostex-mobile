/**
 * One chat's core in the hidden WebView: a handle the page answered `new` with, and the calls the
 * host makes on it, all through {@link wasmCoreBridge}. The answers are the core's own JSON, parsed
 * once by the bridge.
 */

import type { ChatCoreBackend, HandledEvent } from '../core-backend';
import { ChatCoreError, type ChatCoreEffect } from '../core-types';
import type { ChatFrame } from '../document';
import { wasmCoreBridge } from './bridge';
import { SHARED_DIRECTORY } from './bridgeEncoding';
import { postSessionDirectory } from './sharedDirectory';

/** How long after a chat opened, or the page came up, the next chat's core is made: out of the way of what is drawn. */
const SPARE_DELAY_MS = 1_500;

/**
 * The next chat's core, made ahead.
 *
 * CDXC:SessionChat 2026-12-27 WHY: a tap's first question to the page goes through Android's main thread, which is busy
 * mounting the chat's screen just then: `new` alone was answered 0.4 to 1.3 s after it was asked, and everything a chat
 * shows waits for that answer. An empty core costs next to nothing to keep.
 */
let spare: Promise<number> | null = null;
/** The spare core's handle once the page answered it. */
let spareHandle: number | null = null;
let spareTimer: ReturnType<typeof setTimeout> | null = null;

async function newHandle(): Promise<number> {
  const value = await wasmCoreBridge.call({ op: 'new' });
  if (typeof value !== 'number') throw new ChatCoreError('unknown', 'The chat core answered no handle.');
  return value;
}

function makeSpareSoon(): void {
  if (spareTimer !== null) clearTimeout(spareTimer);
  spareTimer = setTimeout(() => {
    spareTimer = null;
    if (spare !== null || wasmCoreBridge.currentPage() === null) return;
    const made = newHandle();
    spare = made;
    made.then(
      (value) => {
        if (spare === made) spareHandle = value;
      },
      () => {
        if (spare === made) spare = null;
      },
    );
  }, SPARE_DELAY_MS);
}

function takeHandle(): { handle: Promise<number>; known: number | null } {
  const taken = { handle: spare ?? newHandle(), known: spareHandle };
  spare = null;
  spareHandle = null;
  makeSpareSoon();
  return taken;
}

wasmCoreBridge.onLost(() => {
  spare = null;
  spareHandle = null;
});
wasmCoreBridge.subscribeReady(makeSpareSoon);

export function createWasmChatCore(): ChatCoreBackend {
  let disposed = false;
  let lost = false;
  const taken = takeHandle();
  /** Null until the page named this chat's core. */
  let known = taken.known;
  const handle = taken.handle.then((value) => {
    wasmCoreBridge.coreCreated();
    known = value;
    return value;
  });
  // Keeps an unawaited rejection from surfacing; every caller awaits `handle` itself.
  handle.catch(() => undefined);
  const lostListeners = new Set<() => void>();
  const unsubscribe = wasmCoreBridge.onLost(() => {
    lost = true;
    for (const listener of [...lostListeners]) listener();
  });

  const live = async (): Promise<number> => {
    if (disposed) throw new ChatCoreError('disposed', 'This chat core was disposed.');
    if (lost) throw new ChatCoreError('lost', 'The chat core page was reloaded.');
    return handle;
  };

  return {
    starting() {
      return known !== null && !disposed && !lost && wasmCoreBridge.currentPage() !== null ? null : live();
    },
    async settle(events, contextJson, stored, lastRevision, nowMs, along) {
      // Without a wait in between: a chat's first message leaves in the tap, before Android's main thread mounts its screen.
      const id = known !== null && !disposed && !lost ? known : await live();
      if (events.includes(SHARED_DIRECTORY.event)) postSessionDirectory();
      const answer = (await wasmCoreBridge.call({
        op: 'settle',
        handle: id,
        args: [events, contextJson, stored, lastRevision, nowMs, along],
      })) as {
        lead: number;
        left: number;
        effects: (ChatCoreEffect[] | { error: { code: string; message: string } })[];
        frame: ChatFrame | null;
      };
      return {
        handled: answer.effects.map((effects): HandledEvent =>
          Array.isArray(effects)
            ? { ok: true, effects }
            : { ok: false, error: new ChatCoreError(effects.error.code, effects.error.message) },
        ),
        frame: answer.frame,
        lead: answer.lead,
        left: answer.left,
      };
    },
    async frame(lastRevision, nowMs) {
      const id = await live();
      return (await wasmCoreBridge.call({ op: 'frameAt', handle: id, args: [lastRevision, nowMs] })) as ChatFrame;
    },
    async query(name, args) {
      const id = await live();
      return wasmCoreBridge.call({ op: 'query', handle: id, args: [name, JSON.stringify(args)] });
    },
    onLost(listener) {
      lostListeners.add(listener);
      return () => {
        lostListeners.delete(listener);
      };
    },
    stalled() {
      if (!disposed && !lost) wasmCoreBridge.stalled();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribe();
      lostListeners.clear();
      if (lost) return;
      void handle
        .then((id) => wasmCoreBridge.call({ op: 'dispose', handle: id }))
        .then(() => wasmCoreBridge.coreDisposed())
        .catch(() => undefined);
    },
  };
}
