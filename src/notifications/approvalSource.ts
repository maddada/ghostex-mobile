/**
 * The app's approval requests for the widgets and the Live Activity (`ApprovalSource` in `contentState.ts`): for every
 * session whose row says "Needs you" the app holds that session's chat, the same chat core and link the session's
 * Chat View and the triage use, and reads the approval card from it, as the triage does (`triageEntry` in
 * `screens/triage/model.ts`). The chat is let go as soon as the session no longer waits for an approval or its
 * computer is gone.
 *
 * - The request id is the approval's `toolUseId`, the id of the tool call that asked. An approval whose card carries
 *   none has no request here (its row stays "Needs you" without Approve or Deny): an answer could not name which
 *   approval it meant.
 * - The hook's approval card counts (the card the chat draws with Allow and Deny), and so does Claude Code's own
 *   permission prompt on its screen (`terminalNotice` of kind `permissionPrompt` with rows) where it stands in for that
 *   card: the chat core hides the hook's card while a screen card with rows owns the agent's input (gx-chat-core
 *   `questions/gates.rs`, `question_card_visible`), so the screen card is the one the chat shows. Such an approval
 *   has a request only while the hook's approval with its `toolUseId` stands beside the screen card, the command the
 *   screen card draws is the hook approval's command (line breaks and spaces aside, neither cut by gxserver), and the
 *   screen card's Yes row and No row are each exactly one row whose answer is the screen choice naming that notice;
 *   Approve and Deny then answer those rows (`answerTransport.ts`). Any other notice has no request here.
 * - Approve and Deny are offered only where the computer checks the live question itself before an answer counts
 *   (`answerCardOf`): a Native chat and OMP on the hook's card, Claude Code in the terminal on its screen card. A Bash
 *   command of Claude Code has its buttons before the screen was read, and the answer waits for the screen card; every
 *   other tool gets them only on a screen card that asks the same. No other agent has them, one the app does not know
 *   included.
 * - Answerable with exact buttons only where the computer's gxserver refuses an answer that names a card no longer
 *   shown, on Allow and on Deny (`gxserverBindsNamedAnswers`). The command is the text the app's card shows (the
 *   prompt's `summary`), carried only for an answerable request; nothing else of the card travels.
 * - In Broadcast mode the chat core masks what its cards draw and keeps the real text beside it (`realSummary`,
 *   `realCode`). The request's command stays the real one, which the answer names, and `display` is the masked text. A
 *   chat that is not masked while text outside the app must be (`MaskState`) gives its request without the command.
 * - At most `MAX_HELD_APPROVAL_CHATS` chats are held, the approvals waiting longest first; the others stay
 *   "Needs you" rows until one of the held ones is answered.
 * - A session whose approval the app's card answers only in the terminal (`answeredOnlyInTerminal`: the chat shows a
 *   permission notice with no rows and only Terminal view, and no hook card) gets the "Terminal view" mark instead of a
 *   request, read from the same held chat; the widgets and the Live Activity show the "Terminal view" card for it.
 *
 * CDXC:Notifications 2026-12-04 WHY: Claude Code's screen card hides the hook's card, so without it here its approvals
 * would show "Needs you" without Approve or Deny. The widget and Live Activity buttons send what the shown screen card
 * would send (`terminalChoice` with `noticeDetectedAt`); when the choice is no longer on the screen, the answer fails
 * instead of typing a key. The buttons stand on the screen card only while its command matches the hook approval's
 * command, line breaks and spaces not counting, checked when the buttons are shown and when the answer is sent;
 * otherwise "Needs you" without buttons.
 *
 * Kept free of React Native so the rules are testable under `bun test`; `approvals.ts` wires it to the stores.
 */

import { arr, num, obj, str, type JsonRecord } from '../chat/native/cards/json';
import type { ChatDocument, QuestionCard } from '../chat/rust/document';
import type { MachineConnectionTarget } from '../machines/credentials';
import {
  approvalKey,
  boardStatusOf,
  type ActivitySource,
  type ApprovalSource,
  type LiveActivityApproval,
  type TerminalOnlyApproval,
} from './contentState';

/**
 * Chats held at once for approvals. Each one is a chat core in the app's chat page and a chat subscription on the
 * computer, kept while the approval waits, also with the app in the background; four cover the approvals a person
 * works through at a time, and every further one is still counted and shown as "Needs you".
 */
export const MAX_HELD_APPROVAL_CHATS = 4;

