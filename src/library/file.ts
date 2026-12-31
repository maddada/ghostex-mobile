/** Opening and saving a file of the Library on the phone. */

import { computerBrowserLinkPath, computerFileUrl, viewerProject } from '../docs/mediaStream';
import { isDrawing, previewKindForPath } from '../docs/paths';
import { phoneAppKindFor } from '../files/handToPhone';
import { savePhoneFile } from '../files/savePhoneFile';
import { useMachinesStore } from '../machines/store';
import { gxserverPhoneOrigin } from '../webPreview/machineLinks';
import { LibraryCopy } from '../copy/library';
import type { ListedItem } from './order';

/** Whether a tap shows it here; anything else is downloaded, for the phone's own apps. */
export function phoneShowsLibraryFile({ path }: ListedItem): boolean {
  return previewKindForPath(path) !== null || isDrawing(path) || phoneAppKindFor(path) === 'pdf';
}

/** `projectId` is any project of its computer: the call for a link needs one, the file may lie outside them all. */
async function addressOf(item: ListedItem, projectId: string): Promise<string> {
  const machine = useMachinesStore.getState().machines.find((candidate) => candidate.id === item.machineId);
  if (machine === undefined) throw new Error(LibraryCopy.openFailed);
  const project = viewerProject(machine.id, projectId);
  try {
    return await computerFileUrl(machine, item.path, project);
  } catch (refusal) {
    if (project === null) throw refusal;
    // Archives, tables and the like: their computer gives a link to what its Library lists.
    const link = await computerBrowserLinkPath(machine, item.path, projectId, item.sessionId ?? '');
    return `${await gxserverPhoneOrigin(machine)}${link}`;
  }
}

export function downloadLibraryFile(item: ListedItem, projectId: string): void {
  void savePhoneFile(`library\n${item.machineId}\n${item.id}`, item.name, () => addressOf(item, projectId));
}
