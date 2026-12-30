/**
 * Android's notification centre through `expo-notifications` (SDK 58, MIT): local notifications, the permission
 * behind the one-time ask, banners while the app is in front, taps, and push through Expo and Firebase: the phone's
 * Expo push token and its changes. Metro takes this file for `./notificationCentre` on Android and
 * `notificationCentre.ts` on the iPhone, where neither `expo-notifications` nor `expo-task-manager` is linked, so
 * nothing outside this file and `androidChannels.ts` may import them.
 *
 * A notice goes to one of the channels of `androidChannels.ts`, and Firebase shows a push itself while the app is not
 * in front, so no background task runs for one. Nothing here shares a key with a computer: a push's text goes through
 * Expo readable. The ongoing notification (`src/app/persistentNotification.ts`) is the app's own service, not part of
 * this.
 */

import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';

import { tapTarget } from '../../modules/ghostex-push/src/pushAdapter';
import { ANDROID_ALERTS_ON } from './androidAlerts';
import { alertChannels, ensureAlertChannels } from './androidChannels';
import type { PermissionAdapter, PermissionState } from './firstAsk';
import { chosenSoundName, noticeSound, noticeWords } from './notice';
import type { NotificationCentre, NotificationData } from './notify';
import type { PushAddress, PushService } from './pushToken';

export { alertChannels, ensureAlertChannels };

export const NOTIFICATIONS_SUPPORTED: boolean = ANDROID_ALERTS_ON;

/** Who carries this phone's pushes: Expo, which hands them to Firebase. */
export const PUSH_SERVICE: PushService = 'expo';

function permissionState(status: Notifications.NotificationPermissionsStatus): PermissionState {
  if (status.granted && status.status === 'granted') return 'granted';
  // Android 13 and later say `denied` before anyone was asked, and after one refusal; both can still be asked.
  return status.canAskAgain ? 'undetermined' : 'denied';
}

export const expoPermission: PermissionAdapter = {
  current: async () => permissionState(await Notifications.getPermissionsAsync()),
  request: async () => permissionState(await Notifications.requestPermissionsAsync()),
};

/** The link from iOS Settings to the app's own notification settings; Android has none. */
export function ensureProvidesAppNotificationSettings(): Promise<void> {
  return Promise.resolve();
}

/** The channel a notice with the sound of `sound` goes to (the one without a sound when null), made first. */
async function channelFor(sound: 'finished' | 'needsYou' | null): Promise<{ channelId: string } | null> {
  const channels = alertChannels();
  if (channels === undefined) return null;
  await ensureAlertChannels();
  return { channelId: channels[sound ?? 'silent'] };
}

export const expoNotificationCentre: NotificationCentre = {
  post: async (request) => {
    const { title, body } = await noticeWords(request);
    const sound = noticeSound(request.data);
    await Notifications.scheduleNotificationAsync({
      /*
      CDXC:Notifications 2026-12-24 WHY: Android has no stack by thread; a computer's push carries `machine:session` as
      its tag, and a notice with the same tag replaces the one before. The app's own notice takes that tag as its
      identifier, so one session has one notice in the shade whichever side posted it. (`threadIdentifier` would add a
      group summary, a second notice, on Android.)
      */
      identifier: request.threadId ?? request.identifier,
      content: { title, body, sound: request.sound && chosenSoundName(sound), data: request.data },
      trigger: await channelFor(request.sound ? sound : null),
    });
  },
};

/**
 * Settings › Notifications › Send a test notification: one local notification 5 seconds from now, with the chosen
 * sound of `sound` (none when null), so the person can leave the app or lock the phone and see how a notice looks and
 * sounds. It goes through the phone only, not through a computer.
 */
export async function postTestNotification(
  title: string,
  body: string,
  sound: 'finished' | 'needsYou' | null,
): Promise<void> {
  const channel = await channelFor(sound);
  await Notifications.scheduleNotificationAsync({
    identifier: 'ghostex-test-notification',
    content: { title, body, sound: sound !== null && chosenSoundName(sound) },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 5, ...channel },
  });
}

