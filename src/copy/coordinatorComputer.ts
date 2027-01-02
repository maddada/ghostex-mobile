import { localized, t } from '../i18n';

/** Where the threads of a coordinator's kind of work start (chat/native/composer/ComputerChoiceRow.tsx). */
export const CoordinatorComputerCopy = localized({
  title: 'Computer',
  anyFree: 'Any free computer',
  default: 'Default computer',
  main: 'Main computer',
  alwaysHeading: 'Always the same computer',
  /** In one line, in the row: Default computer · Studio. */
  withName: (choice: string, computer: string) => `${choice} · ${computer}`,
  always: (computer: string) => t('Always {computer}').replace('{computer}', () => computer),
  unavailable: 'Unavailable',
  unavailableNow: (computer: string) => t('{computer} · unavailable').replace('{computer}', () => computer),
});
