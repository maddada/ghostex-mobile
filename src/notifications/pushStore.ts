/**
 * Push, wired to the app: the phone's device token from Apple on its computers (`pushToken.ts`) and the run iOS gives
 * the app for a push with content-available (`backgroundPush.ts`). How a push is announced while the app runs
 * is in `feedStore.ts`, with the feed's notifications; what each computer confirms about the token goes to the
 * record of announced events there (`pushAccepted`), which keeps across launches which computers accepted this
 * phone's registration, because while the app is out of front only their pushes announce their events, and
 * Settings says what that means for delivery.
 *
 * The token goes to every enabled computer whose `ghostex server endpoint` lists `pushNotifications` and
 * `pushRelayAlerts` over its warm link (`POST /api/registerPushToken` on the computer's gxserver, with the link's
 * bearer token like every other request of that link), and nowhere else; a computer that does not list the first gets
 * no registration, counts as one whose pushes the app does not count on (Settings says so) and is looked at again at
 * the next occasion, while a removal of the token still goes to it; the app remembers it as too old
 * (`noteOlderPush`), for the card that asks to update it. One that lists only the first cannot send through Apple and
 * gets the phone's Expo push token instead (`expoPushToken.ts`). A hidden computer that still holds the registration of an app version from before
 * Apple's token gets the new one once in its place. An entry that means another computer now (`pairingEpoch.ts`) keeps neither the key
 * nor what the computer before confirmed, and is registered anew, a hidden one once it is shown again.
 * The registration (with the finished, waiting and error switches and a QR-paired computer's pairing device id) runs
 * at the app's start, when the app comes back to the front, when the master switch, the finished, waiting or error
 * switch or the first ask's answer changes, when a computer is added, shown again or paired anew, and when iOS issues
 * a new token. A computer on the exec route (no gxserver API for the phone) and one whose gxserver does not know the
 * route are not asked again until the app starts again, the token changes or their link shows that this is over;
 * only the second is known to hold no token. When the person removes a computer, the screen that removes it first asks it to remove this phone's token
 * (`unregisterBeforeRemoval`, bounded by `REMOVAL_WAIT_MS` in `pushToken.ts`), before its link is closed.
 *
 * On Android the token is the phone's Expo push token and goes to every enabled computer that lists
 * `pushNotifications`, with its notification channels where the computer lists `pushChannels`; Apple, `pushRelayAlerts`
 * and the keys play no part there (`PUSH_SERVICE`).
 *
 * Background pushes are taken from when this module loads: iOS can start the app in the background for a push,
 * and then no screen is mounted and `initPushNotifications` does not run. The run brings the Live Activity and
 * widgets in line after reading the session list (`updateLiveActivity`, `updateWidgets`). iOS only.
 */

import { AppState } from 'react-native';

import { logAppEvent } from '../app/appLog';
import { chatMachineLink, onChatLinkHandshake } from '../chat/rust/machine-link';
import { useInventoryStore } from '../inventory/store';
import { onPairingChanged, onPairingSaved } from '../machines/pairingEpoch';
import { hiddenDoublesOf, keptEntryOf } from '../machines/sameServer';
import { enabledMachines, isMachineEnabled, machineDisplayLabel, useMachinesStore } from '../machines/store';
import { useSettingsStore } from '../settings/store';
import { ensureSettingsSyncLoaded } from '../settingsSync/settingsSync';
import { handleBackgroundPush } from './backgroundPush';
import { obtainExpoPushToken } from './expoPushToken';
import {
  noteOlderPush,
  pushAccepted,
  recordPushShownByIos,
  setPushSplitSupported,
  useAttentionFeedStore,
} from './feedStore';
import { updateLiveActivity } from './liveActivity';
import {
  alertChannels,
  ensureAlertChannels,
  expoPermission,
  forgetPairingKey,
  handleBackgroundPushes,
  hasPairingKey,
  NOTIFICATIONS_SUPPORTED,
  obtainDeviceToken,
  pairingKey,
  PUSH_SERVICE,
  watchPushToken,
} from './notificationCentre';
import { PUSH_NOTIFICATIONS_CAPABILITY, PUSH_RELAY_ALERTS_CAPABILITY, REGISTER_PUSH_TOKEN_METHOD } from './pushMessage';
import { PushTokenRegistration, type PushSounds, type PushTokenParams, type PushTokenSendOutcome } from './pushToken';
import { effectiveSound, notificationSoundName } from './sounds';
import { updateWidgets } from './widgets';

