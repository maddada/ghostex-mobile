/**
 * Undo on what was sent from a Live page (`pageAnswers.ts`) opens the page again where it was: in Catch up through the
 * Inbox, or in the sheet of its chat, which is opened first when the reader went elsewhere meanwhile.
 */

import type * as DeepLinksModule from '../../../app/deepLinks';
import { sessionDeepLink } from '../../../app/deepLinkHandler';
import { reopenInRun } from '../../../inbox/pageSent';
import type { ComputerAddress } from '../../../webPreview/machineLinks';

type Reopened = {
  machineId: string;
  pageId: string;
  page: ComputerAddress;
  from: { projectId: string; sessionId: string } | undefined;
};

/** How long a page waits for its chat to come on screen. */
const WAITS_MS = 15_000;

const screens = new Map<string, (page: ComputerAddress) => void>();
let waiting: { chat: string; page: ComputerAddress; until: number } | null = null;

const chatOf = (machineId: string, sessionId: string): string => `${machineId}\u0000${sessionId}`;

/** A chat's screen came into view: `open` shows a page in its sheet. The answer ends that. */
export function onPageReopened(
  machineId: string,
  sessionId: string,
  open: (page: ComputerAddress) => void,
): () => void {
  const chat = chatOf(machineId, sessionId);
  screens.set(chat, open);
  if (waiting?.chat === chat) {
    if (waiting.until > Date.now()) open(waiting.page);
    waiting = null;
  }
  return () => {
    if (screens.get(chat) === open) screens.delete(chat);
  };
}

export function reopenPage({ machineId, pageId, page, from }: Reopened): void {
  if (reopenInRun(machineId, pageId) || from === undefined) return;
  const chat = chatOf(machineId, from.sessionId);
  const open = screens.get(chat);
  if (open !== undefined) {
    open(page);
    return;
  }
  waiting = { chat, page, until: Date.now() + WAITS_MS };
  // Loaded on use, as in `inbox/open.ts`.
  const { openDeepLink } = require('../../../app/deepLinks') as typeof DeepLinksModule;
  openDeepLink(sessionDeepLink({ machineId, sessionId: from.sessionId }));
}
