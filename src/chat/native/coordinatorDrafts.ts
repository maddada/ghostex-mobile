/**
 * New chats that start as a coordinator: the ones whose Coordinator pill is on, by session key (`attachSessionKey`),
 * until their first message goes. Kept outside the chat box, so leaving such a chat and coming back finds it as it was.
 * The computer's way: Coordinator opens a new chat with the pill on, and Send makes that chat the coordinator
 * (apps/desktop/src/app/gx_store/unified_new_session.rs `start_new_coordinator_draft`, native_chat/composer.rs `submit`).
 */

import { create } from 'zustand';

import type { MachineConnectionTarget } from '../../machines/credentials';
import type { SubmitOptions } from '../rust/composer';
import type { RustChatHost } from '../rust/host';
import { sessionChatRpc } from '../rust/transport';

/**
 * The line every coordinator's first message starts with (gx-chat-core `COORDINATOR_GUIDE_LINE`).
 * CDXC:AgentSkills 2026-11-20: the coordinator skill is retired for CLI help (Q4262), so the line sends it to `ghostex coordinator guide`.
 */
export const FIRST_LINE =
  'Read and adhere to this skill: run `ghostex coordinator guide` and follow what it prints for the whole session.';

type Store = {
  /** The chats with Coordinator on. */
  on: Readonly<Record<string, true>>;
};

export const useCoordinatorDrafts = create<Store>()(() => ({ on: {} }));

/** The ones just opened as a coordinator, until their chat box has said what comes next. */
const justOpened = new Set<string>();

export function isCoordinatorDraft(sessionKey: string): boolean {
  return useCoordinatorDrafts.getState().on[sessionKey] === true;
}

export function setCoordinatorDraft(sessionKey: string, wanted: boolean): void {
  if (!wanted) justOpened.delete(sessionKey);
  if (isCoordinatorDraft(sessionKey) === wanted) return;
  const { [sessionKey]: _, ...others } = useCoordinatorDrafts.getState().on;
  useCoordinatorDrafts.setState({ on: wanted ? { ...others, [sessionKey]: true } : others });
}

/** A chat the user opened with Coordinator. */
export function openedAsCoordinator(sessionKey: string): void {
  justOpened.add(sessionKey);
  setCoordinatorDraft(sessionKey, true);
}

/** Whether this chat still owes the user the hint about the next step; answers yes once. */
export function takeCoordinatorHint(sessionKey: string): boolean {
  return justOpened.delete(sessionKey);
}

/** The whole first message of a coordinator: its line, then what was set up or typed. */
export function coordinatorFirstMessage(...parts: readonly string[]): string {
  return [FIRST_LINE, ...parts.map((part) => part.trim())].filter((part) => part.length > 0).join('\n\n');
}

/** The computer's answer to a chat it made a coordinator before (server/src/coordinators/promote.rs `refuse_ineligible`). */
const ALREADY_ONE = 'That session is already a coordinator.';

/** Why the computer did not make the chat a coordinator, or null when it is one: also when an earlier answer got lost. */
export function promotionRefusal(message: string | null | undefined): string | null {
  return message == null || message.includes(ALREADY_ONE) ? null : message;
}

/** Makes a new chat a coordinator before its first message goes; the answer is why the computer refused, or null. */
export async function promoteDraft(
  machine: MachineConnectionTarget,
  draft: { projectId: string; sessionId: string; skillOnlyStart: boolean; control?: unknown },
): Promise<string | null> {
  try {
    const answer = await sessionChatRpc(machine, 'promoteCoordinator', { ...draft, forDraft: true });
    return promotionRefusal(answer.error?.message);
  } catch (error: unknown) {
    return promotionRefusal(error instanceof Error ? error.message : String(error));
  }
}

/**
 * Sends a new coordinator's first message: `promote` makes the chat a coordinator, then the text as it was at Send goes.
 * The chat box holds it meanwhile (`RustChatHost.composerInput`), so another Send sends nothing twice and what is typed
 * stays as the next text. After a refusal the box keeps its text, with Coordinator on again. False when a message
 * already waits.
 */
export function sendAsCoordinator(
  input: Pick<RustChatHost['composerInput'], 'holdText' | 'letGo' | 'submitHeld'>,
  sessionKey: string,
  promote: () => Promise<string | null>,
  onRefused: (problem: string) => void,
  opening = '',
  options?: SubmitOptions,
): boolean {
  if (!input.holdText()) return false;
  setCoordinatorDraft(sessionKey, false);
  void promote().then(async (refused) => {
    if (refused === null) {
      await input.submitHeld((held) => coordinatorFirstMessage(opening, held), 'send', options);
      return;
    }
    input.letGo();
    setCoordinatorDraft(sessionKey, true);
    onRefused(refused);
  });
  return true;
}
