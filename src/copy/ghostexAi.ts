import { localized } from '../i18n';
import { fill } from '../i18n/fill';

/**
 * The words of the pill above a Ghostex AI chat's box and of its list: what the Ghostex AI on each computer does.
 * SEE-ALSO: `tile_status_words` and `computer_status_sentence` in apps/desktop/src/app/native_sidebar/status.rs in the
 * Ghostex repository (the desktop's).
 */
export const GhostexAiCopy = localized({
  /** Beside a computer in the list. */
  activity: {
    approval: 'Needs approval',
    failed: 'Blocked or failed',
    question: 'Has a question',
    attention: 'Finished',
    working: 'Working',
  },
  offline: 'Offline',
  /** The pill's dot, for a screen reader. */
  elsewhere: {
    approval: (computer: string) => fill('{computer} needs your approval', { computer }),
    failed: (computer: string) => fill('{computer} is blocked or failed', { computer }),
    question: (computer: string) => fill('{computer} has a question', { computer }),
    attention: (computer: string) => fill('{computer} finished', { computer }),
  },
  anotherComputer: 'Another computer',
} as const);
