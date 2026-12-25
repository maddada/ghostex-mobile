/**
 * Sends an Approve or Deny tapped on a widget or the Live Activity (`GhostexAnswerIntent`, handed over by the native
 * module's `onAnswer` event) to the session's computer, and says whether gxserver took it. The session's chat is not
 * asked: in the background it may not run (`answerDirect.ts`).
 *
 * - Nothing is sent from a phone that was locked at the tap, nor to a computer whose gxserver does not refuse an answer
 *   naming a card it no longer shows (`gxserverBindsNamedAnswers`).
 * - Right before sending, the computer is asked what it shows. That must be exactly the tapped request: the hook's
 *   approval with the tapped `toolUseId` and the command the tapped card showed, on its own card or on Claude Code's
 *   screen card that stands in for it while asking that same command (`shownApproval`), and one an answer from outside
 *   the app may go to (`answersExactly`). Anything else is left unanswered.
 * - The answer is the one the shown card sends. The hook's card names itself (`toolUseId`, tool and command), on
 *   Approve and on Deny. The screen card picks its Yes or No row (`terminalChoice`, `choiceIndex`) and names its notice
 *   (`noticeDetectedAt`), so gxserver answers only while that prompt still shows, from a fresh read of the screen. A
 *   command Claude Code asks for is answered on its screen card only: until the computer has read the screen, the
 *   answer waits and asks again every second.
 * - It goes out once, at most 5 s after the question to the computer was put, and nothing goes out after the word on it.
 *   It counts as sent only on gxserver's successful reply. A refusal, or never sending it, is "not sent"; no reply is
 *   `noReply`, since it may have arrived.
 * - A tap can start the app. Then the answer waits until the session list is known, which it asks for itself every
 *   second: in the background nothing else reads it. A "no" ends it at once, "not known yet" does not.
 *
 * The time: the intent that waits for this runs under iOS's limit for an App Intent (about 30 s), and the native side
 * gives up 20 s after it took the tap (`GhostexAnswerRelay.timeout`); all of this counts from that moment on and stays
 * below it (`SEND_WITHIN_MS`, `ANSWER_WITHIN_MS`).
 *
 * Kept free of React Native so the rules are testable under `bun test`; `widgets.ts` wires it to the native module.
 */

import type { WidgetAnswerEvent } from '../../modules/ghostex-widgets/src/GhostexWidgets';
import { str } from '../chat/native/cards/json';
import type { AnsweredApproval } from '../chat/rust/host';
import type { ComputerChat } from './answerDirect';
import { answersExactly, awaitsScreenCard, shownApproval, type ApprovalWait } from './approvalSource';

/** From the hand-over on: after this nothing goes out any more, whatever the answer still waited for. */
export const SEND_WITHIN_MS = 15_000;
/** From the hand-over on: the word on the answer comes by then, before the native side gives up. */
export const ANSWER_WITHIN_MS = 18_000;
/** How long gxserver may take to reply to the answer. */
export const REPLY_WAIT_MS = 12_000;
/** What the computer showed counts this long, from the moment it was asked. */
export const FRESH_MS = 5_000;
/** How often the computer is asked again while its answer does not decide yet. */
export const ASK_EVERY_MS = 1_000;
/** How often an answer looks again for what the app has not read yet since its start. */
const LOOK_EVERY_MS = 100;

/** One tap, as the native module hands it over (`onAnswer`). */
export type WidgetAnswer = Omit<WidgetAnswerEvent, 'id'>;

export type NotSentReason =
  | 'locked'
  | 'notAnswerable'
  /** The session waits for no approval. */
  | 'noChat'
  /** The computer does not show the tapped request, or not in a form an answer may go to. */
  | 'notAsked'
  /** A later tap on the same request took over. */
  | 'changed'
  | 'refused'
  | 'noReply'
  /** The time to send was up before the app knew enough to send it. */
  | 'tooLate';

export type AnswerOutcome = { sent: true } | { sent: false; reason: NotSentReason };

/** Runs `run` after `ms` unless the returned cancel was called first. */
export type After = (ms: number, run: () => void) => () => void;

export type AnswerTransportDeps = {
  /**
   * The session's wait for an approval; null when it waits for none, `unread` while its computer's session list was not
   * read since the app started.
   */
  waitFor(machineId: string, sessionId: string): ApprovalWait | null | 'unread';
  /** Null while the computer's gxserver has not told its version since the app started. */
  bindsNamedAnswers(machineId: string): boolean | null;
  /** Reads the computer's session list, together with a read under way; false when the app does not know it yet. */
  readList(machineId: string): boolean;
  /** Whether the app's own chat of the session has answered its approval. */
  answeredInChat(wait: ApprovalWait): boolean;
  /** What the computer has for the session now (`readComputerChat`). */
  readChat(wait: ApprovalWait, ms: number): Promise<ComputerChat | null>;
  /** The computer took the answer, which the app's own chat of the session does not know of (`holdInChat`). */
  taken(wait: ApprovalWait, answered: AnsweredApproval): void;
  after: After;
  /** Epoch ms, the clock of `handedOverAt`. */
  now(): number;
  log(line: string): void;
};

