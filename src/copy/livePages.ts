/** The Live pages screen's own words (src/screens/LivePagesScreen.tsx and src/livePages/), worded as the desktop's. */

import { localized, t } from '../i18n';

export const LivePagesCopy = localized({
  title: 'Live pages',
  placeholder: 'Search pages and your answers…',
  clear: 'Clear search',
  allProjects: 'All projects',
  project: 'Project',
  projectsPlaceholder: 'Search projects…',
  noProjects: 'No project has that name.',
  answeredTitle: 'Answered or not',
  answeredBoth: 'Answered or not',
  answeredYes: 'Answered',
  answeredNo: 'Not answered',
  starredTitle: 'Starred or not',
  starredBoth: 'Starred or not',
  starredYes: 'Starred',
  starredNo: 'Not starred',
  video: 'With a video',
  best: 'Best match first',
  count: (count: number) => (count === 1 ? t('1 page') : t('{count} pages').replace('{count}', String(count))),
  waiting: 'Not answered',
  answered: 'Answered',
  starred: 'Starred',
  hasVideo: 'Video',
  you: 'You',
  emptyTitle: 'No Live pages yet',
  empty: 'Pages your agents make for you show up here.',
  nothingTitle: 'Nothing found',
  nothing: 'Try other words, or take a filter off.',
  noComputerTitle: 'No computer connected',
  noComputer: 'Live pages are read from your computers. Connect one to see them.',
  older: (computers: string) =>
    t('{computers} needs a newer Ghostex before its Live pages can be listed here.').replace(
      '{computers}',
      () => computers,
    ),
  overSsh: (computers: string) =>
    t('Live pages of {computers} cannot be listed here: this phone reaches it only over SSH.').replace(
      '{computers}',
      () => computers,
    ),
  silentTitle: 'Some Live pages are missing',
  silent: (computers: string) => t('No answer from {computers}.').replace('{computers}', () => computers),
  retry: 'Try again',
  building: (checked: number, total: number) =>
    t('Still reading your Live pages ({checked} of {total}). Some are not found yet.')
      .replace('{checked}', String(checked))
      .replace('{total}', String(total)),
} as const);
