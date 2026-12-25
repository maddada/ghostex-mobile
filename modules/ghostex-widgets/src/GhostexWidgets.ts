import { NativeModule, requireOptionalNativeModule } from 'expo';

/**
 * The app's side of the Home Screen widgets (WidgetKit, iOS): GhostexWidgetsModule.swift writes the widget snapshot
 * into the App Group container and asks WidgetKit to reload the widgets; the widgets themselves are in
 * `ios/Extension`, compiled into the widget extension `plugins/withWidgets.js` adds to the app.
 * Optional on purpose: it exists only on iOS (null on Android) and in builds made after it.
 *
 * `json` is the versioned widget snapshot `src/notifications/widgetSnapshot.ts` builds.
 *
 * An Approve or Deny tapped on a widget or the Live Activity comes as an `onAnswer` event; the app answers each one
 * with `settleAnswer` under its `id` (`src/notifications/answerTransport.ts`).
 */
/** One tap on Approve or Deny, as the answer intent passed it to the app. */
export type WidgetAnswerEvent = {
  /** Names this tap for `settleAnswer`. */
  id: string;
  requestId: string;
  machineId: string;
  sessionId: string;
  /** The command the tapped card showed. */
  command: string;
  decision: 'approve' | 'deny';
  /** Whether the device was unlocked when this event was sent. */
  unlocked: boolean;
  /** When the native side took the tap (epoch ms), before this event if the tap started the app. */
  handedOverAt: number;
};

type WidgetsEvents = {
  onAnswer: (event: WidgetAnswerEvent) => void;
};

declare class GhostexWidgetsModule extends NativeModule<WidgetsEvents> {
  /** Replaces the snapshot file atomically. Rejects when the App Group container is not available. */
  writeSnapshot(json: string): Promise<void>;
  /** Deletes the snapshot file; nothing to delete is fine. */
  removeSnapshot(): Promise<void>;
  /** Asks WidgetKit to reload the Ghostex widgets' timelines. */
  reloadTimelines(): void;
  /**
   * Whether gxserver took the answer of the `onAnswer` event `id`, and why not; absent in builds before the widgets
   * answered.
   */
  settleAnswer?: (id: string, sent: boolean, reason: string | null) => Promise<void>;
}

export const GhostexWidgets = requireOptionalNativeModule<GhostexWidgetsModule>('GhostexWidgets');
