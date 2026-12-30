import { localized } from '../i18n';

/** What a file card under a message says the file is (`chat/native/transcript/MediaFiles.tsx`), as the desktop says it. */
export const MediaFileCopy = localized({
  video: 'Video',
  audio: 'Audio',
  pdf: 'PDF',
  document: 'Document',
  file: 'File',
} as const);
