/**
 * Keeps the newest rows of a chat that is not open (`paintedChat.ts`), so that a tap on it shows them with its screen
 * while the chat itself starts.
 *
 * CDXC:SessionChat 2026-12-31 WHY: only a chat that was on this phone's screen before had rows to show at the tap, and
 * those were as old as that visit. Running every chat ahead (`readAhead.ts`) would cost eleven questions and a live read
 * each. This asks the computer one question, once for what a chat says.
 *
 * It only looks: a chat core of its own turns the answer into rows, and nothing that core asks for is carried out. It is
 * told that nothing is stored, so that a message that still waits on this phone is left to the chat itself, which would
 * otherwise go out twice.
 */

import { pairingEpoch, samePairing } from '../../machines/pairingEpoch';
import { isBroadcastModeOn } from '../../settingsSync/broadcastMode';
import { readComposerBoot, type ComposerBootRead } from './boot';
import { createChatCoreBackend } from './core-backend';
import type { ChatCoreEffect, ChatCoreEvent } from './core-types';
import { applyItemsSplice, patchDocument, type ChatDocument, type ProjectedMessage, type TranscriptItem } from './document';
import { chatsForgotten } from './forgetChats';
import {
  addComputerSettings,
  chatStartConfig,
  coreContext,
  runningRustChatHost,
  rustChatKey,
  storageKeyOf,
  type RustChatTarget,
} from './host';
import { firstRead } from './firstRead';
import { rowsToKeep, writePaintedChat } from './paintedChat';
import { projectOrigin } from './projectOrigin';
import { sessionChatRpc, type RpcAnswer } from './transport';
import { SHARED_DIRECTORY } from './wasm-core/bridgeEncoding';

/** A question the computer doesn't answer in this time is given up: until then no other chat is read or runs ahead. */
const GIVE_UP_MS = 8_000;
/** An opening settles in three or four; filling in the rows of a long chat takes a few more. */
const MAX_ROUNDS = 24;

/** The core draws the newest rows whole and the others as bare text first, which its timer fills in: they would move later. */
function bare(item: TranscriptItem): boolean {
  const { message, final, work = [] } = item as { message?: ProjectedMessage; final?: ProjectedMessage; work?: ProjectedMessage[] };
  return [message, final, ...work].some((row) => row?.pending === true);
}

/** The event that answers an effect, or null for everything that is not a question about the chat's text. */
function answerTo(effect: ChatCoreEffect, boot: ComposerBootRead, chat: RpcAnswer): ChatCoreEvent | null {
  switch (effect.type) {
    case 'readComposerBoot':
      return { type: 'composerBootRead', read: boot };
    case 'readRetainedSnapshot':
      return { type: 'retainedSnapshotLoaded', value: null };
    case 'readStorage':
      return { type: 'storageLoaded', key: effect.key, value: null };
    case 'readStorageBatch':
      return { type: 'storageBatchLoaded', records: effect.keys.map((key) => ({ key, value: null })) };
    case 'sendRpc':
      return effect.method === 'readSessionChat' ? { type: 'rpcSettled', requestId: effect.requestId, ...chat } : null;
    default:
      return null;
  }
}

function inTime<T>(work: Promise<T>): Promise<T | null> {
  let limit: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    limit = setTimeout(() => resolve(null), GIVE_UP_MS);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(limit));
}

/**
 * `answered`: its computer's answer is there, or it won't come. `stopped`: whether to leave it at that. `ask`: asks the
 * computer in another way than a chat's first read, or for less; null when no answer came.
 */
export type TextWatch = {
  answered?: () => void;
  stopped?: () => boolean;
  ask?: (read: Record<string, unknown>) => Promise<RpcAnswer | null>;
};

/** Whether the chat's rows are kept now. Never throws. */
export async function keepChatText(
  target: RustChatTarget,
  { answered, stopped = () => false, ask }: TextWatch = {},
): Promise<boolean> {
  // Kept rows are not masked, so none are kept then.
  if (isBroadcastModeOn()) return false;
  const { machine, projectId } = target;
  const read = firstRead(target);
  const epoch = pairingEpoch(machine.id);
  const [chat, boot] = await Promise.all([
    inTime(ask === undefined ? sessionChatRpc(machine, 'readSessionChat', read) : ask(read)).then((answer) => {
      answered?.();
      return answer;
    }),
    readComposerBoot(storageKeyOf(target), Date.now()).catch(() => null),
  ]);
  if (chat === null || chat.error !== null || boot === null || stopped()) return false;
  addComputerSettings(boot, machine.id);
  const core = createChatCoreBackend();
  try {
    await core.starting();
    let events = [
      JSON.stringify({ type: 'start', config: chatStartConfig(target, { cutToolOutputs: 'cutToolOutputs' in read }) }),
      JSON.stringify({ type: 'projectOriginChanged', origin: projectOrigin(machine.id, projectId) }),
      // Names the other session on a message between agents.
      SHARED_DIRECTORY.event,
    ];
    let document: ChatDocument | null = null;
    let items: TranscriptItem[] = [];
    let revision: number | null = null;
    let timer: number | null = null;
    for (let round = 0; events.length > 0; round += 1) {
      if (round === MAX_ROUNDS || stopped()) return false;
      const context = coreContext();
      const { handled, frame } = await core.settle(events, JSON.stringify(context), {}, revision, context.nowMs, false);
      events = [];
      for (const answer of handled) {
        if (!answer.ok) return false;
        for (const effect of answer.effects) {
          if (effect.type === 'setTimer') timer = effect.delayMs;
          const event = answerTo(effect, boot, chat);
          if (event !== null) events.push(JSON.stringify(event));
        }
      }
      if (frame !== null) {
        revision = frame.revision;
        if (frame.itemsSplice) items = applyItemsSplice(items, frame.itemsSplice);
        if (frame.snapshot) document = frame.snapshot;
        else if (frame.documentPatch !== undefined) {
          if (document === null) return false;
          document = patchDocument(document, frame.documentPatch);
        }
      }
      const unfinished = document !== null && rowsToKeep(document, items).some((at) => bare(items[at]!));
      if (events.length > 0 || !unfinished) continue;
      if (timer === null) return false;
      const wait = timer;
      timer = null;
      await new Promise((resolve) => setTimeout(resolve, wait));
      events = [JSON.stringify({ type: 'tick' })];
    }
    if (document === null || (document.loadingStage ?? null) !== null) return false;
    // A chat nobody wrote in yet has no rows, and that is known then.
    if (document.status !== 'ready' && document.status !== 'empty') return false;
    // Opened meanwhile: what the chat itself keeps is newer. Its computer removed or paired again: these rows are not its own.
    if (runningRustChatHost(target) !== null || isBroadcastModeOn()) return false;
    if (chatsForgotten(machine.id) || !samePairing(machine.id, epoch)) return false;
    return writePaintedChat(machine.id, rustChatKey(target), document, items);
  } catch {
    // The page was started over, for example: the chat opens as it did before.
    return false;
  } finally {
    core.dispose();
  }
}
