/**
 * What the rows of a Live page's menu do where the page is a row of the Inbox and not open, through its computer
 * instead of a chat. In a chat the same rows go through the chat core (`chat/native/cards/pageRowMenu.ts`). The desktop's
 * twin is apps/desktop/src/app/native_inbox/page_actions.rs in the main repo, and the rows come from
 * packages/gx-chat-core/src/extras/page_menu.rs.
 */

import { showToast } from '../components/common/appToast';
import { InboxCopy } from '../copy';
import { callPageComputer as call } from '../sharing/pageFiles';
import { openPageShare } from '../sharing/pageShare';
import type { InboxPageMenu } from './list';
import { invalidatePreparedPage } from './pagesAhead';
import { refreshInbox } from './store';

const UNDO_MS = 10_000;

const failed = (title: string, why: string): void => {
  showToast(why, { error: true, title });
};

/**
 * Takes the answer to a page back, or puts it back as it was; the answer is whether it went through. Taking it back
 * shows Undo for a moment, and `onPutBack` hears whether that put it back.
 */
export async function changePageAnswer(
  machineId: string,
  pageId: string,
  putBack: boolean,
  onPutBack?: (put: boolean) => void,
): Promise<boolean> {
  const answer = await call(machineId, 'takeBackVisualPageAnswers', { pageId, ...(putBack ? { undo: true } : {}) });
  if ('refused' in answer) {
    failed(putBack ? InboxCopy.notPutBack : InboxCopy.notTakenBack, answer.refused);
    return false;
  }
  invalidatePreparedPage(machineId, pageId);
  void refreshInbox(machineId, true);
  if (!putBack) {
    showToast(InboxCopy.takenBackWords, {
      title: InboxCopy.takenBack,
      durationMs: UNDO_MS,
      action: {
        label: InboxCopy.undo,
        countsDown: true,
        onPress: () => void changePageAnswer(machineId, pageId, true).then((put) => onPutBack?.(put)),
      },
    });
  }
  return true;
}

async function star(machineId: string, from: { projectId: string; sessionId: string }, page: InboxPageMenu) {
  const params = { kind: 'pageStar', questionId: page.id, starred: !page.starred, ...from };
  const answer = await call(machineId, 'answerSessionChatPrompt', params);
  if ('refused' in answer) failed(InboxCopy.pageStarNotSaved, answer.refused);
  else void refreshInbox(machineId, true);
}

/**
 * Whether `action` is a row of the page's own menu, which it then runs. Run it once the menu is gone: a sheet or a
 * file picker cannot open over a closing one on an iPhone.
 */
export function runPageAction(
  action: string,
  machineId: string,
  from: { projectId: string; sessionId: string },
  page: InboxPageMenu,
): boolean {
  switch (action) {
    case 'takeBack':
    case 'putBack':
      void changePageAnswer(machineId, page.id, action === 'putBack');
      return true;
    case 'shareLink':
      openPageShare({ machineId, pageId: page.id, title: page.title });
      return true;
    case 'star':
      void star(machineId, from, page);
      return true;
    default:
      return false;
  }
}
