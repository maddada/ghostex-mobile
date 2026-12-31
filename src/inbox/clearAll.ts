/**
 * What a section of the Inbox does with all of its rows at once, beside Dismiss all for the pings (`dismissAll.ts`):
 * Merge everything for the pings that wait for a merge, Clear all for what is finished, Mark all seen for what is there
 * to review, Queue all and Dismiss all for the
 * suggestions (the user's words: `queue_all_action` in the main repo's packages/gx-chat-core/src/extras/suggestion_queue.rs), and
 * Remove for answers to chats that were deleted. Every one takes its rows away behind one Undo (`takeMany.ts`). Which
 * ones a place offers is `sectionActions`, so the whole Inbox, a project and a group read the same everywhere.
 */

import { showToast } from '../components/common/appToast';
import type { GlyphName } from '../chat/native/cards/icons';
import { InboxCopy } from '../copy';
import { canDismissAll, dismissAllPings } from './dismissAll';
import type { InboxEntry, InboxItem, InboxProject } from './list';
import { keepChanging, markPingsRead } from './store';
import { takeMany } from './takeMany';

const entriesIn = (
  projects: readonly InboxProject[],
  of: (project: InboxProject) => readonly InboxItem[],
): InboxEntry[] => projects.flatMap((project) => of(project).map((item) => ({ project, item })));

const finishedIn = (projects: readonly InboxProject[]): InboxEntry[] =>
  entriesIn(projects, (project) => project.finished.filter((item) => item.read !== null && !item.busy));
/** What is only there to look at: what waits for a merge has its own yes or no. */
const toSee = (projects: readonly InboxProject[]): InboxEntry[] =>
  entriesIn(projects, (project) =>
    project.review.filter((item) => item.review?.approve === null && item.read !== null && !item.busy),
  );
const mergeable = (projects: readonly InboxProject[]): InboxEntry[] =>
  entriesIn(projects, (project) => project.pings.filter((item) => item.merge !== null && !item.busy));
const suggested = (projects: readonly InboxProject[]): InboxEntry[] =>
  entriesIn(projects, (project) => project.suggestions.filter((item) => item.read !== null && !item.busy));
const removable = (projects: readonly InboxProject[]): InboxEntry[] =>
  entriesIn(projects, (project) => project.pings.filter((item) => item.removable));

/**
 * CDXC:Inbox 2026-12-26 DECISION: User, of the "Clear all" button on a Finished line: "dismiss all/clear all has to be
 * under 3 dots not shown directly even in inbox / or in some cases it can be just 2 checkmarks button icon but have to
 * have undo if i click it by mistake". No heading has a button in words that takes all of its rows: Finished has two
 * check marks, the others have theirs in the ⋯, in the chat's Inbox too. Supersedes the same day's buttons in words.
 * SEE-ALSO: `clear_button` in the main repo's apps/desktop/src/app/native_inbox/parts.rs.
 */
export const canClearFinished = (projects: readonly InboxProject[]): boolean => finishedIn(projects).length > 0;

/** Everything finished is seen: it leaves the Inbox on every device. */
export function clearFinished(projects: readonly InboxProject[]): void {
  const going = finishedIn(projects);
  takeMany(going, {
    command: (item) => item.read,
    words: InboxCopy.finishedCleared(going.length),
    failed: InboxCopy.finishedNotCleared,
  });
}

function seeAll(projects: readonly InboxProject[]): void {
  const going = toSee(projects);
  takeMany(going, {
    command: (item) => (item.review?.approve === null ? item.read : null),
    words: InboxCopy.allSeen(going.length),
    failed: InboxCopy.notSeen,
  });
}

/**
 * Presses Merge on every ping that has one to press.
 *
 * CDXC:Inbox 2026-12-30 SEE-ALSO: the user's decision is in the main repo's
 * packages/gx-chat-core/src/extras/inbox_dismiss_all.rs; the computer says the number on hover, the phone in `note`.
 */
function mergeAll(projects: readonly InboxProject[]): void {
  const going = mergeable(projects);
  takeMany(going, {
    command: (item) => item.merge,
    words: InboxCopy.merging(going.length),
    failed: InboxCopy.notMerged,
  });
}

/** Its Queue it; null for one of a computer whose Ghostex is from before the queue. */
const queueIt = (item: InboxItem): unknown => item.answers?.find((answer) => answer.queues === true)?.command ?? null;
const queueable = (projects: readonly InboxProject[]): InboxEntry[] =>
  suggested(projects).filter(({ item }) => queueIt(item) !== null);

