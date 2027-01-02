/**
 * Download: a file of the computer saved on the phone. Android saves it straight into Downloads, or, where the app or
 * Android is too old for that, in the folder picked once (`downloadFolder.ts`). A name that is there already gets a
 * number. The iPhone has no Downloads folder apps may write to: the share sheet offers Save to Files, Save Video,
 * AirDrop and the rest. Either way the file is whole in the cache first, so nothing half stays behind. Progress, Cancel
 * and failures are the app's one toast.
 *
 * CDXC:SessionChat 2026-12-29 DECISION:
 * User: "make sure for all videos/images/audio/pdf etc media we have button to download (to download on another machine if
 * the chat is on another machine, or to copy the file to my downloads folder no matter where they are so i can find the
 * files i care about". A picture is saved from the picture viewer (Save, Share), every other file with this button.
 * SEE-ALSO: apps/desktop/src/app/native_docs/download.rs in the main repo (the desktop's Download).
 */

import { Directory, File, FileMode, Paths } from 'expo-file-system';
import * as IntentLauncher from 'expo-intent-launcher';
import { Platform } from 'react-native';
import { create } from 'zustand';

import { GhostexNative } from '../../modules/ghostex-native/src';
import { clearToast, showToast } from '../components/common/toastStore';
import { SaveFileCopy } from '../copy/savePhoneFile';
import { computerBrowserLinkPath, computerFileUrl, projectRelativePath, viewerProject } from '../docs/mediaStream';
import { remotePathForChatFile } from '../docs/openDoc';
import { baseName } from '../docs/paths';
import { useMachinesStore } from '../machines/store';
import { mimeTypeForFileName, safeTransferFileName } from '../remoteScreen/filesApi';
import { gxserverPhoneOrigin } from '../webPreview/machineLinks';
import { downloadFolder, downloadFolderName, savesToDownloads } from './downloadFolder';

/** `Intent.FLAG_GRANT_READ_URI_PERMISSION`: lets the opening app read the saved file. */
const FLAG_GRANT_READ_URI_PERMISSION = 0x00000001;
const COPY_FOLDER = 'saved-files';
/** How much of a file is in memory while it goes to the place picked on Android. */
const PART_BYTES = 4 * 1024 * 1024;

/** The files on their way, by key: their buttons turn, and a second press starts nothing. */
export const useSavingFiles = create<Readonly<Record<string, true>>>(() => ({}));

let copies = 0;

/** Whose file it is. */
export type ComputerFile = { machineId: string | null; projectId: string; sessionId: string; path: string };

export function computerFileKey(file: ComputerFile): string {
  return `${file.machineId ?? ''}\n${file.projectId}\n${file.path}`;
}

/**
 * The address on the phone that reads a file a chat shows, through the links that also open and play it
 * (`docs/mediaStream.ts`): nothing else of the computer can be read with it.
 */
export async function chatFileAddress({ machineId, projectId, sessionId, path }: ComputerFile): Promise<string> {
  const machine = useMachinesStore.getState().machines.find((candidate) => candidate.id === machineId);
  if (machine === undefined) throw new Error(SaveFileCopy.computerMissing);
  const project = viewerProject(machine.id, projectId);
  const absolute = /^(\/|[a-z]:[\\/])/iu.test(path);
  if (project !== null && (absolute || sessionId.length === 0)) return computerFileUrl(machine, path, project);
  try {
    const link = await computerBrowserLinkPath(machine, path, projectId, sessionId);
    return `${await gxserverPhoneOrigin(machine)}${link}`;
  } catch (refusal) {
    // The computer makes a browser link only for the kinds a browser shows, so not for a document or an archive. One
    // of the project comes through the project's file link, as it does in Files; outside it the refusal stands.
    const placed = project === null ? null : remotePathForChatFile(path, project.projectPath);
    if (project === null || placed === null || projectRelativePath(placed, project.projectPath) === null) throw refusal;
    return computerFileUrl(machine, placed, project).catch(() => {
      throw refusal;
    });
  }
}

/** Download on a file of a chat or of Files. */
export function downloadComputerFile(file: ComputerFile): void {
  void savePhoneFile(computerFileKey(file), baseName(file.path), () => chatFileAddress(file));
}

