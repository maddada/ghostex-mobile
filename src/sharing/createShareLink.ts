/**
 * Makes a share link. The Share link sheet that is open for it hears how it went (`watchShareLink`); with the sheet
 * closed, the app's toast says so.
 *
 * CDXC:Sharing 2026-12-28 DECISION:
 * User: "when I click on create share link it closes this window and then I have to open it again and then copy please when I click create share link just copy it directly into my clipboard and keep this open okay so I can see that it changed and it like became connected so I can share it". The phone matches the desktop (share_link_popover.rs): the sheet stays, says that it is creating the link, then shows the link, which is already copied ("Link copied"), or why there is none. Closed meanwhile, the link is still made and copied, "Creating share link" shows while that takes a moment, and then "Link copied", or "Share link ready" with Copy link when the copy did not work; a failed one shows why with Retry. This replaces the part of the 2026-12-07 decision that closed the sheet at once and copied nothing by itself. The phone has no sidebar list of pending actions, so the toast carries both. JavaScript only, so it ships over the air.
 */

import * as Clipboard from 'expo-clipboard';

import { maskScreenTextsAsync } from '../broadcast/wasmMask';
import { clearToast, replaceToastMessage, showToast } from '../components/common/appToast';
import type { MachineConnectionTarget } from '../machines/credentials';
import { isBroadcastModeOn, SCREENSHOT_MODE_SYNC_KEY } from '../settingsSync/broadcastMode';
import { useSyncedEntriesStore } from '../settingsSync/syncedEntries';
import { sharingRpc, type ShareItem, type SharingState } from './api';

/** A link made in this time shows no "Creating share link" notice, so a quick one doesn't flash. */
const QUIET_MS = 600;

type CreateAnswer = { share?: ShareItem; status?: SharingState; state?: SharingState };

/** What a link is made to, on one computer. */
export type ShareLinkOrder = {
  machine: MachineConnectionTarget;
  /** The page or port on that computer (`shareLinkKey`). */
  key: string;
  subject: string;
  payload: Record<string, unknown>;
};

/** How making a link went, for the sheet that is open for it. */
export type ShareLinkOutcome =
  | { error: string }
  | { error: null; status: SharingState | undefined; copied: boolean };

type Watcher = (outcome: ShareLinkOutcome) => void;

/** The open sheet of each link, and the links being made now with what to do when their sheet closes. */
const sheets = new Map<string, Watcher>();
const making = new Map<string, () => void>();

export function shareLinkKey(machineId: string, target: string): string {
  return `${machineId}\n${target}`;
}

/** Whether a link to this is being made now. */
export function isMakingShareLink(key: string): boolean {
  return making.has(key);
}

/** The sheet for `key` is open and says itself how its link goes, until the function this returns is called. */
export function watchShareLink(key: string, watcher: Watcher): () => void {
  sheets.set(key, watcher);
  return () => {
    if (sheets.get(key) !== watcher) return;
    sheets.delete(key);
    making.get(key)?.();
  };
}

export function createShareLink(order: ShareLinkOrder): void {
  if (making.has(order.key)) return;
  void create(order);
}

/** "Subject. Reason" from the parts that are there, each ending in a full stop. */
function sentences(...parts: readonly string[]): string {
  return parts
    .filter((part) => part.length > 0)
    .map((part) => (/[.!?]$/.test(part) ? part : `${part}.`))
    .join(' ');
}

async function copy(url: string): Promise<boolean> {
  try {
    return await Clipboard.setStringAsync(url);
  } catch {
    return false;
  }
}

async function create(order: ShareLinkOrder) {
  const { machine, key, subject, payload } = order;
  let waiting = 0;
  let answered = false;
  const sayWaiting = async () => {
    // Words that could not be masked are left out of the toast; its title still says what happened.
    const [shown = ''] = (await maskScreenTextsAsync([subject])) ?? [];
    if (answered || waiting !== 0 || sheets.has(key)) return;
    waiting = showToast(shown, { title: 'Creating share link', lasting: true });
  };
  making.set(key, () => void sayWaiting());
  const slow = setTimeout(() => void sayWaiting(), QUIET_MS);
  const answer = await sharingRpc<CreateAnswer>(machine, payload);
  answered = true;
  making.delete(key);
  clearTimeout(slow);
  if (waiting !== 0) clearToast(waiting);
  const url = answer.error === null ? answer.result.share?.url : undefined;
  const why = answer.error ?? 'Ghostex could not create the link.';
  if (url === undefined || url.length === 0) {
    const sheet = sheets.get(key);
    if (sheet !== undefined) {
      sheet({ error: why });
      return;
    }
    const [safeSubject = '', safeWhy = ''] = (await maskScreenTextsAsync([subject, why])) ?? [];
    showToast(sentences(safeSubject, safeWhy), {
      error: true,
      title: 'Share link not created',
      lasting: true,
      action: { label: 'Retry', onPress: () => createShareLink(order) },
    });
    return;
  }
  const copied = await copy(url);
  const sheet = sheets.get(key);
  if (sheet !== undefined) {
    sheet({ error: null, status: answer.result?.status ?? answer.result?.state, copied });
    return;
  }
  const [safeSubject = ''] = (await maskScreenTextsAsync([subject])) ?? [];
  const passcode = answer.result?.share?.passcode;
  // CDXC:ScreenshotMode SEE-ALSO: src/broadcast/mask.ts (drop share passcodes from toasts while broadcasting; Copy still copies the real link).
  const showsPasscode = Boolean(passcode) && !isBroadcastModeOn();
  const ready = showToast(showsPasscode ? sentences(safeSubject, `Passcode ${passcode}.`) : safeSubject, {
    title: copied ? 'Link copied' : 'Share link ready',
    // The passcode stays until it was read.
    lasting: !copied || Boolean(passcode),
    action: copied
      ? undefined
      : {
          label: 'Copy link',
          onPress: () => {
            void copy(url).then((done) => {
              if (done) showToast(safeSubject, { title: 'Link copied' });
            });
          },
        },
  });
  if (showsPasscode) {
    // The toast stays until dismissed: Broadcast mode turned on meanwhile takes the passcode out of it (CodeRabbit
    // review).
    const stop = useSyncedEntriesStore.subscribe((now) => {
      if (now.values[SCREENSHOT_MODE_SYNC_KEY] !== true) return;
      stop();
      replaceToastMessage(ready, sentences(safeSubject, 'Passcode hidden in Broadcast mode.'));
    });
  }
}