const PUSH_TOKEN_REQUEST_TIMEOUT_MS = 10_000;

/** How gxserver's `conflict` starts when it sends to this token under another id (server/src/push/registration.rs). */
const TOKEN_HELD = 'This push token is registered under another computer id';

function startTimer(ms: number): { expired: Promise<void>; cancel(): void } {
  const timer = Promise.withResolvers<void>();
  const handle = setTimeout(timer.resolve, ms);
  return { expired: timer.promise, cancel: () => clearTimeout(handle) };
}

/**
 * What a computer's warm link knows about push without a request: its endpoint lists `pushNotifications` (true) or
 * not (false), as the handshake that settled the link's route read it; null while the link has settled no endpoint
 * (never handshaken, on another route, or reset since), which says nothing.
 */
function offersPush(machineId: string): boolean | null {
  const machine = useMachinesStore.getState().machines.find((entry) => entry.id === machineId);
  if (machine === undefined) return null;
  return chatMachineLink(machine).capabilities()?.includes(PUSH_NOTIFICATIONS_CAPABILITY) ?? null;
}

/** Whether the computer's endpoint lists `pushRelayAlerts`; null like `offersPush`. */
function offersRelay(machineId: string): boolean | null {
  const machine = useMachinesStore.getState().machines.find((entry) => entry.id === machineId);
  if (machine === undefined) return null;
  return chatMachineLink(machine).capabilities()?.includes(PUSH_RELAY_ALERTS_CAPABILITY) ?? null;
}

/** gxserver's capability for `sessionNames` in `/api/registerPushToken`. */
const PUSH_SESSION_NAMES_CAPABILITY = 'pushSessionNames';

/** gxserver's capability for `alerts` (Sound, Silent or Off for each kind) in `/api/registerPushToken`. */
const PUSH_ALERT_CHOICES_CAPABILITY = 'pushAlertChoices';

/** gxserver's capability for separate `approvals`, `questions`, `waiting` and `workerQuestions` in `alerts`. */
const PUSH_SEPARATE_NEEDS_YOU_CAPABILITY = 'pushSeparateNeedsYou';

/** Whether the computer's endpoint lists `pushAlertChoices`; false while its link has settled no endpoint. */
function offersAlertChoices(machineId: string): boolean {
  const machine = useMachinesStore.getState().machines.find((entry) => entry.id === machineId);
  if (machine === undefined) return false;
  return chatMachineLink(machine).capabilities()?.includes(PUSH_ALERT_CHOICES_CAPABILITY) ?? false;
}

/** Whether the computer's endpoint lists `pushSeparateNeedsYou`; false while its link has settled no endpoint. */
function offersSeparateNeedsYou(machineId: string): boolean {
  const machine = useMachinesStore.getState().machines.find((entry) => entry.id === machineId);
  if (machine === undefined) return false;
  return chatMachineLink(machine).capabilities()?.includes(PUSH_SEPARATE_NEEDS_YOU_CAPABILITY) ?? false;
}

/** gxserver's capability for `sounds` (the notification sound file of each kind) in `/api/registerPushToken`. */
const PUSH_SOUNDS_CAPABILITY = 'pushSounds';

