import { Directory, File, Paths } from 'expo-file-system';

import { randomUuid } from './host-records';

/** Only the relative file name survives a change of the app's iOS container. */
export type KeptPicture = { file: string; size: number; name?: string };
type LocalPicture = { uri: string; name?: string };

const folder = () => new Directory(Paths.document, 'gx-chat-pictures');
const owned = /^picture-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu;

// A save can be waiting for its record to reach disk when startup cleanup runs.
const newCopies = new Set<string>();

export function isKeptPicture(value: unknown): value is KeptPicture {
  if (value === null || typeof value !== 'object') return false;
  const { file, size, name } = value as Partial<KeptPicture>;
  return (
    typeof file === 'string' &&
    owned.test(file) &&
    typeof size === 'number' &&
    Number.isSafeInteger(size) &&
    size > 0 &&
    (name === undefined || typeof name === 'string')
  );
}

/** Copy before clearing the field. The picker's originals may be evicted even while Ghostex is closed. */
export function keepPictures(pictures: readonly LocalPicture[]): KeptPicture[] {
  if (pictures.length === 0) return [];
  const directory = folder();
  directory.create({ intermediates: true, idempotent: true });
  const kept: KeptPicture[] = [];
  try {
    for (const picture of pictures) {
      const source = new File(picture.uri);
      const size = source.size;
      if (!Number.isSafeInteger(size) || size <= 0) throw new Error('Picture is unavailable');
      const file = `picture-${randomUuid()}`;
      const destination = new File(directory, file);
      if (destination.exists) throw new Error('Picture already exists');
      // Include a partial copy in the rollback if the phone runs out of space.
      kept.push({ file, size, name: picture.name ?? source.name });
      newCopies.add(file);
      source.copySync(destination);
      if (destination.size !== size) throw new Error('Incomplete picture');
    }
    return kept;
  } catch (error) {
    dropKeptPictures(kept);
    throw error;
  }
}

/** A missing or truncated file stops the entire message, including its text. */
export function readKeptPicture(picture: KeptPicture): LocalPicture {
  if (!isKeptPicture(picture)) throw new Error('Invalid picture record');
  const copy = new File(folder(), picture.file);
  if (copy.size !== picture.size) throw new Error('Picture is missing or incomplete');
  return { uri: copy.uri, name: picture.name };
}

function removeCopy(file: string): void {
  try {
    const copy = new File(folder(), file);
    if (copy.exists) copy.delete();
    newCopies.delete(file);
  } catch {
    // A failed deletion must never turn a delivered message into a retry.
  }
}

/** Only after the message's removal is durable, or when the save itself failed. */
export function dropKeptPictures(pictures: readonly KeptPicture[]): void {
  for (const picture of pictures) {
    if (isKeptPicture(picture)) removeCopy(picture.file);
  }
}

/**
 * A crash may leave a copy between writing the file and committing the message, or between removing
 * the message and deleting the file. At startup compare only earlier launches' files with every
 * saved record, including those of computers the phone can't reach. An incomplete read must throw.
 */
export async function sweepKeptPictures(readAll: () => Promise<readonly KeptPicture[]>): Promise<void> {
  try {
    const directory = folder();
    if (!directory.exists) return;
    const candidates = directory.list().filter((item) => item instanceof File && owned.test(item.name));
    if (!candidates.length) return;
    const live = await readAll();
    if (!live.every(isKeptPicture)) return;
    const keep = new Set(live.map((picture) => picture.file));
    for (const { name } of candidates) {
      if (!keep.has(name) && !newCopies.has(name)) removeCopy(name);
    }
  } catch {
    // The next launch can try again when both the files and the records are readable.
  }
}
