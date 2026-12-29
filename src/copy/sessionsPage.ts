/** The words of the Sessions page's project list: its rows, its title and the Spaces sheet. */

import { localized, t } from '../i18n';

/** A sentence with its values filled in, so each language places them itself. */
const fill = (sentence: string, values: Readonly<Record<string, string | number>>): string =>
  t(sentence).replace(/\{(\w+)\}/g, (whole, key: string) => String(values[key] ?? whole));

export const SessionsPageCopy = localized({
  /** The bottom bar's words, short enough for five buttons side by side; Usage is `PanesCopy.usageType`. */
  barVoice: 'Voice',
  barSearch: 'Search',
  barWeb: 'Web',
  barDevices: 'Devices',
  /** The Devices button for screen readers. */
  computers: 'Computers',
  /** Under the page's title. */
  noChats: 'No chats',
  oneChat: '1 chat',
  chats: (count: number) => fill('{count} chats', { count }),
  oneChatOn: (computer: string) => fill('1 chat on {computer}', { computer }),
  chatsOn: (count: number, computer: string) => fill('{count} chats on {computer}', { count, computer }),
  chatsMostOn: (count: number, computer: string) => fill('{count} chats, most on {computer}', { count, computer }),
  /** The sheet the title opens, and what a tap on the title does, for screen readers. */
  spaces: 'Spaces',
  titleHint: 'Shows your other Spaces',
  /** The sheet's search, from seven Spaces on, and what it says when nothing fits. */
  findSpace: 'Find a Space',
  noSpaceFound: 'No Space with that name',
  spaceMenuHint: "Touch and hold for the Space's menu",
  /** The line under the list until the first swipe between Spaces (SpaceSwipeLine.tsx). */
  swipeLeft: 'Swipe left to go to the next space',
  swipeRight: 'Swipe right to go to the previous space',
  /** The same line for screen readers, which can't swipe there: what its double tap opens. */
  nextSpace: (space: string) => fill('Next space: {space}', { space }),
  previousSpace: (space: string) => fill('Previous space: {space}', { space }),
  /** A project header's +: the agents, a terminal and a coordinator to start in it. */
  startIn: (project: string) => fill('Start something in {project}', { project }),
  options: (project: string) => fill('{project} options', { project }),
  showThreads: (count: number) => fill('Show {count} threads', { count }),
  hideThreads: (count: number) => fill('Hide {count} threads', { count }),
});
