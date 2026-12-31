/**
 * "Stop asking… > In all chats" on an approval card (gx-chat-core `questions/approval_why.rs`): Face ID or the
 * fingerprint, every time, then the computer's Skip permissions as Settings › Permissions saves it
 * (`savePermissionLevel`). The desktop's is apps/desktop/src/app/owner_security/skip_everywhere.rs.
 */

import { PermissionsCopy } from '../copy/permissions';
import type { MachineConnectionTarget } from '../machines/credentials';
import { machineNameById } from '../machines/store';
import { readPermissionLevel, savePermissionLevel } from './permissionLevel';

const LOOKS = 10;
const LOOK_EVERY_MS = 500;

/**
 * Why the computer was not changed, or null once it says itself that it is on Skip permissions: the card's request
 * goes out only then, because the computer reads the level it has saved.
 */
export async function skipPermissionsEverywhere(
  machine: MachineConnectionTarget,
  stillWanted: () => boolean,
): Promise<string | null> {
  const now = await readPermissionLevel(machine);
  if (now.kind !== 'values') return now.message;
  let sent = false;
  let refused: string | null = null;
  try {
    refused = await savePermissionLevel(
      machine,
      'skip-permissions',
      `${PermissionsCopy.notice.reason} (${machineNameById(machine.id)})`,
      now.setsFolderTrust,
      now.serverId,
      () => (sent = stillWanted()),
    );
  } catch (thrown) {
    refused = thrown instanceof Error ? thrown.message : String(thrown);
  }
  // Face ID or the fingerprint was cancelled or failed, or the request ended meanwhile.
  if (!sent) return refused?.startsWith('Nothing was changed') ? refused : `Nothing was changed: ${refused ?? ''}`;
  // Also after an error: the link may have broken after the computer saved the level.
  for (let look = 0; look < LOOKS; look += 1) {
    const saved = await readPermissionLevel(machine);
    if (saved.kind === 'values' && saved.level === 'skip-permissions') return null;
    await new Promise((done) => setTimeout(done, LOOK_EVERY_MS));
  }
  return refused ?? 'The computer did not say yet that it is on Skip permissions. Try again in a moment.';
}

/** Whether `document` holds an open "In all chats" notice that waits for the prompt, for the request `id`. */
export function asksToSkipEverywhere(document: unknown, id: string): boolean {
  if (typeof document !== 'object' || document === null) return false;
  const { asking, confirmCommand } = document as {
    asking?: unknown;
    confirmCommand?: { type?: unknown; id?: unknown };
  };
  if (asking === true && confirmCommand?.type === 'stopAsking' && confirmCommand.id === id) return true;
  return Object.values(document).some((value) => asksToSkipEverywhere(value, id));
}
