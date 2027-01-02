/**
 * The folder on this phone that Download saves into on Android (`savePhoneFile.ts`): picked once with the system's folder
 * picker, which opens in Downloads, and kept. Android 11 and later let no app have Downloads itself, only a folder in it,
 * and the picker has its own button to make one.
 *
 * Only for an app or an Android too old to write to Downloads itself (`savesToDownloads`).
 *
 * CDXC:SessionChat 2026-12-29 WHY: over the air only. The system's save screen would do, but the installed app's
 * expo-intent-launcher answers a description of the picked place ("Intent { dat=content:/… }") instead of its address.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory } from 'expo-file-system';
import { create } from 'zustand';

import { GhostexNative } from '../../modules/ghostex-native/src';
import { showAlert } from '../components/common/dialog/alert';
import { SaveFileCopy } from '../copy/savePhoneFile';

const STORAGE_KEY = 'downloads.folder.v1';
/** Where the picker opens: Downloads. */
const DOWNLOADS = 'content://com.android.externalstorage.documents/document/primary%3ADownload';

/** Whether Download goes straight into Downloads, with no folder to pick. */
export function savesToDownloads(): boolean {
  return GhostexNative.canSaveToDownloads?.() === true && GhostexNative.saveToDownloads !== undefined;
}

/** The picked folder's address, for the row in Settings; `null` until one is picked or read. */
export const useDownloadFolder = create<{ uri: string | null }>(() => ({ uri: null }));

export async function readDownloadFolder(): Promise<string | null> {
  const known = useDownloadFolder.getState().uri;
  if (known !== null) return known;
  const uri = await AsyncStorage.getItem(STORAGE_KEY).catch(() => null);
  if (uri !== null) useDownloadFolder.setState({ uri });
  return uri;
}

/** Where the folder is on the phone, read from its address: `…/tree/primary%3ADownload%2FGhostex` is Download/Ghostex. */
export function downloadFolderName(uri: string): string {
  let path = uri.replace(/\/+$/u, '');
  path = path.slice(path.lastIndexOf('/') + 1);
  try {
    path = decodeURIComponent(path);
  } catch {
    // Shown as it is.
  }
  return path.slice(path.indexOf(':') + 1) || path;
}

/** Opens the system's folder picker and keeps what is picked; `null` when it was closed. */
export async function pickDownloadFolder(): Promise<Directory | null> {
  const before = await readDownloadFolder();
  let folder: Directory;
  try {
    folder = await Directory.pickDirectoryAsync(before ?? DOWNLOADS);
  } catch {
    return null;
  }
  useDownloadFolder.setState({ uri: folder.uri });
  await AsyncStorage.setItem(STORAGE_KEY, folder.uri).catch(() => undefined);
  return folder;
}

/** The folder to save in. The first time, and when the folder is gone, it asks; `null` when the person backs out. */
export async function downloadFolder(): Promise<Directory | null> {
  const uri = await readDownloadFolder();
  if (uri !== null) {
    const folder = new Directory(uri);
    if (folder.exists) return folder;
  }
  // Two files pressed before a folder is picked share one question.
  asking ??= askForFolder().finally(() => {
    asking = null;
  });
  return asking;
}

let asking: Promise<Directory | null> | null = null;

async function askForFolder(): Promise<Directory | null> {
  const go = await new Promise<boolean>((resolve) => {
    // A tap outside and Back act as Cancel.
    showAlert(SaveFileCopy.folderTitle, SaveFileCopy.folderText, [
      { text: SaveFileCopy.cancel, style: 'cancel', onPress: () => resolve(false) },
      { text: SaveFileCopy.folderPick, onPress: () => resolve(true) },
    ]);
  });
  return go ? pickDownloadFolder() : null;
}