/**
 * The first gxserver release that checks an answer naming its card against the card shown now, on Allow and on Deny
 * (Ghostex 12.6.0, GitHub #806). An older one applies a Deny to whatever approval shows, and an Allow that names a
 * `toolUseId` to an approval stored without one, so an answer from a widget could land on another approval there.
 */
const NAMED_ANSWER_GXSERVER: readonly number[] = [12, 6, 0];

/** Whether a gxserver answering `GET /api/health` with `version` refuses an answer meant for another card. */
export function gxserverBindsNamedAnswers(version: string | null): boolean {
  const match = version === null ? null : /^(\d+)\.(\d+)\.(\d+)/u.exec(version.trim());
  if (match === null) return false;
  const parts = match.slice(1, 4).map(Number);
  for (let index = 0; index < NAMED_ANSWER_GXSERVER.length; index += 1) {
    if (parts[index] !== NAMED_ANSWER_GXSERVER[index]) return parts[index] > NAMED_ANSWER_GXSERVER[index];
  }
  return true;
}

/**
 * The fields of the chat document the approval card and the screen's card beside it are drawn from; of the card itself
 * only what the rules here read, for a computer's state read without the chat has no more (`documentOf`).
 */
export type ApprovalDocument = Pick<ChatDocument, 'prompt'> & {
  questionCard: Pick<QuestionCard, 'visible' | 'busy' | 'loading' | 'approvalDisplay'>;
} & Partial<Pick<ChatDocument, 'terminalNotice' | 'noticeVisible' | 'approvalPending' | 'agent' | 'nonCliMode'>>;

/** The card an answer from outside the app goes to; null: such an answer is not sent. */
type AnswerCard = 'hook' | 'screen' | null;

/**
 * The agents an answer from outside the app may go to, and by which card. In a Native chat the chat's host takes
 * exactly the request the answer names (`toolUseId`, which every answer from here carries) or none. For OMP gxserver
 * compares the dialog on the screen, and for Claude Code it reads the screen again. For any other agent it compares only
 * the approval it has stored, which can stand on while the agent already asks something else: Approve would allow a
 * command the person never saw. A list of what is allowed, so an agent that is new here gets no buttons.
 *
 * SEE-ALSO: Ghostex server/src/session_chat_send/answer_http.rs (`verify_answer_targets_shown_prompt`).
 */
function answerCardOf(document: ApprovalDocument): AnswerCard {
  if (document.nonCliMode === true || document.agent === 'omp') return 'hook';
  return document.agent === 'claude' ? 'screen' : null;
}

/** Claude Code's tool whose hook approval and screen card show the same text, the command. */
const COMMAND_TOOL = 'Bash';

/**
 * The rows of the screen's permission card that Approve and Deny pick (their `choiceIndex`), and the `detectedAt` of
 * the notice they were read off, which the answer names (`noticeDetectedAt`).
 */
export type ScreenRows = { noticeDetectedAt: string; approve: number; deny: number };

/**
 * The approval the chat shows now: the hook's request id, tool and the command its card shows, and `screen` when
 * Claude Code's screen card is the card shown for it (null on the hook's own card); null when none shows.
 */
export type ShownApproval = {
  requestId: string;
  tool: string;
  command: string;
  /** gxserver left part of the command out (`summaryCutAt`): what is asked cannot be shown whole. */
  cut: boolean;
  busy: boolean;
  screen: ScreenRows | null;
  answerCard: AnswerCard;
};

/** A summary gxserver 12.6 cut: its first 200 characters and "…", without the `summaryCutAt` a later one sends. */
const CUT_WITHOUT_WORD = /^[\s\S]{200}…$/u;

/** The row Approve picks: Claude Code's Yes for this one call, not a Yes that also allows later calls. */
const APPROVE_ROW = 'Yes';
/** How a row that refuses the call begins, as gxserver tells one (`permission_prompt_row_denies`). */
const DENY_ROW_PREFIX = 'No';

/** The row's index when the answer the screen card sends for it is the screen choice naming this notice; else null. */
function screenChoice(row: unknown, detectedAt: string): number | null {
  const index = num(row, 'index');
  const answer = obj(obj(row)?.answer);
  const named =
    str(answer, 'kind') === 'terminalChoice' &&
    num(answer, 'choiceIndex') === index &&
    str(answer, 'noticeDetectedAt') === detectedAt;
  return index !== null && named ? index : null;
}

