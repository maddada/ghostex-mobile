/**
 * What the app reads from a push message of a computer (gxserver through Ghostex's push relay and Apple): its `data`
 * carries the event kind (`finished`, `needsInput`, `failed`, or `agentStarted` for a push without alert), the
 * computer and session it belongs to, and the feed row it was written for (`notificationId`, optional);
 * identifiers only, never text. The app gets the data as the notification's `data` and, in a background run, under
 * `body` (`backgroundPayload` in `modules/ghostex-push`). Kept free of React Native so it is testable under
 * `bun test`.
 */

import { keptEntryOf } from '../machines/sameServer';
import {
  parsePushScreenTarget,
  parseRemoteScreenLink,
  resolveTappedNotificationScreenTarget,
  type PushScreenTarget,
} from './screenTarget';

/** The warm link's method that registers or removes the phone's push token on a computer (`POST /api/<method>`). */
export const REGISTER_PUSH_TOKEN_METHOD = 'registerPushToken';

/** What `ghostex server endpoint` lists for a computer that offers push: only such a computer gets a registration. */
export const PUSH_NOTIFICATIONS_CAPABILITY = 'pushNotifications';

/** What it lists when the computer takes Apple's device token and sends through Ghostex's push relay. */
export const PUSH_RELAY_ALERTS_CAPABILITY = 'pushRelayAlerts';

/**
 * One push message's event: any kind (only the notifying ones notify, `mapEvent`), '' without a feed row id.
 * `worker`: a coordinator's thread's own news, which the computer sends by the phone's Workers choice
 * (CDXC:Notifications 2026-11-14 in server/src/worker_alerts.rs); absent from an older computer.
 * `openSessionId`: the session a tap opens when it differs from `sessionId` (e.g. a worker approval opens its
 * coordinator); absent from an older computer.
 */
export type PushEvent = {
  kind: string;
  machineId: string;
  sessionId: string;
  notificationId: string;
  worker?: boolean;
  openSessionId?: string;
  /** The line of the Inbox a tap opens (`FeedRow.inboxItem`); absent from an older computer. */
  inboxItem?: string;
  /** Optional privacy-safe waiting-window target attached by newer computers, as `screenTarget` or in the link. */
  screenTarget?: PushScreenTarget;
};

/** Printable ASCII without spaces, as the computer writes its identifiers. */
const IDENTIFIER = /^[\x21-\x7e]+$/u;

function identifier(value: unknown, maxLength: number): string | null {
  return typeof value === 'string' && value.length <= maxLength && IDENTIFIER.test(value) ? value : null;
}

/**
 * The waiting window a push's link (`url`) names: the push relay takes no `screenTarget`, so through it the window
 * comes only in the link. Read by the rules of a tap on the push itself; only the window, the display, the reason and
 * the mode come from the link, never the computer. One that names another computer or an unreadable window gives none.
 */
function linkScreenTarget(url: unknown, machineId: string): PushScreenTarget | undefined {
  if (typeof url !== 'string' || (parseRemoteScreenLink(url)?.machineId ?? machineId) !== machineId) return undefined;
  const link = parseRemoteScreenLink(resolveTappedNotificationScreenTarget({ machineId, url }) ?? '');
  if (link === null || (link.windowId === undefined && url.includes('windowId='))) return undefined;
  const { reason, windowId, displayId, mode } = link;
  return parsePushScreenTarget({ reason, windowId, displayId, mode });
}

/** The event a push message's data names; null when it names no computer, session or kind the app can use. */
export function pushEventFromData(data: unknown): PushEvent | null {
  if (typeof data !== 'object' || data === null) return null;
  // The cast holds: `data` is a non-null object; every field taken from it is checked below.
  const record = data as Record<string, unknown>;
  const kind = identifier(record.kind, 64);
  const machineId = identifier(record.machineId, 64);
  const sessionId = identifier(record.sessionId, 64);
  if (kind === null || machineId === null || sessionId === null) return null;
  let notificationId = '';
  if (record.notificationId !== undefined) {
    const id = identifier(record.notificationId, 128);
    if (id === null) return null;
    notificationId = id;
  }
  const openSessionId = record.openSessionId !== undefined ? identifier(record.openSessionId, 64) : null;
  const inboxItem = identifier(record.inboxItem, 128);
  const screenTarget =
    record.screenTarget === undefined
      ? linkScreenTarget(record.url, machineId)
      : parsePushScreenTarget(record.screenTarget);
  return {
    kind,
    machineId,
    sessionId,
    notificationId,
    ...(record.worker === true ? { worker: true } : {}),
    ...(openSessionId !== null ? { openSessionId } : {}),
    ...(inboxItem !== null ? { inboxItem } : {}),
    ...(screenTarget !== undefined ? { screenTarget } : {}),
  };
}

/**
 * The phone's enabled computer a push names (`data.machineId`), or null when none has that id.
 *
 * The value is the phone's own id for that computer (`MachineRecord.id`): the phone sends it as `machineId` with
 * every registration of its push token (`pushToken.ts`), and the computer returns it as `data.machineId` in every
 * push. It is matched against the enabled computers by that id only; one hidden since as a double (sameServer.ts) reads
 * as the entry kept in its place.
 */
export function pushMachineId(machineId: string, machines: readonly { id: string }[]): string | null {
  const has = (id: string | null): boolean => machines.some((machine) => machine.id === id);
  if (has(machineId)) return machineId;
  const kept = keptEntryOf(machineId);
  return has(kept) ? kept : null;
}
