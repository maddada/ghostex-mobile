/**
 * What the app's own notice says and which sound it plays: one rule for the iPhone (`notificationCentre.ts`) and
 * Android (`notificationCentre.android.ts`).
 */

import { maskScreenTextsAsync } from '../broadcast/wasmMask';
import { useSettingsStore } from '../settings/store';
import { broadcastModeForOutsideText } from '../settingsSync/broadcastMode';
import type { NotificationData, NotificationRequest } from './notify';
import { effectiveSound, notificationSoundName } from './sounds';

/** The notification sound for `kind` as Settings › Notifications chose it: a bundled `.caf` file, or `default`. */
export function chosenSoundName(kind: 'finished' | 'needsYou'): string {
  return notificationSoundName(effectiveSound(kind, useSettingsStore.getState().settings));
}

/** Which sound choice a notice follows: Agent needs you for a wait, else Agent finished. */
export function noticeSound(data: NotificationData): 'finished' | 'needsYou' {
  return data.kind === 'needsInput' ? 'needsYou' : 'finished';
}

/** How long a notification waits for the Broadcast-mode mask before it posts the generic words. */
const NOTIFICATION_MASK_TIMEOUT_MS = 1_500;

/** The title and body `request` is shown with, masked in Broadcast mode. */
export async function noticeWords(request: NotificationRequest): Promise<{ title: string; body: string }> {
  /*
   * CDXC:ScreenshotMode 2026-12-19 WHY: the mask comes from the chat-core page, which Android and iOS hold back in
   * the background, so waiting for it with no limit could hold a notification for the page's 20 s start wait or lose
   * it (phone review 3). Past the limit the notification still posts, with gxserver's own Broadcast-mode words
   * (`broadcast_words` in server/src/push/message.rs) and none of the request's text.
   */
  const masked = await maskScreenTextsAsync([request.title, request.line], {
    chat: true,
    timeoutMs: NOTIFICATION_MASK_TIMEOUT_MS,
    always: broadcastModeForOutsideText(),
  });
  const [title, body] = masked ?? [
    'Ghostex',
    request.data.kind === 'finished' ? 'An agent finished.' : 'An agent needs you.',
  ];
  return { title: title ?? '', body: body ?? '' };
}