/** The screen card's Yes and No rows, when it is Claude Code's permission prompt and each is exactly one row. */
function screenRows(document: ApprovalDocument): ScreenRows | null {
  const notice = obj(document.terminalNotice);
  if (document.noticeVisible !== true || str(notice, 'kind') !== 'permissionPrompt') return null;
  const detectedAt = str(notice, 'detectedAt');
  if (detectedAt.length === 0) return null;
  const rows = arr(notice?.choices);
  const approve = rows.filter((row) => str(row, 'label') === APPROVE_ROW);
  const deny = rows.filter((row) => str(row, 'label').startsWith(DENY_ROW_PREFIX));
  if (approve.length !== 1 || deny.length !== 1) return null;
  const approveIndex = screenChoice(approve[0], detectedAt);
  const denyIndex = screenChoice(deny[0], detectedAt);
  if (approveIndex === null || denyIndex === null) return null;
  return { noticeDetectedAt: detectedAt, approve: approveIndex, deny: denyIndex };
}

/**
 * The hook approval's command as the computer sent it. In Broadcast mode the chat core masks `summary` too and keeps
 * the real text in `realSummary` (gx-chat-core `transcript/screen_mask.rs`, `real_twin_key`); gxserver refuses an
 * answer that names the masked one.
 */
function hookCommand(prompt: JsonRecord | null): string {
  return str(prompt, 'realSummary') || str(prompt, 'summary');
}

/**
 * Whether the screen card asks the hook approval's command: the command the chat core draws on it (`approval.code`,
 * Claude Code's panel as gxserver read it, `permissionRequest.content`) is the hook's `summary`, line breaks and spaces
 * aside, and gxserver cut neither. In Broadcast mode the real texts are compared (`realCode`, `hookCommand`): two
 * commands that differ only in a masked part would read the same.
 *
 * CDXC:Notifications 2026-12-04 WHY:
 * The buttons show the hook approval's command, but a tap answers the screen card shown when it is sent, and Claude
 * Code's screen prompt names no tool call. A hook card can stand on after its call is gone (gxserver
 * `session_chat_approval_call.rs`), so beside the next call's prompt the widget would show one command while Approve
 * allowed another. Line breaks and spaces do not count because Claude wraps a long command across the panel's rows,
 * also inside a word, and gxserver keeps each row as a line once it has taken off Claude's `│` gutter
 * (`session_chat_claude_permission.rs`). A command gxserver cut (`summaryCutAt` on the hook's approval, `codeCut` on
 * the screen card) gets no buttons rather than a comparison of what is left: the hook's summary keeps 2,000 characters
 * at each end, the panel its first 54 and last 26 lines, so the two leave out different parts; two commands alike at
 * both ends but not in the middle would pass, the case gxserver's own cut guards against
 * (`session_chat_approval_cut.rs`), and a cut text could read exactly as another command that writes the count line
 * itself. Only commands over 4,000 characters or 80 lines are cut; their row says "Needs you", answered in the app or
 * on the computer.
 */
function screenAsksHookCommand(document: ApprovalDocument, prompt: JsonRecord | null): boolean {
  const approval = obj(obj(document.terminalNotice)?.approval);
  const cut = num(prompt, 'summaryCutAt') !== null || str(approval, 'codeCut').length > 0;
  const screenCommand = (str(approval, 'realCode') || str(approval, 'code')).replace(/\s+/gu, '');
  return !cut && screenCommand.length > 0 && screenCommand === hookCommand(prompt).replace(/\s+/gu, '');
}

/**
 * The hook's approval as the chat shows it (not restoring an answer), with the id of the call that asked: on its own
 * card, or on Claude Code's screen card that hides it while asking the same command (`screenRows`,
 * `screenAsksHookCommand`); null for anything else. The transport reads it again when it sends, so both checks hold
 * then too.
 */
export function shownApproval(document: ApprovalDocument | null): ShownApproval | null {
  if (document === null) return null;
  const card = document.questionCard;
  const prompt = obj(document.prompt);
  if (card === undefined || card.loading === true || str(prompt, 'kind') !== 'approval') return null;
  const requestId = str(prompt, 'toolUseId');
  if (requestId.length === 0) return null;
  const command = hookCommand(prompt);
  const cut = num(prompt, 'summaryCutAt') !== null || CUT_WITHOUT_WORD.test(command);
  // Held as the chat's own card is: while an answer to it is on its way, and after one until the card is gone.
  const busy = card.busy || (document.approvalPending ?? null) !== null;
  const hook = { requestId, tool: str(prompt, 'tool'), command, cut, busy, answerCard: answerCardOf(document) };
  if (card.visible === true) {
    // On Claude Code's screen without rows to pick: its hook card stands beside it, but no answer may go to that one.
    const asksOnScreen =
      document.noticeVisible === true && str(obj(document.terminalNotice), 'kind') === 'permissionPrompt';
    return hook.answerCard === 'screen' && asksOnScreen ? null : { ...hook, screen: null };
  }
  const screen = screenRows(document);
  return screen === null || !screenAsksHookCommand(document, prompt) ? null : { ...hook, screen };
}