/** Whether the computer's endpoint lists `pushSounds`; false while its link has settled no endpoint. */
function offersSounds(machineId: string): boolean {
  const machine = useMachinesStore.getState().machines.find((entry) => entry.id === machineId);
  if (machine === undefined) return false;
  return chatMachineLink(machine).capabilities()?.includes(PUSH_SOUNDS_CAPABILITY) ?? false;
}

/** gxserver's capability for `channels` (an Android phone's notification channels) in `/api/registerPushToken`. */
const PUSH_CHANNELS_CAPABILITY = 'pushChannels';

/** Whether the computer's endpoint lists `pushChannels`; false while its link has settled no endpoint. */
function offersChannels(machineId: string): boolean {
  const machine = useMachinesStore.getState().machines.find((entry) => entry.id === machineId);
  if (machine === undefined) return false;
  return chatMachineLink(machine).capabilities()?.includes(PUSH_CHANNELS_CAPABILITY) ?? false;
}

/** The push sound files the Agent finished and Agent needs you sounds chose. */
function pushSounds(): PushSounds {
  const settings = useSettingsStore.getState().settings;
  return {
    finished: notificationSoundName(effectiveSound('finished', settings)),
    needsYou: notificationSoundName(effectiveSound('needsYou', settings)),
  };
}

/** Whether the computer's endpoint lists `pushSessionNames`; false while its link has settled no endpoint. */
function offersSessionNames(machineId: string): boolean {
  const machine = useMachinesStore.getState().machines.find((entry) => entry.id === machineId);
  if (machine === undefined) return false;
  return chatMachineLink(machine).capabilities()?.includes(PUSH_SESSION_NAMES_CAPABILITY) ?? false;
}

/**
 * One registration request to a computer's gxserver over its warm link. `current` is the pass's check that the
 * master switch and the token still ask for it, and that a registration was built by what the computer offers:
 * looking up the link's route can take a handshake, so it is checked again once the route is known, and nothing is
 * sent when it no longer holds (`superseded`), to no computer and from neither phone: the pass that follows builds
 * the registration anew. A registration goes
 * only to a computer whose endpoint lists `pushNotifications` (`noPush` otherwise) and, for an iPhone,
 * `pushRelayAlerts` when it carries Apple's token (`superseded` when the link reads now that it does not: the pass
 * that follows sends the Expo push token); a removal goes
 * to any, since an earlier registration may still be there. Any saved computer can be asked, a hidden one as well:
 * whom a pass asks is `pushToken.ts`'s to say.
 */
