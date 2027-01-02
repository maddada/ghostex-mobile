import { Directory, File, Paths } from 'expo-file-system';

import type { UserAction } from './actions';
import { isKeptPicture, type KeptPicture } from './keptPictures';
import { findUploadTokens } from './uploadTokens';

export type PictureEntry = {
  key: string;
  action: Extract<UserAction, { type: 'keepPictures' }>;
  files: { token: number; picture: KeptPicture; path?: string }[];
  phase: 'pending' | 'queued' | 'draft';
};

const folder = () => new Directory(Paths.document, 'gx-chat-picture-journal');
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu;
const owned = /^([0-9a-f-]+)\.(\d+)\.(\d+)\.(json|tmp)$/iu;
type Version = { file: File; order: number; revision: number };

function check(entry: PictureEntry, id: string): void {
  const action = entry?.action;
  if (
    !uuid.test(id) ||
    !entry.key ||
    typeof entry.key !== 'string' ||
    !['pending', 'queued', 'draft'].includes(entry.phase) ||
    action?.type !== 'keepPictures' ||
    action.sendRequestId !== id ||
    typeof action.text !== 'string' ||
    typeof action.pairing !== 'string' ||
    !action.pairing ||
    !Number.isSafeInteger(action.sentAtMs) ||
    typeof action.draftVersion?.draftId !== 'string' ||
    !Number.isSafeInteger(action.draftVersion.revision) ||
    typeof action.queue !== 'boolean' ||
    typeof action.paused !== 'boolean' ||
    typeof action.interrupt !== 'boolean' ||
    !Number.isFinite(action.unsendMs) ||
    !Array.isArray(entry.files) ||
    !entry.files.every(
      ({ token, picture, path }) =>
        Number.isSafeInteger(token) &&
        token > 0 &&
        isKeptPicture(picture) &&
        (path === undefined || (typeof path === 'string' && path.length > 0)),
    )
  )
    throw new Error('Invalid saved picture message');
  // Offline messages with only remote references have no local copies.
  const tokens = [...new Set(findUploadTokens(action.text).map(({ token }) => token))];
  if (tokens.length !== entry.files.length || entry.files.some((file, i) => file.token !== tokens[i])) {
    throw new Error('Picture list does not match the message');
  }
}

function discard(file: File): void {
  try {
    file.delete();
  } catch {
    // An old generation or an incomplete write can safely wait until the next scan.
  }
}

/** The order stays fixed through upload progress, including two Send taps in the same millisecond. */
function versions(directory: Directory): Map<string, Version[]> {
  const found = new Map<string, Version[]>();
  for (const file of directory.list()) {
    if (!(file instanceof File)) continue;
    const match = owned.exec(file.name);
    if (!match || !uuid.test(match[1])) continue;
    const [, id, order, revision, suffix] = match;
    if (suffix === 'tmp') {
      discard(file);
      continue;
    }
    const list = found.get(id) ?? [];
    list.push({ file, order: Number(order), revision: Number(revision) });
    found.set(id, list);
  }
  for (const list of found.values()) list.sort((a, b) => a.revision - b.revision);
  return found;
}

/**
 * Expo can delete a move's destination before replacing it. Move to a fresh name in the same
 * directory and keep the preceding generation until then. Never report failure after committing.
 */
export function savePictureEntry(entry: PictureEntry): void {
  const id = entry.action.sendRequestId;
  check(entry, id);
  const directory = folder();
  directory.create({ intermediates: true, idempotent: true });
  const all = versions(directory);
  const earlier = all.get(id) ?? [];
  const last = earlier.at(-1);
  const order = last?.order ?? 1 + Math.max(0, ...Array.from(all.values(), (list) => list[0].order));
  const revision = (last?.revision ?? 0) + 1;
  const name = `${id}.${order}.${revision}`;
  const temp = new File(directory, name + '.tmp');
  try {
    const text = JSON.stringify(entry);
    temp.create();
    temp.writeSync(text);
    if (temp.textSync() !== text) throw new Error('Incomplete picture message');
    temp.moveSync(new File(directory, name + '.json'));
  } catch (error) {
    // A successful move changes temp.uri. Never remove the destination through that handle.
    discard(new File(directory, name + '.tmp'));
    throw error;
  }
  for (const { file } of earlier) discard(file);
}

/** Remove older generations first. A failed delete must not reveal a superseded pending send. */
export function removePictureEntry(id: string): void {
  if (!uuid.test(id)) throw new Error('Invalid picture message id');
  const directory = folder();
  directory.create({ intermediates: true, idempotent: true });
  for (const { file } of versions(directory).get(id) ?? []) file.delete();
}

/** A partial scan must never be used to decide which picture files are safe to delete. */
export function pictureEntries(): PictureEntry[] {
  const directory = folder();
  if (typeof directory.exists !== 'boolean' || typeof directory.list !== 'function') return [];
  directory.create({ intermediates: true, idempotent: true });
  const entries = Array.from(versions(directory), ([id, list]) => {
    const { file, order } = list[list.length - 1];
    const entry: PictureEntry = JSON.parse(file.textSync());
    check(entry, id);
    for (const old of list.slice(0, -1)) discard(old.file);
    return { entry, order };
  });
  entries.sort((a, b) => a.entry.action.sentAtMs - b.entry.action.sentAtMs || a.order - b.order);
  return entries.map(({ entry }) => entry);
}

/** The same join as the chat's unsent rows. Keep each send id, order and file unchanged. */
export function movePictureEntries(renames: ReadonlyMap<string, string>, marks: ReadonlyMap<string, string>): void {
  for (const entry of pictureEntries()) {
    const match = /^remote-([^:]+):/u.exec(entry.key);
    if (!match) continue;
    const dropped = match[1];
    const kept = renames.get(dropped);
    if (!kept || kept === dropped) continue;
    const pairing = marks.get(kept);
    // An older pairing is still the person's decision, just as in underPairing.
    const action = pairing && marks.get(dropped) === entry.action.pairing ? { ...entry.action, pairing } : entry.action;
    savePictureEntry({ ...entry, key: 'remote-' + kept + ':' + entry.key.slice(match[0].length), action });
  }
}