/**
 * Whether Approve and Deny may answer the shown approval with exact buttons (the computer's gxserver binding named
 * answers aside): not while an answer is on its way, only with the whole command the card shows, on the screen card
 * only with the hook's tool beside it, and on the hook's card only where the answer goes there (`answerCardOf`) or
 * where Claude Code's screen card for the same command is still to come (`awaitsScreenCard`).
 */
export function answersExactly(shown: ShownApproval): boolean {
  if (shown.busy || shown.cut || shown.command.length === 0) return false;
  return shown.screen === null ? shown.answerCard === 'hook' || awaitsScreenCard(shown) : shown.tool.length > 0;
}

/** Whether the shown hook card of Claude Code is answered on the screen card that is still to come. */
export function awaitsScreenCard(shown: ShownApproval): boolean {
  return shown.answerCard === 'screen' && shown.screen === null && shown.tool === COMMAND_TOOL;
}

/** The request the widgets and the Live Activity get for a chat's document; null when it has none. */
export function approvalFromDocument(
  document: ApprovalDocument | null,
  bindsNamedAnswers: boolean,
): LiveActivityApproval | null {
  const shown = shownApproval(document);
  if (shown === null) return null;
  const answerable = bindsNamedAnswers && answersExactly(shown);
  if (!answerable) return { requestId: shown.requestId, answerable };
  // The app's cards write hidden characters out (gx-chat-core `questions/approval_text.rs`) and mask private values in
  // Broadcast mode; so do these. Without that text the card's own `summary` is drawn, masked as well.
  const display = document?.questionCard?.approvalDisplay?.command?.fullText || str(document?.prompt, 'summary');
  // An empty `display` reads as none there, and the real command would be drawn (`shownText` in GhostexBoard.swift).
  if (display.length === 0) return { requestId: shown.requestId, answerable: false };
  const request: LiveActivityApproval = { requestId: shown.requestId, command: shown.command, answerable };
  if (display !== shown.command) request.display = display;
  return request;
}

/** The title gxserver gives OMP's tool approval that the chat leaves to the terminal (`OMP_TOOL_APPROVAL_TITLE`). */
const OMP_TOOL_APPROVAL_TITLE = 'OMP is waiting for tool approval';

/**
 * Whether the approval card the chat shows answers only in the terminal: the hook's card is not drawn and the notice
 * the chat shows is a permission request without a row to answer (gxserver `is_permission_request` and not
 * `is_answerable`: Claude Code's or Antigravity's prompt read without rows, or OMP's tool approval, which its card never
 * answers), whose card offers Terminal view (`switchToTerminal`) and nothing else that answers it (`NoticeCard`).
 * Read from the chat document as the app draws it, never from the terminal's drawing.
 *
 * SEE-ALSO: Ghostex server/src/session_chat_notice/types.rs (`is_answered_in_terminal`, `is_omp_tool_approval`),
 * packages/gx-chat-core/src/questions/gates.rs (`question_card_visible`).
 */
export function answeredOnlyInTerminal(document: ApprovalDocument | null): boolean {
  if (document === null || document.questionCard?.visible === true || document.noticeVisible !== true) return false;
  const notice = obj(document.terminalNotice);
  const kind = str(notice, 'kind');
  const permission =
    (kind === 'permissionPrompt' && arr(notice?.choices).length === 0 && obj(notice?.dialog) === null) ||
    (kind === 'ompInputBlocked' && str(notice, 'title') === OMP_TOOL_APPROVAL_TITLE);
  return permission && arr(notice?.actions).some((action) => str(action, 'kind') === 'switchToTerminal');
}

/**
 * What the widgets and the Live Activity get for a chat's document: the approval's request, or the "Terminal view" mark
 * where the app's card answers it only in the terminal; null when the chat shows neither.
 */
export function answerFromDocument(
  document: ApprovalDocument | null,
  bindsNamedAnswers: boolean,
): LiveActivityApproval | TerminalOnlyApproval | null {
  return (
    approvalFromDocument(document, bindsNamedAnswers) ??
    (answeredOnlyInTerminal(document) ? { answerInTerminal: true } : null)
  );
}