async function sendPushToken(
  machineId: string,
  params: PushTokenParams,
  current: () => boolean,
): Promise<PushTokenSendOutcome> {
  const machine = useMachinesStore.getState().machines.find((entry) => entry.id === machineId);
  if (machine === undefined) return 'unreachable';
  const link = chatMachineLink(machine);
  const route = await link.route();
  if (route === 'legacy') return 'legacy';
  if (route !== 'socket') return 'unreachable';
  if (!current()) return 'superseded';
  if (params.action === 'register') {
    // Unknown when the link was reset since its route was settled: asked again at the next occasion.
    const offers = offersPush(machineId);
    if (offers === null) return 'unreachable';
    if (!offers) return 'noPush';
    // Only Apple's token needs the relay: an Expo push token goes to every computer that offers push.
    if (params.apnsToken !== undefined && offersRelay(machineId) !== true) return 'superseded';
  }
  let answer = await link.rpc(REGISTER_PUSH_TOKEN_METHOD, params, PUSH_TOKEN_REQUEST_TIMEOUT_MS);
  if (answer.error !== null && answer.error.code === 'conflict' && params.action === 'register') {
    // The computer takes one registration per phone, and it can still be a hidden double's (machines/sameServer.ts).
    const { machines } = useMachinesStore.getState();
    const hidden = hiddenDoublesOf(machineId).filter((id) => machines.find((entry) => entry.id === id)?.disabled);
    for (const id of hidden) await removeDouble(machineId, id, current);
    if (hidden.length > 0) answer = await link.rpc(REGISTER_PUSH_TOKEN_METHOD, params, PUSH_TOKEN_REQUEST_TIMEOUT_MS);
  }
  if (
    answer.error !== null &&
    answer.error.code === 'badRequest' &&
    params.action === 'register' &&
    params.quietWhileActive !== undefined
  ) {
    // Older gxserver builds reject unknown registerPushToken fields with badRequest; retry without quietWhileActive first.
    const { quietWhileActive: _quietOmitted, ...withoutQuiet } = params;
    answer = await link.rpc(REGISTER_PUSH_TOKEN_METHOD, withoutQuiet, PUSH_TOKEN_REQUEST_TIMEOUT_MS);
    if (answer.error !== null && answer.error.code === 'badRequest' && withoutQuiet.hideProjectNames !== undefined) {
      // Even older gxserver builds also reject hideProjectNames; retry without both newer fields.
      const { hideProjectNames: _hideOmitted, ...legacyParams } = withoutQuiet;
      answer = await link.rpc(REGISTER_PUSH_TOKEN_METHOD, legacyParams, PUSH_TOKEN_REQUEST_TIMEOUT_MS);
    }
  } else if (
    answer.error !== null &&
    answer.error.code === 'badRequest' &&
    params.action === 'register' &&
    params.hideProjectNames !== undefined
  ) {
    // Older gxserver builds reject unknown registerPushToken fields with badRequest; retry without hideProjectNames.
    const { hideProjectNames: _omitted, ...legacyParams } = params;
    answer = await link.rpc(REGISTER_PUSH_TOKEN_METHOD, legacyParams, PUSH_TOKEN_REQUEST_TIMEOUT_MS);
  }
  if (answer.error === null) return 'done';
  // gxserver answers an `/api/` route it does not know with `notFound`.
  if (answer.error.code === 'notFound') return 'unsupported';
  if (answer.error.code === 'unreachable') return 'unreachable';
  if (answer.error.code === 'conflict' && answer.error.message.startsWith(TOKEN_HELD)) return 'tokenHeld';
  // A refusal or an answer the phone cannot read: not taken, so the computer keeps what it held before.
  return 'refused';
}

/** Asks the computer over the kept entry's link to remove what it holds for its hidden double; true once it did. */
async function removeDouble(keptId: string, doubleId: string, current: () => boolean): Promise<boolean> {
  const machine = useMachinesStore.getState().machines.find((entry) => entry.id === keptId);
  if (machine === undefined) return false;
  const removal = { action: 'unregister', machineId: doubleId } as const;
  const removed = await chatMachineLink(machine).rpc(REGISTER_PUSH_TOKEN_METHOD, removal, PUSH_TOKEN_REQUEST_TIMEOUT_MS);
  if (removed.error === null) return true;
  // No answer: the double's own address may lead to another computer by now, so it is not asked there.
  if (removed.error.code !== 'forbidden') return false;
  // Registered under a pairing of its own, which only that one may end.
  return (await sendPushToken(doubleId, removal, current)) === 'done';
}