/** What a notification in front shows: the app's own banner with its sound, or nothing (a push the app took). */
const SHOWN: Notifications.NotificationBehavior = {
  shouldShowBanner: true,
  shouldShowList: true,
  shouldPlaySound: true,
  shouldSetBadge: false,
};
const TAKEN: Notifications.NotificationBehavior = {
  shouldShowBanner: false,
  shouldShowList: false,
  shouldPlaySound: false,
  shouldSetBadge: false,
};

/**
 * Shows the app's notifications while it is in front (a banner over any screen, with its own sound) and hands
 * every tap to `onTap`, including the tap that started the app (a cold start), once: Expo can report that tap both
 * as the last response and to the listener. A push that comes while the app is in front goes to `onPush` with its
 * data and whether it carries a sound: when the app takes it (true), nothing of it is shown and the app announces the
 * event itself, once; otherwise it is shown as it came.
 */
export function installNotificationCentre(
  onTap: (data: Partial<NotificationData>) => void,
  onPush: (data: unknown, sound: boolean) => boolean,
): void {
  if (!NOTIFICATIONS_SUPPORTED) return;
  Notifications.setNotificationHandler({
    handleNotification: async ({ request }) => {
      // A trigger as the native side reports it: `push` for a remote notification, else the app's own.
      const trigger: unknown = request.trigger;
      const pushed = typeof trigger === 'object' && trigger !== null && 'type' in trigger && trigger.type === 'push';
      return pushed && onPush(request.content.data, (request.content.sound ?? null) !== null) ? TAKEN : SHOWN;
    },
  });
  let lastTapped: string | null = null;
  const handle = (response: Notifications.NotificationResponse | null): void => {
    if (response === null || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    // A push without data can carry `null` here, which the SDK's type leaves out.
    const target = tapTarget(response.notification.request.content.data ?? null);
    if (target === null) return;
    Notifications.clearLastNotificationResponse();
    // With its time: every notice of a session has the same identifier.
    const tapped = `${response.notification.request.identifier}\n${response.notification.date}`;
    if (tapped === lastTapped) return;
    lastTapped = tapped;
    onTap(target);
  };
  handle(Notifications.getLastNotificationResponse());
  Notifications.addNotificationResponseReceivedListener(handle);
}

/**
 * The push project the build carries (the EAS project id in the app config), or null: a build without one
 * cannot get an Expo push token.
 */
function pushProjectId(): string | null {
  const projectId: unknown = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
  return typeof projectId === 'string' && projectId.length > 0 ? projectId : null;
}

/**
 * Fetches the phone's Expo push token (from Firebase and Expo); null when this build has no push project, rejects
 * when they give none.
 */
export async function obtainDeviceToken(): Promise<PushAddress | null> {
  const projectId = pushProjectId();
  if (projectId === null) return null;
  return { token: (await Notifications.getExpoPushTokenAsync({ projectId })).data, environment: null };
}

/**
 * Calls `onChange` with Firebase's device token each time Android announces one: after every registration, also when
 * the token is the same as before, so the caller tells a new token from a repeated one (it stays out of the log).
 */
export function watchPushToken(onChange: (deviceToken: string) => void): void {
  Notifications.addPushTokenListener((token) =>
    onChange(typeof token.data === 'string' ? token.data : JSON.stringify(token.data)),
  );
}

/** Android shares no key with a computer: none to give, none to find, none to delete. */
export function pairingKey(): Promise<string | null> {
  return Promise.resolve(null);
}

export function hasPairingKey(): Promise<boolean> {
  return Promise.resolve(false);
}

export function forgetPairingKey(): Promise<void> {
  return Promise.resolve();
}

/** Firebase shows a push itself, so Android runs nothing for one. */
export function handleBackgroundPushes(): void {}

/**
 * Compile-time only: `tsc` reads the iPhone's file for `./notificationCentre`, so this says that Android's offers
 * everything shared code takes from it.
 */
type Offers<Centre extends typeof import('./notificationCentre')> = Centre;
export type AndroidNotificationCentre = Offers<typeof import('./notificationCentre.android')>;
