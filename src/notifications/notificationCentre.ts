/**
 * The iPhone's notification centre through the app's own native module (`modules/ghostex-push`): local
 * notifications, the permission behind the one-time ask, banners while the app is in front, taps, and push
 * straight from Apple: the device token, its changes, the keys the phone shares with its computers so only it reads a
 * notification's text, and the run iOS gives the app for a push with content-available.
 *
 * iOS only: Android's file is `notificationCentre.android.ts`, which Metro takes there for the same import. Nothing
 * here may import `expo-notifications` or `expo-task-manager`: both are installed, but linked on Android only.
 */

import * as Application from 'expo-application';
import { Platform } from 'react-native';

import { GhostexNotificationSettings } from '../../modules/ghostex-notification-settings/src/GhostexNotificationSettings';
import {
  GhostexPush,
  type BackgroundPushPayload,
  type GhostexPushModule,
  type PushEnvironment,
} from '../../modules/ghostex-push/src/GhostexPush';
import {
  installNativeBackgroundPush,
  installNativeNotificationCentre,
  nativeNotificationCentre,
  nativePermission,
  obtainNativeDeviceToken,
  watchNativeDeviceToken,
} from '../../modules/ghostex-push/src/pushAdapter';
import { logAppEvent } from '../app/appLog';
import type { BackgroundPushResult } from './backgroundPush';
import type { PermissionAdapter } from './firstAsk';
import { chosenSoundName, noticeSound, noticeWords } from './notice';
import type { NotificationCentre, NotificationData } from './notify';
import type { PushAddress, PushChannels, PushService } from './pushToken';

export const NOTIFICATIONS_SUPPORTED = Platform.OS === 'ios' && GhostexPush !== null;

/** Who carries this phone's pushes: Apple, straight from the computers' relay. */
export const PUSH_SERVICE: PushService = 'apple';

/** Android's notification channels (`androidChannels.ts`); the iPhone has none. */
export function alertChannels(): PushChannels | undefined {
  return undefined;
}

export function ensureAlertChannels(): Promise<void> {
  return Promise.resolve();
}

/** True only on iOS builds that include the native in-app notification settings bridge. */
const SUPPORTS_APP_SETTINGS = NOTIFICATIONS_SUPPORTED && GhostexNotificationSettings !== null;

/** The native module; every caller asks `NOTIFICATIONS_SUPPORTED` first. */
function native(): GhostexPushModule {
  if (GhostexPush === null) throw new Error('This build has no notification module');
  return GhostexPush;
}

export const expoPermission: PermissionAdapter = {
  current: () => nativePermission(native()).current(),
  request: () => nativePermission(native()).request(),
};

let appSettingsConfirmed = false;
let appSettingsRefresh: Promise<void> | null = null;
/** What the app log last said about a refresh that did not get the link, so a repeated outcome is logged once. */
let appSettingsReported: 'failed' | 'notEnabled' | null = null;

function reportAppSettings(outcome: 'failed' | 'notEnabled'): void {
  if (appSettingsReported === outcome) return;
  appSettingsReported = outcome;
  // iOS's own error text stays out of the app log, which can be exported.
  logAppEvent(
    outcome === 'failed'
      ? 'Notifications: asking iOS for the link from iOS Settings to these settings failed; asked again when the app comes back'
      : 'Notifications: iOS did not turn on the link from iOS Settings to these settings; asked again when the app comes back',
  );
}

/**
 * Users who already granted notifications in an earlier build do not hold `.providesAppNotificationSettings` yet.
 * Re-requesting while already authorized updates iOS's granted options silently without prompting. A refresh that
 * fails, or after which iOS still does not hold the option, says so in the app log; the next refresh tries again.
 */
export function ensureProvidesAppNotificationSettings(): Promise<void> {
  if (!SUPPORTS_APP_SETTINGS || appSettingsConfirmed) return Promise.resolve();
  if (appSettingsRefresh !== null) return appSettingsRefresh;
  appSettingsRefresh = (async () => {
    try {
      const provides = await native().providesAppNotificationSettings();
      if (provides === null) return;
      if (provides) {
        appSettingsConfirmed = true;
        return;
      }
      await native().requestPermission();
      if ((await native().providesAppNotificationSettings()) === true) {
        appSettingsConfirmed = true;
      } else {
        reportAppSettings('notEnabled');
      }
    } catch {
      // Startup goes on; the next launch or permission refresh tries again.
      reportAppSettings('failed');
    } finally {
      appSettingsRefresh = null;
    }
  })();
  return appSettingsRefresh;
}