const registration = new PushTokenRegistration({
  service: PUSH_SERVICE,
  permission: async () => {
    // Every registration pass asks for the permission first: Android's channels it names exist by then.
    await ensureAlertChannels().catch(() => {
      logAppEvent('Notifications: Android did not make the alert channels; tried again at the next occasion');
    });
    return expoPermission.current();
  },
  settings: () => useSettingsStore.getState().settings.notifications,
  obtainToken: () => obtainDeviceToken(startTimer),
  obtainExpoToken: obtainExpoPushToken,
  pairingKey,
  hasPairingKey,
  forgetPairingKey,
  machines: () => {
    const saved = useMachinesStore.getState();
    const hidden = saved.machines.filter((machine) => !isMachineEnabled(machine));
    return [...enabledMachines(saved), ...hidden].map((machine) => {
      const kept = isMachineEnabled(machine) ? null : keptEntryOf(machine.id);
      return {
        id: machine.id,
        label: machineDisplayLabel(machine),
        hidden: !isMachineEnabled(machine),
        ...(machine.deviceId === undefined ? {} : { deviceId: machine.deviceId }),
        // A kept entry hidden or removed since stands for nothing.
        ...(kept !== null && enabledMachines(saved).some(({ id }) => id === kept) ? { doubleOf: kept } : {}),
      };
    });
  },
  removeDouble,
  offersPush,
  offersRelay,
  offersSessionNames,
  offersAlertChoices,
  offersSounds,
  sounds: pushSounds,
  offersChannels,
  channels: alertChannels,
  offersSeparateNeedsYou,
  sessionNames: () => useSettingsStore.getState().settings.liveActivitySessionNames,
  hideProjectNames: () => useSettingsStore.getState().settings.hideProjectNames,
  quietWhileActive: () => useSettingsStore.getState().settings.quietPhoneWhileActive,
  send: sendPushToken,
  lookUp: (machineId) => {
    const machine = useMachinesStore.getState().machines.find((entry) => entry.id === machineId);
    if (machine !== undefined) void chatMachineLink(machine).route();
  },
  accepted: pushAccepted,
  splitSupported: setPushSplitSupported,
  acceptedBefore: (machineId) => useAttentionFeedStore.getState().pushComputers?.includes(machineId) ?? null,
  log: logAppEvent,
  startTimer,
  inFront: () => AppState.currentState === 'active',
});

handleBackgroundPushes((payload, appState) =>
  handleBackgroundPush(payload, {
    // A launch in the background mounts no screen, so nothing else loads these.
    prepare: async () => {
      // The synced settings too: Broadcast mode lives there, and the Live Activity and widgets mask by it.
      await Promise.all([
        useMachinesStore.getState().hydrate(),
        useSettingsStore.getState().hydrate(),
        ensureSettingsSyncLoaded().catch(() => undefined),
      ]);
    },
    refreshSessions: async () => {
      // A successful read sets `loadedAt`; an unreachable computer keeps it and gets an error.
      const before = useInventoryStore.getState().inventoriesByMachineId;
      await useInventoryStore.getState().refreshAll();
      return Object.entries(useInventoryStore.getState().inventoriesByMachineId).some(
        ([machineId, inventory]) => inventory.loadedAt !== null && inventory.loadedAt !== before[machineId]?.loadedAt,
      );
    },
    updateActivityAndWidgets: async () => {
      await Promise.all([updateLiveActivity(), updateWidgets()]);
    },
    inBackground: () => appState === 'background',
    shownByIos: recordPushShownByIos,
    startTimer,
    log: logAppEvent,
  }),
);

/** Whether removing a computer now asks it to remove this phone's push token (`unregisterBeforeRemoval`). */
export function removalAsksComputer(): boolean {
  return NOTIFICATIONS_SUPPORTED && registration.asksOnRemoval();
}

/**
 * `removalAsksComputer` for a screen: it renders again when the answer changes (the first ask's answer arrives), so
 * an open Remove confirm says what confirming does then.
 */
export function useRemovalAsksComputer(): boolean {
  // `asksOnRemoval` reads the settings store's state, which the store's selector runs against.
  return useSettingsStore(() => removalAsksComputer());
}

/**
 * The person removes computer `machineId`; call it while its saved record and link still exist, before the link is
 * closed. Asks the computer to remove this phone's push token (when `removalAsksComputer`) and resolves with its
 * answer or after the removal's wait at the latest; never throws.
 */
export async function unregisterBeforeRemoval(machineId: string): Promise<void> {
  if (!NOTIFICATIONS_SUPPORTED) return;
  const machine = useMachinesStore.getState().machines.find((entry) => entry.id === machineId);
  if (machine === undefined) return;
  await registration.removing({ id: machine.id, label: machineDisplayLabel(machine) });
}

let installed = false;

