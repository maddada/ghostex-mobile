/**
 * The app's notification contracts over the native push module (`GhostexPush.ts`), for
 * `src/notifications/notificationCentre.ts`:
 *
 * - `nativePermission`: the `PermissionAdapter` of the one-time ask (`src/notifications/firstAsk.ts`);
 * - `nativeNotificationCentre`: the `NotificationCentre` notifications are posted through
 *   (`src/notifications/notify.ts`), the request's line as the notification's body and its `data` kept for the tap;
 * - `installNativeNotificationCentre`: taps, also the one that launched the app, and pushes iOS asks about in front;
 * - `obtainNativeDeviceToken`, `watchNativeDeviceToken` and `installNativeBackgroundPush`: the device token and
 *   background pushes.
 *
 * A tap reads only the notification's clear `data`, so it opens the same computer and session for the app's own
 * notification and for a push, whether or not the notification service extension replaced the push's text.
 *
 * The module is passed in, so the adapter runs under `bun test` with a fake of the native side.
 */

import type { BackgroundPushResult } from '../../../src/notifications/backgroundPush';
import { HOST_EVENT_KINDS } from '../../../src/notifications/events';
import type { PermissionAdapter } from '../../../src/notifications/firstAsk';
import type { NotificationCentre, NotificationData } from '../../../src/notifications/notify';
import { parsePushScreenTarget } from '../../../src/notifications/screenTarget';
import type { BackgroundPushPayload, GhostexPushModule, PushEnvironment, PushRoutingData } from './GhostexPush';

/** The part of the native module the adapter uses; the real module or a fake. */
export type PushNative = Pick<
  GhostexPushModule,
  | 'permissionState'
  | 'requestPermission'
  | 'registerForRemoteNotifications'
  | 'deviceToken'
  | 'post'
  | 'takePendingTaps'
  | 'answerForegroundPush'
  | 'pendingBackgroundPushes'
  | 'completeBackgroundPush'
  | 'addListener'
>;

export function nativePermission(native: PushNative): PermissionAdapter {
  return {
    current: () => native.permissionState(),
    request: () => native.requestPermission(),
  };
}

/** `soundFile`: what a notification with a sound plays, by its data (a bundled file, or `default`). */
export function nativeNotificationCentre(
  native: PushNative,
  soundFile: (data: NotificationData) => string,
): NotificationCentre {
  return {
    post: async (request) => {
      await native.post({
        identifier: request.identifier,
        title: request.title,
        body: request.line,
        sound: request.sound ? soundFile(request.data) : null,
        ...(request.threadId === undefined ? {} : { threadId: request.threadId }),
        data: { ...request.data },
      });
    },
  };
}

/**
 * The tap target of a notification's `data`: its computer and session, with the event kind, link, feed row, line of
 * the Inbox and waiting window when it carries them; null when it names no computer or session.
 */
export function tapTarget(data: PushRoutingData | null): Partial<NotificationData> | null {
  if (data === null || typeof data.machineId !== 'string' || typeof data.sessionId !== 'string') return null;
  const kind = HOST_EVENT_KINDS.find((known) => known === data.kind);
  // A thread's approval opens its coordinator, where the card is relayed (`openSessionId`,
  // CDXC:Notifications 2026-11-14 in server/src/worker_alerts.rs).
  const opens = typeof data.openSessionId === 'string' && data.openSessionId.length > 0 ? data.openSessionId : null;
  const screenTarget = parsePushScreenTarget(data.screenTarget);
  return {
    machineId: data.machineId,
    sessionId: opens ?? data.sessionId,
    ...(kind !== undefined ? { kind } : {}),
    ...(typeof data.url === 'string' ? { url: data.url } : {}),
    ...(typeof data.notificationId === 'string' ? { notificationId: data.notificationId } : {}),
    ...(typeof data.inboxItem === 'string' && data.inboxItem.length > 0 ? { inboxItem: data.inboxItem } : {}),
    ...(screenTarget !== undefined ? { screenTarget } : {}),
  };
}

/**
 * Hands every tap to `onTap`, the one that launched the app first, each notification once; a push iOS asks about
 * in front goes to `onPush` with its `data` and whether it plays a sound: taken (true), iOS shows nothing of it.
 * Returns the removal of the listeners.
 */