export const expoNotificationCentre: NotificationCentre = {
  post: async (request) => {
    const { title, body } = await noticeWords(request);
    const centre = nativeNotificationCentre(native(), (data) => chosenSoundName(noticeSound(data)));
    await centre.post({ ...request, title, line: body });
  },
};

/**
 * Settings › Notifications › Send a test notification: one local notification 5 seconds from now, with the chosen
 * sound of `sound` (none when null), so the person can leave the app or lock the phone and see how a notice looks and
 * sounds. It goes through iOS only, not through a computer.
 */
export async function postTestNotification(
  title: string,
  body: string,
  sound: 'finished' | 'needsYou' | null,
): Promise<void> {
  await native().post({
    identifier: 'ghostex-test-notification',
    title,
    body,
    sound: sound === null ? null : chosenSoundName(sound),
    threadId: 'ghostex-test',
    delaySeconds: 5,
  });
}

/**
 * Shows the app's notifications while it is in front (a banner over any screen, with its own sound) and hands
 * every tap to `onTap`, including the tap that started the app (a cold start), once. A push that iOS asks about (the
 * app is in front, or inactive) goes to `onPush` with its data and whether it carries a sound: when the app takes it
 * (true), iOS shows nothing of it and the app announces the event itself, once; otherwise iOS shows the push as it
 * came. When iOS asks to open the app's notification settings (the link iOS shows on Ghostex's notification
 * settings), `onOpenSettings` runs on both cold and warm launches.
 */
export function installNotificationCentre(
  onTap: (data: Partial<NotificationData>) => void,
  onPush: (data: unknown, sound: boolean) => boolean,
  onOpenSettings?: () => void,
): void {
  if (!NOTIFICATIONS_SUPPORTED) return;
  installNativeNotificationCentre(native(), onTap, onPush);
  if (GhostexNotificationSettings !== null && onOpenSettings !== undefined) {
    GhostexNotificationSettings.addListener('onOpenNotificationSettings', () => onOpenSettings());
    if (GhostexNotificationSettings.consumePendingOpenSettings()) onOpenSettings();
  }
  void ensureProvidesAppNotificationSettings();
}

/**
 * Apple's service the device token belongs to, asked and read as for the Live Activity (`liveActivityPushStore.ts`):
 * the sandbox for a development build, else production, also when Expo names none (TestFlight, App Store, simulator)
 * or the question fails, which the app log says without Expo's own words.
 */
async function pushEnvironment(): Promise<PushEnvironment> {
  try {
    const value = await Application.getIosPushNotificationServiceEnvironmentAsync();
    return value === 'development' ? 'sandbox' : 'production';
  } catch {
    logAppEvent('Push: Expo did not say which Apple service this build uses; registering with production');
    return 'production';
  }
}

/** Asks iOS for the phone's device token and the Apple service it belongs to; rejects when it gives none. */
export function obtainDeviceToken(
  startTimer: (ms: number) => { expired: Promise<void>; cancel(): void },
): Promise<PushAddress | null> {
  return obtainNativeDeviceToken(native(), pushEnvironment, startTimer);
}

/**
 * Calls `onChange` with iOS's device token each time iOS announces one: after every registration, also when the
 * token is the same as before, so the caller tells a new token from a repeated one (it stays out of the log).
 */
export function watchPushToken(onChange: (deviceToken: string) => void): void {
  if (!NOTIFICATIONS_SUPPORTED) return;
  watchNativeDeviceToken(native(), onChange);
}

/** The key the phone shares with the computer `machineId`; null when it cannot be saved or read now. */
export function pairingKey(machineId: string): Promise<string | null> {
  return native().pairingKey(machineId);
}

/** Whether the phone shares a key with the computer `machineId`, also one that cannot be read now; makes none. */
export function hasPairingKey(machineId: string): Promise<boolean> {
  return native().hasPairingKey(machineId);
}

/** Deletes the key shared with the computer `machineId`, and no other. */
export function forgetPairingKey(machineId: string): Promise<void> {
  return native().forgetPairingKey(machineId);
}

/** Runs `handle` for each push with content-available and tells iOS its outcome, also for one that started the app. */
export function handleBackgroundPushes(
  handle: (payload: unknown, appState: BackgroundPushPayload['appState']) => Promise<BackgroundPushResult>,
): void {
  if (!NOTIFICATIONS_SUPPORTED) return;
  installNativeBackgroundPush(native(), handle);
}
