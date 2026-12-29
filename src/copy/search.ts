/**
 * The search over everything (src/search/, components/sessions/SessionSearchSheet.tsx), worded as the desktop's. Kept
 * apart from src/copy.ts so that file stays under the size limit; the same rules apply (no em dashes).
 */

import { localized, t } from '../i18n';

export const SearchCopy = localized({
  placeholders: {
    all: 'Search chats, messages, files, settings…',
    chats: 'Search chats and messages…',
    pages: 'Search Live pages and your answers…',
    projects: 'Search projects…',
    files: 'Search files…',
    inbox: 'Search the Inbox and work items…',
    settings: 'Search settings…',
    prompts: 'Search saved prompts…',
  },
  kindsLabel: 'What to search',
  kinds: {
    all: 'All',
    chats: 'Chats',
    pages: 'Pages',
    projects: 'Projects',
    files: 'Files',
    inbox: 'Inbox',
    settings: 'Settings',
    prompts: 'Prompts',
  },
  groups: {
    commands: 'Commands',
    chats: 'Chats',
    pages: 'Live pages',
    messages: 'In messages',
    projects: 'Projects',
    spaces: 'Spaces',
    inbox: 'Inbox',
    work: 'Work items',
    settings: 'Settings',
    files: 'Files',
    bots: 'GBots and automations',
    prompts: 'Saved prompts',
  },
  more: (count: number) => t('{count} more').replace('{count}', String(count)),
  moreLabel: (count: number, group: string) =>
    t('Show {count} more in {group}')
      .replace('{count}', String(count))
      .replace('{group}', () => group),
  closed: 'Closed',
  outside: 'From outside Ghostex',
  waiting: 'Waiting for you',
  livePage: 'Live page',
  answered: 'Answered',
  snoozed: 'Snoozed',
  youAnswered: (answer: string) => t('You answered {answer}').replace('{answer}', () => answer),
  space: 'Space',
  work: { finished: 'Finished', moving: 'In progress', waiting: 'Waiting', later: 'Later' },
  pagesOlder: (computers: string) =>
    t('Live pages on {computers} are found by title only until its Ghostex is updated.').replace(
      '{computers}',
      () => computers,
    ),
  pagesOverSsh: (computers: string) =>
    t('Live pages on {computers} are found by title only: this phone reaches it only over SSH.').replace(
      '{computers}',
      () => computers,
    ),
  pagesMore: (count: number) =>
    t('{count} more are not listed here. Live pages in the ☰ menu shows them all.').replace('{count}', String(count)),
  pagesBuilding: (checked: number, total: number) =>
    t('Still reading your Live pages ({checked} of {total}). Some are not found yet.')
      .replace('{checked}', String(checked))
      .replace('{total}', String(total)),
  gbot: 'GBot',
  automation: 'Automation',
  off: 'Off',
  you: 'You',
  agent: 'Agent',
  searching: 'Searching…',
  filesHint: 'Type a file name to search the files of every project.',
  emptyKind: 'Nothing here yet.',
  notSearchedTitle: 'Some messages were not searched',
  notSearched: (computers: string) => t('No answer from {computers}.').replace('{computers}', () => computers),
  building: (checked: number, total: number) =>
    t('Still reading older chats ({checked} of {total}). Some messages are not found yet.')
      .replace('{checked}', String(checked))
      .replace('{total}', String(total)),
  previewHint: 'Touch and hold to see its messages',
  preview: 'Show preview',
  open: 'Open',
  earlier: 'Earlier messages are in the chat',
  later: 'The chat goes on',
  noMessages: 'No messages to show yet.',
  previewFailed: "This chat's messages could not be read. You can still open it.",
  previewOld: 'The computer needs a newer Ghostex to show messages here. You can still open the chat.',
} as const);
