/**
 * Send to Claude in a Live page's menu: the page's computer hands it to a new chat with the user's Claude, which puts
 * it on claude.ai as a private artifact (server/src/visual_pages/claude_copy.rs in the main repo, with the user's
 * decision), and that chat opens here. The desktop's twin is apps/desktop/src/app/visual_page_to_claude.rs.
 */

import { navigateWhenReady, navigationRef, personNavigations } from '../app/deepLinks';
import { chatMachineLink, unreachableMessage } from '../chat/rust/machine-link';
import { showToast } from '../components/common/appToast';
import { SendToClaudeCopy } from '../copy';
import type { MachineConnectionTarget } from '../machines/credentials';
import { machineNameById } from '../machines/store';
import { useTerminalStore } from '../terminal/sessions';

const CAPABILITY = 'sendPageToClaude';
/** The page may hold videos, which go into the file for Claude first. */
const START_TIMEOUT_MS = 120_000;

/** Whether the computer can: older ones have no such call, so the row stays away. */
export function canSendToClaude(machine: MachineConnectionTarget | undefined): boolean {
  return machine !== undefined && (chatMachineLink(machine).capabilities()?.includes(CAPABILITY) ?? false);
}

export async function sendPageToClaude(
  machine: MachineConnectionTarget,
  pageId: string,
  pageTitle: string,
): Promise<void> {
  const failed = (why: string): void => {
    showToast(why, { error: true, title: SendToClaudeCopy.failed });
  };
  showToast(SendToClaudeCopy.startingWords, { title: SendToClaudeCopy.starting });
  const pressedAt = personNavigations();
  try {
    const { error, result } = await chatMachineLink(machine).rpc('sendPageToClaude', { pageId }, START_TIMEOUT_MS);
    if (error !== null && error !== undefined) {
      failed(error.code === 'unreachable' ? unreachableMessage(machineNameById(machine.id)) : error.message);
      return;
    }
    const { projectId, sessionId } = (result ?? {}) as { projectId?: unknown; sessionId?: unknown };
    if (typeof projectId !== 'string' || typeof sessionId !== 'string') {
      failed(SendToClaudeCopy.noChat);
      return;
    }
    // It can take minutes, so the chat opens by itself only while the person waits for it.
    if (personNavigations() !== pressedAt) {
      showToast(SendToClaudeCopy.readyWords, { title: SendToClaudeCopy.ready });
      return;
    }
    const title = SendToClaudeCopy.chatTitle(pageTitle);
    const sessionKey = useTerminalStore.getState().openChatTab(machine, { sessionId, projectId, title });
    navigateWhenReady(() => navigationRef.navigate('Terminal', { sessionKey, machineId: machine.id, title }));
  } catch (caught) {
    failed(caught instanceof Error ? caught.message : String(caught));
  }
}
