/**
 * Someone answered a shared Live page: a notice that stays until it is opened or swiped away, as the desktop's at the
 * bottom of its sidebar. The computer keeps which pages have answers the user has not seen and sends them with the
 * notification feed (`pageAnswers`), so a notice closed on one device is gone on all of them.
 *
 * CDXC:Sharing 2026-12-29 DECISION: User, of answers to a shared page: "we don't show notification about this we need even a toast". One notice for all pages of all computers: the latest page's line and how many more there are.
 * SEE-ALSO: apps/desktop/src/app/native_sidebar/page_answers_notice.rs, server/src/visual_pages/answer_notices.rs.
 */

import type * as PageReopenModule from '../chat/native/cards/pageReopen';
import { clearToast, showToast } from '../components/common/toastStore';
import { PageAnswerNoticeCopy } from '../copy';
import { visualPageAddress } from '../webPreview/machineLinks';
import type { PageAnswerNotice } from './feedContract';

type Held = PageAnswerNotice & { machineId: string };
type Close = (machineId: string, pageIds: readonly string[]) => void;

const held = new Map<string, readonly Held[]>();
let shown: { id: number; words: string } | null = null;

function open(notice: Held): void {
  const page = visualPageAddress(notice.url);
  if (page === null) return;
  // Loaded on use: the chat's screens read the feed store, which reads this.
  const { reopenPage } = require('../chat/native/cards/pageReopen') as typeof PageReopenModule;
  reopenPage({
    machineId: notice.machineId,
    pageId: notice.pageId,
    page: { ...page, path: `${page.path}#gx-answers=1` },
    from: { projectId: notice.projectId, sessionId: notice.sessionId },
  });
}

/** What `machineId` says now; `close` tells it which notices were opened or closed here. */
export function notePageAnswers(machineId: string, notices: readonly PageAnswerNotice[], close: Close): void {
  if (notices.length === 0 && !held.has(machineId)) return;
  if (notices.length === 0) held.delete(machineId);
  else held.set(
      machineId,
      notices.map((notice) => ({ ...notice, machineId })),
    );
  show(close);
}

function show(close: Close): void {
  const all = [...held.values()].flat().sort((a, b) => b.at - a.at);
  const first = all[0];
  if (first === undefined) {
    if (shown !== null) clearToast(shown.id);
    shown = null;
    return;
  }
  const title = PageAnswerNoticeCopy.answered(first.who, first.title);
  const message = all.length > 1 ? PageAnswerNoticeCopy.more(all.length - 1) : PageAnswerNoticeCopy.open;
  const words = `${title}\n${message}`;
  if (shown !== null && shown.words !== words) clearToast(shown.id);
  const done = (notices: readonly Held[]): void => {
    shown = null;
    for (const id of new Set(notices.map((notice) => notice.machineId))) {
      const pages = notices.filter((notice) => notice.machineId === id).map((notice) => notice.pageId);
      const left = (held.get(id) ?? []).filter((notice) => !pages.includes(notice.pageId));
      if (left.length === 0) held.delete(id);
      else held.set(id, left);
      close(id, pages);
    }
    show(close);
  };
  const id = showToast(message, {
    title,
    kind: 'info',
    lasting: true,
    key: `page-answers:${words}`,
    action: {
      label: PageAnswerNoticeCopy.openAction,
      onPress: () => {
        open(first);
        done([first]);
      },
    },
    onClosed: () => done(all),
  });
  shown = { id, words };
}
