import { localized } from '../i18n';
import { fill } from '../i18n/fill';

/** Download: a file of the computer saved on the phone (`files/savePhoneFile.ts`). */
export const SaveFileCopy = localized({
  download: 'Download',
  /** The button's name for a screen reader. */
  downloadNamed: (name: string) => fill('Download {name}', { name }),
  downloading: (name: string) => fill('Downloading {name}…', { name }),
  cancel: 'Cancel',
  saved: (name: string, folder: string) => fill('{name} is saved in {folder}.', { name, folder }),
  downloads: 'Downloads',
  folderTitle: 'Where should downloads go?',
  folderText:
    'Android gives apps no access to Downloads itself, only to a folder in it. Make or pick one there, then tap Use this folder. Ghostex saves every download in it from then on.',
  folderPick: 'Choose folder',
  folderRow: 'Download folder',
  folderHelp: 'Where Download saves files on this phone.',
  folderNone: 'Not chosen yet',
  open: 'Open',
  noApp: 'No app on this phone opens this file.',
  failed: (name: string) => fill("Couldn't download {name}", { name }),
  computerMissing: 'This computer is not on the phone any more.',
  noFile: 'The computer did not send the file.',
} as const);
