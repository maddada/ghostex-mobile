import { localized } from '../i18n';

/** The big player a video or sound file opens in (`docs/playerPage.ts`): its buttons' names, and what it says when it can't play. */
export const PlayerCopy = localized({
  play: 'Play',
  pause: 'Pause',
  back: 'Back 10 seconds',
  forward: 'Forward 10 seconds',
  position: 'Position',
  fullScreen: 'Full screen',
  failed: "This file can't play on the phone. Reload to try again, or open it on the computer.",
} as const);

/** The small player of a sound in a chat (`components/sound/SoundPlayer.tsx`), as the desktop says it. */
export const SoundCopy = localized({
  /** A sound that came without a name. */
  unnamed: 'Sound',
  play: 'Play',
  pause: 'Pause',
  resume: 'Resume',
  cancel: 'Cancel',
  position: 'Position',
  gone: "This sound couldn't be opened. It may have been moved or deleted.",
  unreadable: "This file couldn't be played.",
  notMade: "The sound couldn't be made.",
  linkEnded: 'The link to this sound ended before Ghostex could save it.',
} as const);