/** A session that waits for an approval, on the computer it runs on. */
export type ApprovalWait = {
  machine: MachineConnectionTarget;
  projectId: string;
  sessionId: string;
  /** Since when it waits (epoch ms); null when its computer sends no time. */
  since: number | null;
};

/**
 * The sessions whose row says "Needs you" (`boardStatusOf`), on computers the app can reach (`machineTarget`), the
 * one waiting longest first and those without a time last.
 */
export function approvalWaits(
  sources: readonly ActivitySource[],
  machineTarget: (machineId: string) => MachineConnectionTarget | null,
): ApprovalWait[] {
  const waits: ApprovalWait[] = [];
  for (const source of sources) {
    const machine = machineTarget(source.machineId);
    if (machine === null) continue;
    for (const session of source.summary.sessions) {
      if (boardStatusOf(session, source.summary.capabilities) !== 'approval') continue;
      const since = Date.parse(session.attentionEnteredAt);
      waits.push({
        machine,
        projectId: session.projectId,
        sessionId: session.sessionId,
        since: Number.isNaN(since) ? null : since,
      });
    }
  }
  return waits
    .map((wait, index) => ({ wait, index }))
    .sort((a, b) => {
      const left = a.wait.since ?? Number.POSITIVE_INFINITY;
      const right = b.wait.since ?? Number.POSITIVE_INFINITY;
      return left === right ? a.index - b.index : left - right;
    })
    .map(({ wait }) => wait);
}

/** A held chat as the source reads it (`RustChatHost`). */
export type ApprovalChat = {
  getState(): { document: ApprovalDocument | null };
  subscribe(listener: () => void): () => void;
  /** Broadcast mode is on and the chat is not masked with the current private values yet; absent counts as false. */
  masksHeld?(): boolean;
};

/** How Broadcast mode stands now. */
export type MaskState = {
  /** Text that leaves the app must be masked (`broadcastModeForOutsideText`), also while the setting is not known. */
  outsideText: boolean;
  /** The chat core masks what its cards draw: the setting is known to be on, and the chat page can mask. */
  inChat: boolean;
  /** Goes up with new private values (`wasmMaskGeneration`). */
  generation?: number;
};

/** An approval as a tap on a widget or the Live Activity names it. */
export type TappedApproval = { machineId: string; sessionId: string; requestId: string; command: string };

/** How long the answer a tap started may take at most; `GhostexAnswerLog.limit` on the native side. */
export const ANSWER_LIMIT_MS = 30_000;

export type ApprovalHolderDeps = {
  /** Holds a session's chat until `release` (`acquireRustChatHost`). */
  acquire(wait: ApprovalWait): { host: ApprovalChat; release: () => void };
  /** Whether the computer's gxserver refuses an answer meant for another card (`gxserverBindsNamedAnswers`). */
  bindsNamedAnswers(machineId: string): boolean;
  /** Absent, nothing is masked. */
  maskState?(): MaskState;
  /** Runs `run` after `ms` unless the returned cancel was called first; absent, a hold ends only as `hold` says. */
  after?(ms: number, run: () => void): () => void;
  /** The requests changed. */
  onChange(): void;
};

export type ApprovalHolder = {
  /** Holds the chats of the first `MAX_HELD_APPROVAL_CHATS` of `waits` and lets every other one go. */
  sync(waits: readonly ApprovalWait[]): void;
  /**
   * The requests and "Terminal view" marks by `approvalKey`, read from the held chats now; a new map only when they
   * changed or a chat asks another approval. Read now, because the widgets and the Live Activity may hear of a change
   * of Broadcast mode or of the private values before a chat does, and would else write the text it drew before.
   */
  approvals(): ApprovalSource;
  /**
   * Keeps giving the tapped approval as it was shown while its answer is under way: Claude Code's screen card goes with
   * the answer, before the computer's next list, and the card that says "Sending…" would go with it. Ends with the returned call, after `ANSWER_LIMIT_MS`, and at once
   * when the chat shows another request or another command or the session no longer waits. A command shown under other
   * masks than now is never given again.
   */
  hold(tapped: TappedApproval): () => void;
};