/** Install once at app startup, after `initAttentionNotifications`; runs for the app's lifetime. */
export function initPushNotifications(): void {
  if (installed || !NOTIFICATIONS_SUPPORTED) return;
  installed = true;
  const sync = (): void => void registration.sync();
  watchPushToken((deviceToken) => void registration.tokenChanged(deviceToken));
  let switches = useSettingsStore.getState().settings.notifications;
  let sessionNames = useSettingsStore.getState().settings.liveActivitySessionNames;
  let hideProjectNames = useSettingsStore.getState().settings.hideProjectNames;
  let quietPhoneWhileActive = useSettingsStore.getState().settings.quietPhoneWhileActive;
  let sounds = `${useSettingsStore.getState().settings.finishedSound}\t${useSettingsStore.getState().settings.needsYouSound}`;
  useSettingsStore.subscribe((state) => {
    const next = state.settings.notifications;
    const nextNames = state.settings.liveActivitySessionNames;
    const nextHideProjectNames = state.settings.hideProjectNames;
    const nextQuietPhoneWhileActive = state.settings.quietPhoneWhileActive;
    const nextSounds = `${state.settings.finishedSound}\t${state.settings.needsYouSound}`;
    if (
      nextSounds === sounds &&
      nextNames === sessionNames &&
      nextHideProjectNames === hideProjectNames &&
      nextQuietPhoneWhileActive === quietPhoneWhileActive &&
      next.choices === switches.choices &&
      next.workerQuestions === switches.workerQuestions &&
      next.enabled === switches.enabled &&
      next.finished === switches.finished &&
      next.waiting === switches.waiting &&
      next.error === switches.error &&
      next.askedAt === switches.askedAt
    ) {
      return;
    }
    switches = next;
    sessionNames = nextNames;
    hideProjectNames = nextHideProjectNames;
    quietPhoneWhileActive = nextQuietPhoneWhileActive;
    sounds = nextSounds;
    sync();
  });
  // The enabled computers and their pairing device ids: a re-pair sends the new id with a new registration.
  const enabledIds = (): string =>
    enabledMachines(useMachinesStore.getState())
      .map((machine) => `${machine.id}\t${machine.deviceId ?? ''}`)
      .join('\n');
  let computers = enabledIds();
  const pairingChanged = (id: string): void => {
    // What the computer before said about its Ghostex says nothing about this one.
    noteOlderPush(id, false);
    const machine = useMachinesStore.getState().machines.find((entry) => entry.id === id);
    if (machine !== undefined) registration.pairingChanged({ id, label: machineDisplayLabel(machine) });
  };
  onPairingChanged(pairingChanged);
  // The change is announced before the new address is saved. A pass in between still reaches the computer before, so
  // what it learned and the key it made go as well, once the save is done. A pass the new record itself started has
  // asked nobody yet: it waits at least once before it sends, and this runs before that.
  onPairingSaved((id) => {
    pairingChanged(id);
    sync();
  });
  useMachinesStore.subscribe(() => {
    const next = enabledIds();
    if (next === computers) return;
    computers = next;
    sync();
  });
  // Which hidden computers confirmed a registration is known once the stored record is read.
  useAttentionFeedStore.subscribe((state, previous) => {
    if (previous.pushComputers === null && state.pushComputers !== null) sync();
  });
  // Back in front: the permission may have changed, and a computer that could not be reached is asked again.
  AppState.addEventListener('change', (next) => {
    if (next === 'active') sync();
  });
  // A link's handshake settles what its computer offers (also after Ghostex there was updated): a pass registers by
  // it now instead of at the next occasion, so a computer that takes separate choices gets them. It also says whether
  // that Ghostex is too old to push at all.
  onChatLinkHandshake((machine, capabilities) => {
    noteOlderPush(machine.id, !capabilities.includes(PUSH_NOTIFICATIONS_CAPABILITY));
    sync();
  });
  sync();
}
