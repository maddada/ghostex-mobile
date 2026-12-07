/**
 * Autopilot's Allowed folders on a computer, read and changed from the phone: folders outside a project where
 * Autopilot may change and delete files as if they were inside it (`allowedFolders` in the computer's
 * autopilot.json, through its `/api/autopilot`).
 *
 * CDXC:Autopilot 2026-12-07 DECISION:
 * The user (Q747, "Allowed folders only"): the phone gets Allowed folders too, on Settings › Permissions with its
 * computer picker. Like the computer's row, it shows only while Delete outside the project or Change files
 * outside the project still holds, and only on a computer that sends the list. The phone has no folder picker for
 * the computer's disk, so a folder is typed (`~` is that computer's home folder). The computer cleans each path,
 * refuses the top folder of the disk and the home folder itself, and accepts a new folder only from the user's
 * own devices, which a paired phone is.
 * SEE-ALSO: server/src/autopilot/allowed_folders.rs and apps/desktop/src/app/window/settings_modal/tabs/permissions.rs
 * in the Ghostex repo.
 */

import { chatMachineLink, unreachableMessage } from '../chat/rust/machine-link';
import type { MachineConnectionTarget } from '../machines/credentials';
import { machineNameById } from '../machines/store';

const CALL_TIMEOUT_MS = 12_000;

export type AllowedFoldersReading =
  /** `applies`: a hard limit they lift still holds, so the list matters. */
  | { kind: 'values'; folders: string[]; applies: boolean }
  /** The computer's Ghostex predates Allowed folders: the phone shows nothing for it. */
  | { kind: 'unsupported' }
  | { kind: 'failed'; message: string };

type AutopilotAnswer = {
  config?: { allowedFolders?: unknown; limits?: Record<string, unknown> };
};

function readingOf(result: unknown): AllowedFoldersReading {
  const config = (result as AutopilotAnswer | null | undefined)?.config;
  if (config === undefined || !Array.isArray(config.allowedFolders)) return { kind: 'unsupported' };
  const limits = config.limits ?? {};
  return {
    kind: 'values',
    folders: config.allowedFolders.filter((folder): folder is string => typeof folder === 'string'),
    applies: limits.deleteOutsideProject !== true || limits.writeOutsideProject !== true,
  };
}

async function call(machine: MachineConnectionTarget, params: Record<string, unknown>): Promise<AllowedFoldersReading> {
  try {
    const answer = await chatMachineLink(machine).rpc('autopilot', { ...params, limit: 0 }, CALL_TIMEOUT_MS);
    if (answer.error !== null) {
      if (/unknown|not a gxserver|no gxserver endpoint/i.test(answer.error.message)) return { kind: 'unsupported' };
      return { kind: 'failed', message: answer.error.message };
    }
    return readingOf(answer.result);
  } catch (error) {
    return {
      kind: 'failed',
      message: error instanceof Error ? error.message : unreachableMessage(machineNameById(machine.id)),
    };
  }
}

/** The computer's allowed folders, or why the phone can't show them. */
export function readAllowedFolders(machine: MachineConnectionTarget): Promise<AllowedFoldersReading> {
  return call(machine, { op: 'read' });
}

/** Saves `folders` as the whole list and returns what the computer kept. */
export function saveAllowedFolders(
  machine: MachineConnectionTarget,
  folders: readonly string[],
): Promise<AllowedFoldersReading> {
  return call(machine, { op: 'set', patch: { allowedFolders: folders } });
}
