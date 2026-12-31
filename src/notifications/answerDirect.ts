/**
 * Reads a session's approval from its computer and answers it there, without the session's chat (`answerTransport.ts`).
 * The chat core runs in a page iOS may not run in the background, and it sends a lost answer again later on its own; an
 * answer from a widget must do neither.
 *
 * The read (`readSessionChat`) carries the hook's approval and what gxserver read off the screen. `documentOf` gives
 * them the form the chat core draws them in, so the rules in `approvalSource.ts` hold for both.
 * SEE-ALSO, in Ghostex packages/gx-chat-core/src/questions: gates.rs (`question_card_visible`), permission_card.rs
 * (`presentation`), terminal_prompts.rs (`terminal_notice_choice_answer`), notice_choices.rs (`without_key_hint`).
 */

import { arr, num, obj, str, type JsonRecord } from '../chat/native/cards/json';
import { whileWriting, type ChatMachineLink } from '../chat/rust/machine-link';
import type { ApprovalDocument, ApprovalWait } from './approvalSource';

const PROTOCOL_VERSION = 1;
const PROTOCOL_HEADER = 'x-gxserver-protocol-version';
/** The key a row names behind its words ("No (esc)"), which the card leaves out. */
const KEY_HINT = /\s+\((?:[a-z0-9]|esc|enter|return|tab|space)\)\s*$/iu;

/** What an answer sent once came to; `noReply`: nobody knows whether it arrived. */
export type DirectReply = 'taken' | 'refused' | 'noReply';

export type ComputerChat = {
  document: ApprovalDocument;
  /** The agent works, by its hooks; null when the computer does not say. */
  working: boolean | null;
  /** Sends `answer` once, waiting up to `ms` for the word on it. */
  send(answer: Readonly<Record<string, string | number>>, ms: number): Promise<DirectReply>;
};

/** The approval in a `readSessionChat` result as the chat document has it: each field the rules read, checked here. */
export function documentOf(chat: JsonRecord): ApprovalDocument {
  const prompt = obj(chat.prompt);
  const notice = obj(chat.terminalNotice);
  const rows = arr(notice?.choices);
  const dialog = obj(notice?.dialog) !== null;
  const ownsInput = notice?.passthrough === true || rows.length > 0 || dialog;
  const request = obj(notice?.permissionRequest);
  const terminalNotice = notice && {
    kind: str(notice, 'kind'),
    title: str(notice, 'title'),
    detectedAt: str(notice, 'detectedAt'),
    // Only whether there is one counts.
    dialog: dialog ? {} : null,
    actions: arr(notice.actions).map((action) => ({ kind: str(action, 'kind') })),
    choices: rows.map((row) => ({
      index: num(row, 'index'),
      label: str(row, 'label').replace(KEY_HINT, ''),
      answer: dialog
        ? null
        : { kind: 'terminalChoice', choiceIndex: num(row, 'index'), noticeDetectedAt: str(notice, 'detectedAt') },
    })),
    approval: request && {
      code: str(request, 'content').trim(),
      // Without the count nobody knows whether lines are missing.
      codeCut: num(request, 'contentHiddenLines') === 0 ? null : 'cut',
    },
  };
  return {
    agent: str(chat, 'agent') || null,
    nonCliMode: chat.nonCliMode === true,
    prompt: prompt && {
      kind: str(prompt, 'kind'),
      toolUseId: str(prompt, 'toolUseId'),
      tool: str(prompt, 'tool'),
      summary: str(prompt, 'summary'),
      realSummary: str(prompt, 'realSummary'),
      summaryCutAt: num(prompt, 'summaryCutAt'),
    },
    questionCard: { visible: !ownsInput, busy: false, loading: false },
    noticeVisible: notice !== null,
    terminalNotice,
  };
}

/** What the computer has for the session now; null without a route to it or an answer within `ms`. */
export async function readComputerChat(
  link: Pick<ChatMachineLink, 'gxserverLink' | 'rpc'>,
  { machine, projectId, sessionId }: Pick<ApprovalWait, 'machine' | 'projectId' | 'sessionId'>,
  ms: number,
): Promise<ComputerChat | null> {
  if ((await link.gxserverLink()) === null) return null;
  const read = await link.rpc('readSessionChat', { projectId, sessionId, limit: 1 }, ms);
  const chat = read.error === null ? obj(read.result) : null;
  if (chat === null) return null;
  // Only now: a read whose route was lost replaces it, and the answer would go to the closed one.
  const route = await link.gxserverLink();
  if (route === null) return null;
  return {
    document: documentOf(chat),
    working: typeof chat.working === 'boolean' ? chat.working : null,
    // Not over the link's `rpc`: it repairs a lost route and sends again, after the app has said "No reply".
    send: async (answer, waitMs) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), waitMs);
      try {
        const params = { ...answer, projectId, sessionId };
        const answered = await whileWriting(machine.id, 'answerSessionChatPrompt', params, async () => {
          const response = await fetch(`http://127.0.0.1:${route.localPort}/api/answerSessionChatPrompt`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${route.authToken}`,
              'Content-Type': 'application/json',
              [PROTOCOL_HEADER]: String(PROTOCOL_VERSION),
            },
            body: JSON.stringify({ protocolVersion: PROTOCOL_VERSION, params }),
            signal: controller.signal,
          });
          return response.json();
        });
        const ok = obj(answered)?.ok;
        return ok === true ? 'taken' : ok === false ? 'refused' : 'noReply';
      } catch {
        // Lost on the way or out of time: it may have arrived.
        return 'noReply';
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