export function installNativeNotificationCentre(
  native: PushNative,
  onTap: (data: Partial<NotificationData>) => void,
  onPush: (data: unknown, sound: boolean) => boolean,
): () => void {
  let lastTapped: string | null = null;
  const handleTap = (tap: { identifier: string; data: PushRoutingData | null }): void => {
    const target = tapTarget(tap.data);
    if (target === null || tap.identifier === lastTapped) return;
    lastTapped = tap.identifier;
    onTap(target);
  };
  const taps = native.addListener('onTap', handleTap);
  const pushes = native.addListener('onForegroundPush', (push) => {
    native.answerForegroundPush(push.id, onPush(push.data, push.sound));
  });
  for (const tap of native.takePendingTaps()) handleTap(tap);
  return () => {
    taps.remove();
    pushes.remove();
  };
}

/** Apple's device token (hex) and the service it belongs to; a send credential, which no log line carries. */
export type DeviceToken = { token: string; environment: PushEnvironment };

/** Why iOS gave no device token: it refused (`registrationFailed`), or did not answer in time (`noAnswer`). */
export class DeviceTokenError extends Error {
  constructor(readonly code: 'registrationFailed' | 'noAnswer') {
    super(code);
  }
}

/**
 * How long iOS may take to issue the device token. Without a connection to Apple it answers neither way; a token
 * that comes later still reaches `watchNativeDeviceToken`.
 */
export const DEVICE_TOKEN_WAIT_MS = 10_000;

/**
 * Asks iOS for the device token, then `environment` for its Apple service; rejects with a `DeviceTokenError` when iOS
 * gives no token in time.
 */
export async function obtainNativeDeviceToken(
  native: PushNative,
  environment: () => Promise<PushEnvironment>,
  startTimer: (ms: number) => { expired: Promise<void>; cancel(): void },
): Promise<DeviceToken> {
  const answer = Promise.withResolvers<string>();
  const issued = native.addListener('onDeviceToken', (event) => answer.resolve(event.token));
  const failed = native.addListener('onRegistrationFailed', () =>
    answer.reject(new DeviceTokenError('registrationFailed')),
  );
  const timer = startTimer(DEVICE_TOKEN_WAIT_MS);
  void timer.expired.then(() => answer.reject(new DeviceTokenError('noAnswer')));
  try {
    const [token] = await Promise.all([answer.promise, native.registerForRemoteNotifications()]);
    return { token, environment: await environment() };
  } finally {
    issued.remove();
    failed.remove();
    timer.cancel();
  }
}

/** Calls `onChange` with each device token iOS issues (hex), first with the one it issued already. */
export function watchNativeDeviceToken(native: PushNative, onChange: (deviceToken: string) => void): () => void {
  const subscription = native.addListener('onDeviceToken', (event) => onChange(event.token));
  const current = native.deviceToken();
  if (current !== null) onChange(current);
  return () => subscription.remove();
}

/** The payload as the app's background handler reads it (`handleBackgroundPush`): `aps`, and the data under `body`. */
export function backgroundPayload(push: BackgroundPushPayload): unknown {
  return { aps: push.aps, data: { body: push.data } };
}

/**
 * Runs `handle` for each background push with the app's state when it came, also those that came before this was
 * installed (a launch in the background), and tells iOS its outcome; each push once. Returns the removal of the
 * listener.
 */
export function installNativeBackgroundPush(
  native: PushNative,
  handle: (payload: unknown, appState: BackgroundPushPayload['appState']) => Promise<BackgroundPushResult>,
): () => void {
  const started = new Set<string>();
  const run = (push: BackgroundPushPayload): void => {
    if (started.has(push.id)) return;
    started.add(push.id);
    handle(backgroundPayload(push), push.appState).then(
      (result) => native.completeBackgroundPush(push.id, result),
      () => native.completeBackgroundPush(push.id, 'failed'),
    );
  };
  const subscription = native.addListener('onBackgroundPush', run);
  for (const push of native.pendingBackgroundPushes()) run(push);
  return () => subscription.remove();
}