export function createApprovalHolder(deps: ApprovalHolderDeps): ApprovalHolder {
  /** By `approvalKey`: the chat held, which project it is of, and how to let it go. */
  const chats = new Map<string, { machineId: string; projectId: string; host: ApprovalChat; drop: () => void }>();
  let current: ApprovalSource = new Map();
  /** `current` and the id of the approval each chat asks as text, and the text `onChange` was last called for. */
  let shown = '[]';
  let announced = '[]';
  /** By `approvalKey`: the approval kept while its answer is under way, and how it was last shown, under which masks. */
  const holds = new Map<string, { tapped: TappedApproval; request: LiveActivityApproval | null; masks: string }>();

  /** What the held approval gives where the chat gives `answer`; ends the hold when the chat asks something else. */
  const held = (
    key: string,
    answer: LiveActivityApproval | TerminalOnlyApproval | null,
    masks: string,
    unmasked: boolean,
  ): LiveActivityApproval | TerminalOnlyApproval | null => {
    const hold = holds.get(key);
    if (hold === undefined) return answer;
    // Drawn before the masks that count now: never to be given again.
    if (unmasked) hold.request = null;
    const { requestId, command } = hold.tapped;
    const other = answer !== null && (!('requestId' in answer) || answer.requestId !== requestId);
    if (other || (answer !== null && 'command' in answer && answer.command !== command)) {
      holds.delete(key);
      return answer;
    }
    if (answer !== null && 'command' in answer) {
      if (!unmasked) Object.assign(hold, { request: answer, masks });
      return answer;
    }
    return hold.masks === masks && hold.request !== null ? hold.request : { requestId, answerable: false };
  };

  const read = (): void => {
    const mask = deps.maskState?.() ?? { outsideText: false, inChat: false };
    const masks = JSON.stringify([mask.outsideText, mask.inChat, mask.outsideText ? (mask.generation ?? 0) : 0]);
    const next = new Map<string, LiveActivityApproval | TerminalOnlyApproval>();
    for (const [key, chat] of chats) {
      const unmasked = mask.outsideText && (!mask.inChat || chat.host.masksHeld?.() === true);
      const now = answerFromDocument(chat.host.getState().document, deps.bindsNamedAnswers(chat.machineId));
      const answer = held(key, now, masks, unmasked);
      if (answer === null) continue;
      const bare = unmasked && 'requestId' in answer;
      next.set(key, bare ? { requestId: answer.requestId, answerable: false } : answer);
    }
    // Which approval a chat asks is a change by itself, also under a hold: the Inbox reads there if it was answered.
    const asked = [...chats].map(([key, { host }]) => [key, str(host.getState().document?.prompt, 'toolUseId')]);
    const text = JSON.stringify([...next, ...asked]);
    if (text === shown) return;
    shown = text;
    current = next;
  };

  const recompute = (): void => {
    read();
    if (shown === announced) return;
    announced = shown;
    deps.onChange();
  };

  const drop = (key: string): void => {
    chats.get(key)?.drop();
    chats.delete(key);
    holds.delete(key);
  };

  return {
    hold(tapped) {
      const key = approvalKey(tapped.machineId, tapped.sessionId);
      const hold = { tapped, request: null, masks: '' };
      // Read before the answer goes out: the card as it is shown now.
      holds.set(key, hold);
      read();
      const end = (): void => {
        cancel?.();
        if (holds.get(key) !== hold) return;
        holds.delete(key);
        recompute();
      };
      const cancel = deps.after?.(ANSWER_LIMIT_MS, end);
      return end;
    },
    sync(waits) {
      const entries = waits.map((wait) => [approvalKey(wait.machine.id, wait.sessionId), wait] as const);
      // A session whose answer is under way keeps its chat, also when others wait longer now.
      const wanted = new Map(
        [...entries.filter(([key]) => holds.has(key)), ...entries.filter(([key]) => !holds.has(key))].slice(
          0,
          MAX_HELD_APPROVAL_CHATS,
        ),
      );
      for (const key of [...holds.keys()]) if (!wanted.has(key)) holds.delete(key);
      for (const [key, chat] of [...chats]) {
        const wait = wanted.get(key);
        if (wait === undefined || wait.projectId !== chat.projectId) drop(key);
      }
      for (const [key, wait] of wanted) {
        if (chats.has(key)) continue;
        const { host, release } = deps.acquire(wait);
        const unsubscribe = host.subscribe(recompute);
        chats.set(key, {
          machineId: wait.machine.id,
          projectId: wait.projectId,
          host,
          drop: () => {
            unsubscribe();
            release();
          },
        });
      }
      recompute();
    },
    approvals() {
      read();
      return current;
    },
  };
}
