/** Download of a Media Gen item, the same from its tile and from what a tap on it opens. */

import type { FileDownload } from '../components/common/DownloadButton';
import { baseName } from '../docs/paths';
import { savePhoneFile } from '../files/savePhoneFile';
import type { MediaGenerationItem } from './api';

/** Null while there is no file: a failed item, or one still being made. `readFile` answers its whole file. */
export function mediaDownload(
  item: MediaGenerationItem | null,
  readFile: (item: MediaGenerationItem) => Promise<string>,
): FileDownload | null {
  if (item === null || item.status !== 'completed' || !item.filePath) return null;
  const key = `media-gen\n${item.id}`;
  const name = item.fileName || baseName(item.filePath);
  return { key, name, start: () => void savePhoneFile(key, name, () => readFile(item)) };
}