/** Saves what `address` answers (a web address or a `data:` one) as `fileName`; it never throws. */
export async function savePhoneFile(key: string, fileName: string, address: () => Promise<string>): Promise<void> {
  if (useSavingFiles.getState()[key] === true) return;
  useSavingFiles.setState({ [key]: true });
  const name = safeTransferFileName(fileName);
  try {
    if (Platform.OS === 'android') await saveOnAndroid(name, address);
    else await saveOnIphone(name, address);
  } catch (failure) {
    showToast(failure instanceof Error ? failure.message : String(failure), {
      error: true,
      title: SaveFileCopy.failed(name),
    });
  } finally {
    const { [key]: _done, ...others } = useSavingFiles.getState();
    useSavingFiles.setState(others, true);
  }
}

async function saveOnAndroid(name: string, address: () => Promise<string>): Promise<void> {
  const direct = savesToDownloads();
  const folder = direct ? null : await downloadFolder();
  if (!direct && folder === null) return;
  const copy = await fetchCopy(name, address);
  if (copy === null) return;
  const type = mimeTypeForFileName(name);
  let saved: string;
  try {
    saved =
      folder === null
        ? ((await GhostexNative.saveToDownloads?.(copy.file.uri, name, type)) ?? '')
        : await saveInFolder(copy.file, folder, name, type);
  } finally {
    copy.drop();
  }
  showToast(SaveFileCopy.saved(name, folder === null ? SaveFileCopy.downloads : downloadFolderName(folder.uri)), {
    action: {
      label: SaveFileCopy.open,
      onPress: () => {
        IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
          data: saved,
          type,
          flags: FLAG_GRANT_READ_URI_PERMISSION,
        }).catch(() => showToast(SaveFileCopy.noApp, { error: true }));
      },
    },
  });
}

/** Answers the new file's address. */
async function saveInFolder(copy: File, folder: Directory, name: string, type: string): Promise<string> {
  const place = folder.createFile(name, type);
  try {
    await copyInto(copy, place);
  } catch (failure) {
    dropFile(place);
    throw failure;
  }
  return place.uri;
}

async function saveOnIphone(name: string, address: () => Promise<string>): Promise<void> {
  const copy = await fetchCopy(name, address);
  if (copy === null) return;
  try {
    // Settles once the sheet is over; a cancelled one is no failure.
    await GhostexNative.shareFile(copy.file.uri);
  } finally {
    copy.drop();
  }
}

/** The file as a copy in the cache, with a toast meanwhile; null when the person cancelled. */
async function fetchCopy(
  name: string,
  address: () => Promise<string>,
): Promise<{ file: File; drop: () => void } | null> {
  copies += 1;
  const folder = new Directory(Paths.cache, COPY_FOLDER, `${Date.now().toString(36)}-${copies}`);
  folder.create({ intermediates: true });
  const drop = () => {
    if (folder.exists) folder.delete();
  };
  let cancelled = false;
  let stop: (() => void) | null = null;
  const toast = showToast(SaveFileCopy.downloading(name), {
    lasting: true,
    kind: 'info',
    action: {
      label: SaveFileCopy.cancel,
      onPress: () => {
        cancelled = true;
        stop?.();
      },
    },
  });
  try {
    const url = await address();
    const file = new File(folder, name);
    if (url.startsWith('data:')) {
      file.create();
      await file.write(url.slice(url.indexOf(',') + 1), { encoding: 'base64' });
    } else if (!cancelled) {
      const task = File.createDownloadTask(url, file, { sessionType: 'foreground' });
      stop = () => task.cancel();
      try {
        const came = await task.downloadAsync();
        if (came === null && !cancelled) throw new Error(SaveFileCopy.noFile);
      } finally {
        stop = null;
        task.release();
      }
    }
    if (!cancelled) return { file, drop };
  } catch (failure) {
    if (!cancelled) {
      drop();
      throw failure;
    }
  } finally {
    clearToast(toast);
  }
  drop();
  return null;
}

/** Writes the copy into the new file in the picked folder, a part at a time. */
async function copyInto(copy: File, place: File): Promise<void> {
  const from = copy.open(FileMode.ReadOnly);
  try {
    const to = place.open(FileMode.WriteOnly);
    try {
      for (;;) {
        const part = await from.readBytes(PART_BYTES);
        if (part.length === 0) return;
        await to.writeBytes(part);
      }
    } finally {
      to.close();
    }
  } finally {
    from.close();
  }
}

/** Takes away a file that was not written whole. */
function dropFile(file: File): void {
  try {
    file.delete();
  } catch {
    // A place that lets nothing be deleted keeps it.
  }
}
