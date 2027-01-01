import { localized } from '../i18n';
import { fill } from '../i18n/fill';

/** The question before another computer becomes the main one (components/security/MainComputerAsk.tsx): the desktop's words (tabs/sync/turn_on.rs in the main repo). */
export const MainComputerCopy = localized({
  title: (computer: string) => fill('Make {name} your main computer?', { name: computer }),
  yes: (computer: string) => fill('Use {computer}', { computer }),
  cancel: 'Cancel',
  checking: 'Checking…',
  changes: (count: number, computers: string) =>
    count === 1
      ? fill('1 setting on {computer} changes.', { computer: computers })
      : fill('{count} settings on {computers} change.', { count, computers }),
  nothingKnown: 'Nothing changes on the computers Ghostex knows about.',
  follows: (computer: string) =>
    fill("Your other computers and phones will use {computer}'s settings for what syncs.", { computer }),
  merged: (categories: string, computer: string) =>
    fill("{categories}: what your computers have is put together. Where two differ, {computer}'s is used.", {
      categories,
      computer,
    }),
  keepsCopy:
    'Each computer keeps a copy of its own first, and Go back in Settings > Sync on that computer brings it back.',
  mainUnknown: (computer: string) =>
    fill(
      "{computer} has an older Ghostex or hasn't been on lately, so what changes isn't known yet. Update Ghostex there first to see it.",
      { computer },
    ),
  mainSilent: (computer: string) =>
    fill(
      "{computer} hasn't sent its settings for this yet, so what changes isn't known. Cancel and try again in a moment to see it.",
      { computer },
    ),
  othersUnknown: (computers: string) =>
    fill(
      'Not known yet for {computers}: an older Ghostex, or not on lately. Update Ghostex there first to see what changes.',
      { computers },
    ),
  unreachable:
    "This phone can't reach your computers right now, so what changes isn't known. Cancel and try again once one of them is connected to see it.",
  show: (count: number) => (count === 1 ? fill('Show the setting', {}) : fill('Show the {count} settings', { count })),
  hide: 'Hide the list',
} as const);
