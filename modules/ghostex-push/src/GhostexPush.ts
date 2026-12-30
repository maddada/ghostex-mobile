import { NativeModule, requireOptionalNativeModule } from 'expo';

/**
 * The app's notifications through Apple's push service: `ios/GhostexPushModule.swift`, with its state and the
 * notification centre's delegate in `ios/GhostexPushCentre.swift`. iOS only: on Android the module is absent (null).
 *
 * Push needs the build's push capability, set by `plugins/withPushNotifications.js` (`GHOSTEX_PUSH_NOTIFICATIONS`).
 * A build with that switch off has no device token and no background pushes: the switch off is for builds made
 * push-less on purpose (signed without the Push Notifications capability), never for a release. Such a build has an
 * iOS over-the-air runtime version of its own and only takes updates exported with the switch off.
 */

/** A notification's routing identifiers (`data`), as the app posted them or as a push carried them in the clear. */
export type PushRoutingData = Record<string, unknown>;

export type PushTap = { identifier: string; data: PushRoutingData | null };
/** A push iOS asks about while the app is in front; `sound`: it plays one. */
export type ForegroundPush = { id: string; data: PushRoutingData | null; sound: boolean };
/**
 * A background push as iOS delivered it (`aps`, `data`, …) with the id its answer names and the app's state when it
 * came.
 */
export type BackgroundPushPayload = Record<string, unknown> & {
  id: string;
  appState: 'active' | 'background' | 'inactive';
};
export type BackgroundFetchResult = 'newData' | 'noData' | 'failed';

export type PushPostRequest = {
  identifier: string;
  title: string;
  body: string;
  /** A sound file in the app's bundle, or `default` for the system's; null: none. */
  sound: string | null;
  threadId?: string;
  data?: PushRoutingData;
  /** Posted after this many seconds instead of now. */
  delaySeconds?: number;
};

/** Apple's service a device token belongs to. */
export type PushEnvironment = 'sandbox' | 'production';

type GhostexPushEvents = {
  onDeviceToken: (event: { token: string }) => void;
  onRegistrationFailed: () => void;
  onTap: (tap: PushTap) => void;
  onForegroundPush: (push: ForegroundPush) => void;
  onBackgroundPush: (push: BackgroundPushPayload) => void;
};

export declare class GhostexPushModule extends NativeModule<GhostexPushEvents> {
  permissionState(): Promise<'granted' | 'denied' | 'undetermined'>;
  requestPermission(): Promise<'granted' | 'denied' | 'undetermined'>;
  /** Whether iOS shows the app's own entry in its notification settings; null without full authorization. */
  providesAppNotificationSettings(): Promise<boolean | null>;
  registerForRemoteNotifications(): Promise<void>;
  /** Hex, or null before iOS issued one. */
  deviceToken(): string | null;
  /**
   * The key the phone shares with a computer (standard base64), made when there is none; null when it cannot be saved
   * or read now. It goes to that computer only, never into a log.
   */
  pairingKey(machineId: string): Promise<string | null>;
  /** Whether there is a key shared with a computer, also one that cannot be read now; makes none. */
  hasPairingKey(machineId: string): Promise<boolean>;
  forgetPairingKey(machineId: string): Promise<void>;
  post(request: PushPostRequest): Promise<void>;
  takePendingTaps(): PushTap[];
  answerForegroundPush(id: string, taken: boolean): void;
  /** The background pushes no JavaScript context took yet; this context now answers them. */
  pendingBackgroundPushes(): BackgroundPushPayload[];
  completeBackgroundPush(id: string, result: BackgroundFetchResult): void;
}

export const GhostexPush = requireOptionalNativeModule<GhostexPushModule>('GhostexPush');