function queueSuggestions(projects: readonly InboxProject[]): void {
  const going = queueable(projects);
  takeMany(going, {
    command: queueIt,
    words: InboxCopy.suggestionsQueued(going.length),
    failed: InboxCopy.suggestionsNotQueued,
  });
}

function dismissSuggestions(projects: readonly InboxProject[]): void {
  const going = suggested(projects);
  takeMany(going, {
    command: (item) => item.read,
    words: InboxCopy.suggestionsDismissed(going.length),
    failed: InboxCopy.suggestionsNotDismissed,
  });
}

/** Takes answers to deleted chats out of the list. Their computer keeps the words. */
export function removeAnswers(going: readonly InboxEntry[]): void {
  takeMany(going, {
    command: () => null,
    words: InboxCopy.answersRemoved(going.length),
    failed: InboxCopy.answersNotRemoved,
    together: async (machineId, items) => {
      const params = { op: 'removeAnswers', items: items.map(({ id }) => id), removed: true };
      const answer = await keepChanging(machineId, params, () => true);
      return answer.ok ? { ok: true, message: '' } : { ok: false, message: answer.message };
    },
  });
}

/** The ⋯ of Suggestions, which are every project's. */
export function suggestionActions(projects: readonly InboxProject[]): SectionAction[] {
  const actions: SectionAction[] = [];
  if (queueable(projects).length > 0) {
    const run = (): void => queueSuggestions(projects);
    actions.push({ key: 'queue-suggestions', label: InboxCopy.queueSuggestions, icon: 'playlist-add', run });
  }
  if (suggested(projects).length > 0) {
    const run = (): void => dismissSuggestions(projects);
    actions.push({ key: 'dismiss-suggestions', label: InboxCopy.dismissSuggestions, icon: 'x', run });
  }
  return actions;
}

async function readAllPings(projects: readonly InboxProject[]): Promise<void> {
  const unread = projects.filter(({ marksPingsRead, unread }) => marksPingsRead && unread > 0);
  const sent = await Promise.all(unread.map(markPingsRead));
  const read = unread.reduce((sum, project, at) => sum + (sent[at] === true ? project.unread : 0), 0);
  if (read > 0) showToast(InboxCopy.pingsRead(read));
}

/**
 * `note` says what it does, as hovering does on the computer. Only the three the user asked about have one ("Mark all as
 * read", "Merge everything" and "Dismiss all" of the pings); one under every row made the menu a page of text.
 */
export type SectionAction = { key: string; label: string; note?: string; icon: GlyphName; run: () => void };

/** The rows of the ⋯ of `projects`: what there is something for, in the order the list shows it. */
export function sectionActions(projects: readonly InboxProject[]): SectionAction[] {
  const actions: (SectionAction & { shown: boolean })[] = [
    {
      key: 'read-pings',
      label: InboxCopy.readAllPings,
      note: InboxCopy.readAllPingsNote,
      icon: 'mail-opened',
      shown: projects.some(({ marksPingsRead, unread }) => marksPingsRead && unread > 0),
      run: () => void readAllPings(projects),
    },
    {
      // Which ones: the menu's guard holds a tap that falls just after they changed (InboxScreen.tsx).
      key: `merge-all:${JSON.stringify(mergeable(projects).map(({ project, item }) => [project.key, item.sessionId, item.id, item.offer]))}`,
      label: InboxCopy.mergeAll,
      note: InboxCopy.mergeAllNote(mergeable(projects).length),
      icon: 'git-merge',
      shown: mergeable(projects).length > 0,
      run: () => mergeAll(projects),
    },
    {
      key: 'dismiss-all',
      label: InboxCopy.dismissAll,
      note: InboxCopy.dismissAllNote,
      icon: 'x',
      shown: canDismissAll(projects),
      run: () => dismissAllPings(projects),
    },
    {
      key: 'see-all',
      label: InboxCopy.seeAll,
      icon: 'checks',
      shown: toSee(projects).length > 0,
      run: () => seeAll(projects),
    },
    {
      key: 'clear-finished',
      label: InboxCopy.clearFinished,
      icon: 'circle-check',
      shown: canClearFinished(projects),
      run: () => clearFinished(projects),
    },
    {
      key: 'remove-answers',
      label: InboxCopy.removeAnswers,
      icon: 'trash',
      shown: removable(projects).length > 0,
      run: () => removeAnswers(removable(projects)),
    },
  ];
  return actions.filter(({ shown }) => shown);
}