const notSent = (reason: NotSentReason): AnswerOutcome => ({ sent: false, reason });

/** The answer the computer's card sends for the tap, why none may be sent, or `notYet` while it may still come. */
function answerFor(
  { document, working }: ComputerChat,
  tap: WidgetAnswer,
): Record<string, string | number> | 'notAsked' | 'notYet' {
  const shown = shownApproval(document);
  if (shown === null || shown.requestId !== tap.requestId || shown.command !== tap.command || !answersExactly(shown)) {
    return 'notAsked';
  }
  const approve = tap.decision === 'approve';
  // Unique to the tap: gxserver would answer a repeated id from what the first answer came to.
  const sendRequestId = `widget-answer-${tap.requestId}-${tap.decision}-${tap.handedOverAt}`;
  if (shown.screen !== null) {
    const { noticeDetectedAt, approve: yes, deny: no } = shown.screen;
    return { kind: 'terminalChoice', choiceIndex: approve ? yes : no, noticeDetectedAt, sendRequestId };
  }
  // Without a screen card an agent that works was answered already, on the computer or another device.
  if (awaitsScreenCard(shown)) return working === false ? 'notYet' : 'notAsked';
  return {
    kind: 'approval',
    approvalSend: approve ? '1' : '',
    toolUseId: shown.requestId,
    promptTool: shown.tool,
    promptSummary: shown.command,
    sendRequestId,
  };
}

export function createAnswerTransport(deps: AnswerTransportDeps) {
  /** By request: the last tap. An earlier one still waiting then sends nothing. */
  const lastTaps = new Map<string, WidgetAnswer>();
  const pause = (ms: number): Promise<void> => new Promise((resolve) => void deps.after(ms, resolve));

  /** The tapped session's wait for an approval once its computer's list was read, or why nothing is sent. */
  const waitWhenRead = async (tap: WidgetAnswer, sendBy: number): Promise<ApprovalWait | NotSentReason> => {
    let nextAsk = 0;
    while (deps.now() < sendBy) {
      if (deps.bindsNamedAnswers(tap.machineId) === false) return 'notAnswerable';
      const wait = deps.waitFor(tap.machineId, tap.sessionId);
      if (wait === null) return 'noChat';
      if (wait !== 'unread') return wait;
      // Again until it is there: a read that fails leaves the list unread, and nothing else repeats it.
      if (deps.now() >= nextAsk && deps.readList(tap.machineId)) nextAsk = deps.now() + ASK_EVERY_MS;
      await pause(LOOK_EVERY_MS);
    }
    return 'tooLate';
  };

  /** What the computer has now, or null when it does not say within `ms`. */
  const ask = (wait: ApprovalWait, ms: number): Promise<ComputerChat | null> => {
    const { promise, resolve } = Promise.withResolvers<ComputerChat | null>();
    const cancel = deps.after(ms, () => resolve(null));
    deps
      .readChat(wait, ms)
      .catch((error: unknown) => {
        deps.log(
          `widgets answer: asking the computer failed: ${error instanceof Error ? error.message : String(error)}`,
        );
        return null;
      })
      .then((chat) => {
        cancel();
        resolve(chat);
      });
    return promise;
  };

  return {
    /** `onWaiting`: the app knows that the session waits for an approval. */
    async answer(tap: WidgetAnswer, onWaiting?: () => void): Promise<AnswerOutcome> {
      if (!tap.unlocked) return notSent('locked');
      const sendBy = tap.handedOverAt + SEND_WITHIN_MS;
      const request = [tap.machineId, tap.sessionId, tap.requestId].join('\n');
      lastTaps.set(request, tap);
      try {
        const wait = await waitWhenRead(tap, sendBy);
        if (typeof wait === 'string') return notSent(wait);
        onWaiting?.();
        while (deps.now() < sendBy) {
          if (deps.answeredInChat(wait)) return notSent('notAsked');
          const askedAt = deps.now();
          const chat = await ask(wait, Math.min(FRESH_MS, sendBy - askedAt));
          if (lastTaps.get(request) !== tap) return notSent('changed');
          const binds = deps.bindsNamedAnswers(tap.machineId);
          if (binds === false) return notSent('notAnswerable');
          const answer = chat === null || binds === null ? 'notYet' : answerFor(chat, tap);
          if (answer === 'notAsked') return notSent(answer);
          if (chat === null || answer === 'notYet') {
            await pause(ASK_EVERY_MS);
            continue;
          }
          // By the clock, not by a timer: iOS may have held the app back since the question. Then it is put again.
          const now = deps.now();
          if (now >= sendBy || now - askedAt >= FRESH_MS) continue;
          const reply = await chat.send(answer, Math.min(REPLY_WAIT_MS, tap.handedOverAt + ANSWER_WITHIN_MS - now));
          if (reply !== 'taken') return notSent(reply);
          const noticeDetectedAt = str(answer, 'noticeDetectedAt') || null;
          deps.taken(wait, { toolUseId: tap.requestId, command: tap.command, noticeDetectedAt });
          return { sent: true };
        }
        return notSent('tooLate');
      } finally {
        if (lastTaps.get(request) === tap) lastTaps.delete(request);
      }
    },
  };
}
