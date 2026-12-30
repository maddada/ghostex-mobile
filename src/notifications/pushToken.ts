/**
 * The phone's device token from Apple on its computers. With iOS's permission and the master switch on, the app asks
 * iOS for the token and registers it with every enabled computer that sends through Apple (its endpoint lists
 * `pushRelayAlerts`) over the existing authenticated warm link (`registerPushToken`, `{action: 'register', apnsToken,
 * apnsEnvironment, pairingKey?, machineId, kinds, deviceId?}`); `machineId` is the phone's own id for that computer
 * (its `MachineRecord.id`), which the computer keeps with the token and returns as `data.machineId` in every push, so
 * the phone knows which computer a push comes from. `pairingKey` is the key the phone made for that computer: with it
 * the computer encrypts a notification's text, and only this phone reads it. A key the phone cannot save or read now
 * is left out: the computer's notifications then come with fixed words ("Ghostex", "Finished") until a pass at a
 * later occasion registers with the key. Sending nothing instead would lose every notification of a first registration
 * or a new token, and a kind just turned off would go on coming.
 *
 * Android's pushes go through Expo and Firebase instead (`service` `expo`): the registration carries the phone's Expo
 * push token (`token`) in place of Apple's fields, has no key, so the text goes through Expo readable, and names the
 * notification channels for a computer that lists `pushChannels`. Every computer that offers push takes it, so what
 * follows about Apple, keys and registrations from an earlier app version is the iPhone's alone; the rest holds for
 * both.
 *
 * A computer that offers push but not through Apple (an older Ghostex) is registered with the iPhone's Expo push token
 * instead (`obtainExpoToken`), as app versions before Apple's token did, so it goes on notifying a closed app: no key,
 * and names and text go through Expo readable. While Expo gives no token, and while the computer is hidden, it keeps
 * what it holds. Once its Ghostex sends through Apple, the next pass registers it with Apple's token, which replaces
 * the other one.
 *
 * A hidden computer that confirmed a registration and has no key holds the one of an app version from before Apple's
 * token. The registration with Apple replaces it, so nothing is missed; an older Ghostex keeps it. Until the computer
 * confirmed that, the key made for it is deleted again, so the next occasion or launch tries anew; afterwards a hidden
 * computer is not even dialed.
 *
 * An entry paired with another computer, or whose address was edited, may mean another computer (`pairingChanged`):
 * the key shared with the one before is deleted, nothing it confirmed or still answers counts, and the entry is
 * registered anew with a new key, a hidden one once it is shown again. The computer before is no longer reachable
 * through the entry: it keeps its registration, and what it still sends shows fixed words, or, while it still holds an
 * Expo registration, names and text through Expo as before. The app cannot tell the same computer at a new address
 * from another one, so the same holds for its notifications until it took the new registration.
 *
 * `kinds` are the finished, waiting and error switches: the computer pushes no kind that is off.
 * `deviceId` is the pairing device id of a computer paired by QR code (none for one added by SSH), so unpairing the
 * phone on that computer can delete its token; a pairing id the route does not take is left out (logged, without
 * the id), so the computer still takes the token, but unpairing there cannot find it. A computer keeps one token
 * per phone, under that phone's `machineId`, and replaces it at that phone's next registration. With the master
 * switch off the app asks every saved computer to remove it (`{action: 'unregister', machineId}`), so no push
 * leaves the computers; turned on again, it registers again. A hidden computer is asked, too, because it holds the
 * registration it took while it was shown and would go on sending with notifications off; hiding one asks it nothing,
 * so its notifications go on, and it gets no new registration until it is shown again (but see above).
 *
 * Each pass (`sync`) runs at an occasion: the app starts or returns, the master switch, the finished, waiting or
 * error switch or the permission changes, a computer is added, shown again or paired anew (`tokenChanged`: iOS
 * issued a new token), or a computer's warm link finishes a handshake (what it offers may be new). A computer that
 * took exactly what is wanted now (token, key, switches, pairing id) is not asked
 * again; one that did not confirm a request is asked again at the next occasion, never in a loop, for what is wanted
 * then, also when that is what it confirmed before: a request whose answer was lost may have been carried out. So a
 * switch change that does not reach a computer takes effect there at the next registration it takes. A request the
 * computer carries out only after it confirmed a later one stands there; the phone cannot see that. A computer whose Ghostex does
 * not know the route has no push, and one the phone reaches only on the exec route cannot be asked: neither is asked
 * again (also not for a switch change) until the app starts again, the token changes, or its link shows that this is
 * over: the exec route once the link reads an endpoint, the unknown route once that endpoint lists push. Push is
 * offered only by a computer whose `ghostex server endpoint` lists `pushNotifications`: one that does not gets no registration
 * (`noPush`), counts as one whose pushes the app does not count on, and is looked at again at the next occasion, so
 * it is registered once its Ghostex offers push; a removal (master switch off, removing the computer) still goes to
 * it, because an earlier registration may still be there. What the computer's link already knows (`offersPush`) is
 * read before the caches that skip a computer (one without push or on the exec route, one holding what is wanted),
 * so one whose endpoint stops listing the flag during the launch (a reconnect settles a new one) leaves at the next
 * occasion without being asked; a link that knows no endpoint yet says nothing. With the master switch off at launch,
 * each saved computer is asked once to remove the token,
 * because an earlier launch may have registered it. What the person or iOS changed during a pass wins: a token
 * fetched before iOS issued a newer one is never kept
 * or sent, and before each request the pass checks that the master switch and the token still ask for it, once more
 * when the computer's route is known, right before the request is handed to the link (`send`, `superseded`); if
 * not, it stops and the pass that follows sends what is wanted now. A switch change during a pass gets the pass that
 * follows, which sends the switches as they are then to each computer that took others. A request already handed to
 * the link is not called back: what the computer answered is kept, and the following pass corrects it, except for a
 * computer whose removal started (below).
 *
 * Removing a computer (`removing`, while its saved record still exists): once the first ask was answered (before it
 * this phone never registered), the app first asks that computer, hidden or not, to remove the token, whatever the
 * master switch and the phone's token say now, because an earlier registration may still be there. The removal
 * names this phone's `machineId`, so it removes this phone's token only. The removal waits for the answer at most
 * `REMOVAL_WAIT_MS`; then the computer is removed anyway: one that did not take the removal keeps the token, and
 * nothing asks it again on its own (a second Remove the person confirms during the wait asks again, and the screen
 * removes it again). Then the key the phone shared with it is deleted, so what a computer that kept the token still
 * sends shows fixed words only, or, while it still holds an Expo registration, names and text through Expo as before.
 * From the start of its removal, for the rest of the launch, no pass sends that computer anything. A registration a
 * pass handed to the link before can still reach it after the removal: once it is
 * answered, the removal goes out again, within the same wait; a computer that answers later than that keeps the
 * token. When removing it on the phone fails after the removal went out, it stays saved but gets no registration
 * until the app starts again.
 *
 * The app learns what each computer confirmed (`accepted`): it took the token (true), or it holds none (false: it
 * removed the token, or its Ghostex has no push route); a computer that does not offer push is counted as false as
 * well, since the app counts on the pushes of a computer that offers push only. Anything else confirms nothing,
 * because a computer keeps the token it holds until it takes a new registration or a removal: a refused request,
 * an answer the phone cannot read,
 * a computer out of reach or on the exec route. What it took before then stays as the app knew it here (a pass asks
 * it again all the same); the app keeps that across launches (`setPushAccepted` in `eventIdentity.ts`), ids only. A computer the app never heard confirm
 * is not counted as holding the token, also when a request went out and its answer was lost.
 *
 * The token is a send credential: it is kept in memory only, goes nowhere but the computers' warm link, and no
 * log line carries it; the same holds for the keys, which are kept in iOS's keychain. Kept free of React Native so it
 * is testable under `bun test`.
 */

import type { DeviceToken } from '../../modules/ghostex-push/src/pushAdapter';
import type { PermissionState } from './firstAsk';
import { legacyNeedsYouChoice, type AlertChoice, type NotificationSettings } from './settings';

/** Who carries a phone's pushes: Apple for the iPhone, Expo (and Firebase) for Android. */
export type PushService = 'apple' | 'expo';

/** Where a computer sends this phone's pushes: Apple's device token and its service, or (null) an Expo push token. */
export type PushAddress = { token: string; environment: DeviceToken['environment'] | null };

/** The finished, waiting and error switches as a registration carries them: the computer pushes no kind that is off. */
export type PushKinds = { finished: boolean; waiting: boolean; error: boolean };

/** The notification sound a push of each kind plays: a bundled `gxsound_*.caf` file name, or `default`. */
export type PushSounds = { finished: string; needsYou: string };

/** An Android phone's notification channels, by id: one for each sound, and one without a sound. */
export type PushChannels = { finished: string; needsYou: string; silent: string };

/** Bundled `alerts` payload for computers that advertise `pushAlertChoices` without `pushSeparateNeedsYou`. */
export type LegacyPushAlertChoices = {
  needsYou: AlertChoice;
  finished: AlertChoice;
  errors: AlertChoice;
  threadReports: AlertChoice;
};

/** Separate-kinds `alerts` payload for computers that advertise `pushSeparateNeedsYou`. */
export type SplitPushAlertChoices = LegacyPushAlertChoices & {
  approvals: AlertChoice;
  questions: AlertChoice;
  waiting: AlertChoice;
  workerQuestions: boolean;
};

export type PushAlertChoices = LegacyPushAlertChoices | SplitPushAlertChoices;

export function isSplitPushAlertChoices(alerts: PushAlertChoices): alerts is SplitPushAlertChoices {
  return 'approvals' in alerts;
}

/** A registration's part that depends on the service: Apple's fields, or the Expo push token. */
type PushAddressParams =
  | {
      apnsToken: string;
      apnsEnvironment: DeviceToken['environment'];
      /** The key the computer encrypts this phone's notifications with (standard base64). */
      pairingKey?: string;
      token?: undefined;
    }
  | { token: string; apnsToken?: undefined; apnsEnvironment?: undefined; pairingKey?: undefined };

/** One request of the `registerPushToken` route; each names the computer by the phone's own id for it. */
export type PushTokenParams =
  | (PushAddressParams & {
      action: 'register';
      machineId: string;
      kinds: PushKinds;
      deviceId?: string;
      /** The "Show session names" switch, sent only to a computer that lists `pushSessionNames`. */
      sessionNames?: boolean;
      /** The "Hide project names in notifications" switch: on, folder/project names are omitted from pushes. */
      hideProjectNames?: boolean;
      /** The "Quiet the phone while I'm at a computer" switch: on by default, pauses pushes while active at a computer. */
      quietWhileActive?: boolean;
      /**
       * Sound, Silent or Off for each kind, sent only to a computer that lists `pushAlertChoices`: the separate
       * Approvals, Questions and Waiting choices too when it lists `pushSeparateNeedsYou`.
       */
      alerts?: PushAlertChoices;
      /** The sound file each push plays, sent only to a computer that lists `pushSounds`. */
      sounds?: PushSounds;
      /** The Android channel each push goes to, sent only by an Android phone to a computer that lists `pushChannels`. */
      channels?: PushChannels;
    })
  | { action: 'unregister'; machineId: string };

/**
 * How a computer answered: it took the request; its Ghostex does not know the route (`unsupported`); the phone
 * reaches it only on the exec route, without its gxserver's API (`legacy`); it could not be reached; it did not
 * take the request (`refused`: it refused it, or its answer could not be read; `tokenHeld`: it holds this very
 * token under another of the phone's ids); or the request was not sent,
 * because the master switch or the token changed while it was prepared or it was prepared before the link knew
 * what the computer offers (`superseded`), or because it is a registration and the computer's
 * `ghostex server endpoint` does not list `pushNotifications` (`noPush`).
 */
export type PushTokenSendOutcome =
  'done' | 'unsupported' | 'legacy' | 'unreachable' | 'refused' | 'tokenHeld' | 'superseded' | 'noPush';

export type PushTokenDeps = {
  /** Who carries this phone's pushes. */
  service: PushService;
  /** The system's notification permission now. */
  permission(): Promise<PermissionState>;
  settings(): NotificationSettings;
  /** Asks for the phone's push token; null when this build has no push project (Expo), rejects when there is none. */
  obtainToken(): Promise<PushAddress | null>;
  /**
   * The Expo push token that delivers to Apple's device token, for a computer that cannot send through Apple yet;
   * rejects when there is none. Asked only for an iPhone (`service` `apple`).
   */
  obtainExpoToken?(apple: PushAddress): Promise<PushAddress>;
  /** The key the phone shares with a computer, made when there is none; null when it cannot be saved or read now. */
  pairingKey(machineId: string): Promise<string | null>;
  /** Whether there is a key shared with a computer, also one that cannot be read now; makes none. */
  hasPairingKey(machineId: string): Promise<boolean>;
  /** Deletes the key shared with a computer. */
  forgetPairingKey(machineId: string): Promise<void>;
  /**
   * The saved computers, by the phone's own id for each (`MachineRecord.id`), with the pairing device id of one
   * paired by QR code; the hidden ones last, so dialing one that is out of reach holds up no shown one.
   * `doubleOf`: the entry kept in place of this hidden one, when both are the same computer (machines/sameServer.ts).
   */
  machines(): readonly { id: string; label: string; hidden: boolean; deviceId?: string; doubleOf?: string }[];
  /** Asks the computer to remove what it holds for `doubleId`, the hidden double of `keptId`; true once it did. */
  removeDouble(keptId: string, doubleId: string, current: () => boolean): Promise<boolean>;
  /**
   * What the computer's warm link knows about push without a request: true when its endpoint lists
   * `pushNotifications`, false when it does not, null when the link has settled no endpoint (no absence).
   */
  offersPush(machineId: string): boolean | null;
  /** Whether the computer's endpoint lists `pushRelayAlerts` (it sends through Apple); null like `offersPush`. */
  offersRelay(machineId: string): boolean | null;
  /** Whether the computer's endpoint lists `pushSessionNames` (it takes `sessionNames`); false while unknown. */
  offersSessionNames(machineId: string): boolean;
  /** The "Show session names" switch: on, the computer's pushes lead with the session's title. */
  sessionNames(): boolean;
  /** The "Hide project names in notifications" switch: on, folder/project names are omitted from pushes. */
  hideProjectNames?(): boolean;
  /** The "Quiet the phone while I'm at a computer" switch: on by default, pauses pushes while active at a computer. */
  quietWhileActive?(): boolean;
  /** Whether the computer's endpoint lists `pushAlertChoices` (it takes `alerts`); false while unknown. */
  offersAlertChoices(machineId: string): boolean;
  /** Whether the computer's endpoint lists `pushSeparateNeedsYou` (it takes separate choices); false while unknown. */
  offersSeparateNeedsYou(machineId: string): boolean;
  /** Whether the computer's endpoint lists `pushSounds` (it takes `sounds`); false while unknown. */
  offersSounds?(machineId: string): boolean;
  /** The sound files the Agent finished and Agent needs you sounds chose (`default` for Standard). */
  sounds?(): PushSounds;
  /** Whether the computer's endpoint lists `pushChannels` (it takes `channels`); false while unknown. */
  offersChannels?(machineId: string): boolean;
  /** This phone's notification channels; undefined on the iPhone. */
  channels?(): PushChannels | undefined;
  /**
   * One request to a computer's gxserver over the warm link; `current` tells whether the pass still wants it sent,
   * checked right before it is handed to the link.
   */
  send(machineId: string, params: PushTokenParams, current: () => boolean): Promise<PushTokenSendOutcome>;
  /** Has the computer's link read its endpoint. Nobody waits for it: what it finds comes with its handshake. */
  lookUp(machineId: string): void;
  /** A computer confirmed that it holds this phone's token (true) or that it holds none (false). */
  accepted(machineId: string, holds: boolean): void;
  /**
   * Whether a computer that took this phone's request pushes Approvals, Questions and Waiting by one bundled choice
   * (false: it took a single Needs you choice) or not (true: it takes separate choices, only the finished, waiting
   * and error switches, or holds no registration of this phone).
   */
  splitSupported(machineId: string, supported: boolean): void;
  /** What `accepted` last heard of a computer, across launches and app versions; null while that is not read yet. */
  acceptedBefore(machineId: string): boolean | null;
  log(message: string): void;
  /** A timer of `ms`: `expired` resolves when it ran out; `cancel` stops it. */
  startTimer(ms: number): { expired: Promise<void>; cancel(): void };
  /** Whether the app is in front (a retry after a failed registration runs only then). */
  inFront(): boolean;
};

/**
 * How long after a registration a computer did not take the next tries wait, while the app stays in front: three
 * spaced tries, then the usual occasions (the app comes back to the front, a switch or the computers change).
 */
export const REGISTRATION_RETRY_DELAYS_MS: readonly number[] = [5_000, 15_000, 45_000];

/** How long removing a computer waits for its answer to the removal of the token. */
export const REMOVAL_WAIT_MS = 2_000;

/** A device token as the computer accepts it (the registration's schema): 32 to 256 bytes in lowercase hex. */
const APNS_TOKEN = /^(?:[0-9a-f]{2}){32,256}$/u;

/** An Expo push token as the computer accepts it (the registration's schema). */
const EXPO_PUSH_TOKEN = /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{8,64}\]$/u;

/** Whether two registrations carry the same choices (both none, or the same choice for every field). */
function sameChoices(a: PushAlertChoices | undefined, b: PushAlertChoices | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  if (
    a.needsYou !== b.needsYou ||
    a.finished !== b.finished ||
    a.errors !== b.errors ||
    a.threadReports !== b.threadReports
  ) {
    return false;
  }
  const aSplit = isSplitPushAlertChoices(a);
  const bSplit = isSplitPushAlertChoices(b);
  if (aSplit !== bSplit) return false;
  if (!aSplit || !bSplit) return true;
  return (
    a.approvals === b.approvals &&
    a.questions === b.questions &&
    a.waiting === b.waiting &&
    a.workerQuestions === b.workerQuestions
  );
}

/** A pairing device id as the computer accepts it (the registration's schema): 1 to 128 visible ASCII characters. */
const DEVICE_ID = /^[\x21-\x7e]{1,128}$/u;

/** Whether two registrations name the same sound files. */
function sameSounds(a: PushSounds | undefined, b: PushSounds | undefined): boolean {
  return a?.finished === b?.finished && a?.needsYou === b?.needsYou;
}

/** Whether two registrations name the same Android channels. */
function sameChannels(a: PushChannels | undefined, b: PushChannels | undefined): boolean {
  return a?.finished === b?.finished && a?.needsYou === b?.needsYou && a?.silent === b?.silent;
}

/**
 * Whether a computer that took `taken` holds what `wanted` asks for: the same token, key, switches, sounds, channels
 * and pairing id.
 */
function holdsAlready(taken: PushTokenParams, wanted: PushTokenParams): boolean {
  if (taken.action === 'unregister' || wanted.action === 'unregister') return taken.action === wanted.action;
  return (
    taken.apnsToken === wanted.apnsToken &&
    taken.token === wanted.token &&
    taken.pairingKey === wanted.pairingKey &&
    taken.deviceId === wanted.deviceId &&
    taken.sessionNames === wanted.sessionNames &&
    taken.hideProjectNames === wanted.hideProjectNames &&
    taken.quietWhileActive === wanted.quietWhileActive &&
    sameChoices(taken.alerts, wanted.alerts) &&
    sameSounds(taken.sounds, wanted.sounds) &&
    sameChannels(taken.channels, wanted.channels) &&
    taken.kinds.finished === wanted.kinds.finished &&
    taken.kinds.waiting === wanted.kinds.waiting &&
    taken.kinds.error === wanted.kinds.error
  );
}

export class PushTokenRegistration {
  private token: PushAddress | null = null;
  /** The Expo push token for computers that cannot send through Apple yet, with the Apple token it delivers to. */
  private expo: { delivers: PushAddress; address: PushAddress } | null = null;
  /** Whether the log said that this build has no push project (it cannot change while the app runs). */
  private toldNoProject = false;
  /** How often iOS issued a new token: a fetch that began before the latest issue is stale. */
  private tokenIssues = 0;
  /** iOS's device token from its last announcement (`tokenChanged`); it stays here, never in the log. */
  private deviceToken: string | null = null;
  /** Whether a token fetch is in flight: the announcement it causes is not a new issue. */
  private fetching = false;
  /** Per computer, the request it took last in this launch: a registration, or the removal. */
  private readonly taken = new Map<string, PushTokenParams>();
  /**
   * Computers that have no push (`unsupported`) or cannot be asked (`legacy`), until the app starts again, the token
   * changes or their link shows that it is over (`stillBlocked`).
   */
  private readonly blocked = new Map<string, 'unsupported' | 'legacy'>();
  /** Computers the person removes in this launch, from the start of their removal: no pass sends them anything. */
  private readonly removed = new Set<string>();
  /** Per computer, how often its entry came to mean another one: a request begun before the last time is not its own. */
  private readonly pairings = new Map<string, number>();
  /** Computers whose key in the keychain is the one of the computer their entry meant before: it goes to nobody. */
  private readonly foreignKeys = new Set<string>();
  /** Computers that took a registration with Apple in this launch: none from an earlier app version is left there. */
  private readonly registeredWithApple = new Set<string>();
  /** Hidden doubles whose registration their computer removed in this launch. */
  private readonly doublesRemoved = new Set<string>();
  /** Entries that hold nothing because another entry of their computer is registered with Apple. */
  private readonly standsAside = new Set<string>();
  /** The registration a pass handed to a computer's link and that is not answered yet; it settles with the answer. */
  private registering: { id: string; answered: Promise<unknown> } | null = null;
  private running: Promise<void> | null = null;
  private again: Promise<void> | null = null;
  /** The retry waiting after a registration a computer did not take, and how many tries this run of them made. */
  private retry: { cancel(): void } | null = null;
  private retries = 0;
  private retrying = false;

  constructor(private readonly deps: PushTokenDeps) {}

  /** One pass now; an occasion during a pass gets one more pass after it, shared by every such occasion. */
  sync(): Promise<void> {
    // An occasion starts a fresh run of retries; a retry's own pass keeps counting.
    if (!this.retrying) this.retries = 0;
    this.retrying = false;
    if (this.running === null) {
      this.running = this.pass().finally(() => {
        this.running = null;
      });
      return this.running;
    }
    this.again ??= this.running.then(() => {
      this.again = null;
      return this.sync();
    });
    return this.again;
  }

  /**
   * iOS issued a new token: it is fetched anew and goes to every computer, those without push included.
   * `deviceToken` is iOS's own token from the event; one the phone already saw is no new token.
   */
  tokenChanged(deviceToken?: string): Promise<void> {
    /*
    CDXC:Notifications 2026-11-10 WHY:
    iOS announces the device token after every registration, also the one each token fetch makes itself, so every
    fetch counted as a new issue: the token it got was dropped as stale and the next pass fetched again, a loop of
    fetches and permission reads (about every 280 ms, also in the background) that never registered a token with any
    computer (11.3.0, no push at all). Only a device token that differs from the last one seen is a new issue; the
    first one seen during a fetch is the one that fetch gets.
    */
    if (deviceToken !== undefined) {
      const previous = this.deviceToken;
      this.deviceToken = deviceToken;
      if (deviceToken === previous || (previous === null && this.fetching)) return Promise.resolve();
    }
    this.token = null;
    this.tokenIssues += 1;
    this.blocked.clear();
    return this.sync();
  }

  /** Whether removing a computer asks it to remove the token: once the first ask was answered, as `removing` does. */
  asksOnRemoval(): boolean {
    // Before the first ask was answered this phone never registered.
    return this.deps.settings().askedAt !== undefined;
  }

  /**
   * The person removes `machine` (hidden or not) and its saved record still exists: when `asksOnRemoval`, the
   * computer is asked to remove the token, once more when a registration was still on its way to it, and the key
   * shared with it is deleted. Resolves with its answer, or when `REMOVAL_WAIT_MS` ran out; never throws. Nothing
   * asks it again unless the person removes it again, and no pass sends it anything for the rest of the launch.
   */
  async removing(machine: { id: string; label: string }): Promise<void> {
    this.removed.add(machine.id);
    if (!this.asksOnRemoval()) return;
    const timer = this.deps.startTimer(REMOVAL_WAIT_MS);
    let waiting = true;
    const ask = (): Promise<PushTokenSendOutcome> =>
      this.deps
        .send(machine.id, { action: 'unregister', machineId: machine.id }, () => waiting)
        .catch((): PushTokenSendOutcome => 'unreachable');
    const onItsWay = this.registering?.id === machine.id ? this.registering.answered : null;
    const first = ask();
    // A registration handed to the link before the removal can reach the computer after it, and the computer would go
    // on sending to a phone that removed it. Asked again once that registration is answered, it holds nothing; the
    // first request does not wait for it, so a computer that is slow to answer it is asked all the same.
    const answer = onItsWay === null ? first : Promise.all([first, onItsWay]).then(ask);
    const outcome = await Promise.race([answer, timer.expired.then(() => null)]);
    // A request not yet handed to the link is not sent once the removal stopped waiting; a later answer is moot.
    waiting = false;
    timer.cancel();
    // A key iOS did not delete opens nothing but this computer's own notifications, so the removal goes on.
    await this.forgetKey(machine);
    if (outcome === null) {
      const seconds = REMOVAL_WAIT_MS / 1000;
      this.deps.log(
        `${machine.label}: no answer to the push token removal within ${seconds} s; the computer may keep it`,
      );
    } else if (outcome === 'done' || outcome === 'unsupported') {
      this.deps.accepted(machine.id, false);
      this.deps.log(`${machine.label}: push token ${outcome === 'done' ? 'removed' : 'removal not needed (no push)'}`);
    } else {
      this.deps.log(`${machine.label}: push token removal not taken (${outcome}); the computer may keep it`);
    }
  }

  /**
   * The entry of `machine` may mean another computer now (paired with another one, or its address edited): what the
   * computer before confirmed and an answer it still gives count no more, and the key shared with it is deleted, so
   * the next registration makes a new one. Asks nothing by itself.
   */
  pairingChanged(machine: { id: string; label: string }): void {
    // Removing the computer deletes its key itself.
    if (this.removed.has(machine.id)) return;
    this.pairings.set(machine.id, (this.pairings.get(machine.id) ?? 0) + 1);
    this.taken.delete(machine.id);
    this.blocked.delete(machine.id);
    this.standsAside.delete(machine.id);
    this.deps.accepted(machine.id, false);
    void this.forgetKey(machine);
  }

  /** Deletes the key shared with `machine`; until iOS did, `request` sends none. */
  private async forgetKey(machine: { id: string; label: string }): Promise<void> {
    this.foreignKeys.add(machine.id);
    try {
      await this.deps.forgetPairingKey(machine.id);
      this.foreignKeys.delete(machine.id);
    } catch {
      this.foreignKeys.add(machine.id);
      // iOS's own error text stays out of the app log.
      this.deps.log(`${machine.label}: its notification key was not deleted from this phone`);
    }
  }

  private async pass(): Promise<void> {
    // Before the first ask was answered this phone never registered.
    if (!this.asksOnRemoval()) return;
    const machines = this.deps.machines();
    const pairings = new Map(this.pairings);
    // A hidden or removed computer gets the token again when it is shown again; a hidden one that took a removal is
    // not asked for it again.
    for (const [id, taken] of [...this.taken]) {
      const machine = machines.find((entry) => entry.id === id);
      if (machine === undefined || (machine.hidden && taken.action === 'register')) this.taken.delete(id);
    }
    const wanted = await this.wantedToken();
    let notTaken: string | null = null;
    for (const machine of machines) {
      if (this.removed.has(machine.id)) continue;
      // Its computer is registered through the entry kept; only a removal still goes to it.
      if (wanted !== null && machine.doubleOf !== undefined) continue;
      const samePairing = (): boolean => this.pairings.get(machine.id) === pairings.get(machine.id);
      // An older Ghostex gets the Expo push token. A hidden computer that holds a registration from an earlier app
      // version is treated like a shown one, unless its Ghostex is older: then it keeps that one.
      const older = wanted !== null && this.sendsThroughOtherService(machine.id);
      const earlier = wanted !== null && (await this.holdsEarlierRegistration(machine));
      if (machine.hidden && earlier && this.deps.offersPush(machine.id) === null) {
        // Its handshake is the occasion to ask it; one out of reach holds up nobody.
        this.deps.lookUp(machine.id);
        continue;
      }
      if (wanted !== null && (wanted === undefined || (machine.hidden && (older || !earlier)))) continue;
      // Before the caches below: they would keep a computer that took the token before its endpoint stopped listing
      // the flag. Read locally, so a computer on the exec route is not asked again.
      if (wanted !== null && this.deps.offersPush(machine.id) === false) {
        this.offersNoPush(machine);
        continue;
      }
      if (this.stillBlocked(machine.id)) continue;
      const knowsOffer = (): boolean => this.deps.offersPush(machine.id) !== null;
      const knewOffer = knowsOffer();
      const address = older && wanted !== null ? await this.expoAddress(wanted) : wanted;
      if (older && address === null) {
        // Asking it to drop what it holds would silence it: it keeps that until Expo names a token.
        notTaken ??= machine.label;
        continue;
      }
      const params: PushTokenParams =
        address === null ? { action: 'unregister', machineId: machine.id } : await this.request(machine, address);
      // Built without knowing what the computer offers, a registration lacks the person's choices, on both phones, also
      // when the link learns or loses it meanwhile. It only makes the link look; the next pass builds the whole one.
      const incomplete = params.action === 'register' && !(knewOffer && knowsOffer());
      const taken = this.taken.get(machine.id);
      if (taken !== undefined && holdsAlready(taken, params)) continue;
      const now = this.deps.machines().find((entry) => entry.id === machine.id);
      if (now === undefined || (now.hidden && params.action === 'register' && !earlier)) continue;
      const current = (): boolean =>
        !this.removed.has(machine.id) &&
        samePairing() &&
        !(incomplete && knowsOffer()) &&
        this.stillWanted(wanted) &&
        (wanted === null || this.sendsThroughOtherService(machine.id) === older);
      const answer: Promise<PushTokenSendOutcome> = current()
        ? this.sendOverHidden(machine, params, current).catch((): PushTokenSendOutcome => 'unreachable')
        : Promise.resolve('superseded');
      if (params.action === 'register') this.registering = { id: machine.id, answered: answer };
      const outcome = await answer;
      this.registering = null;
      // The registration from before this app used Apple may still be there, and only a missing key tells so later,
      // also after a restart: the key just made for its successor goes until one is confirmed.
      const madeKey = earlier && params.action === 'register' && params.pairingKey !== undefined;
      if (madeKey && outcome !== 'done' && samePairing() && !this.removed.has(machine.id)) {
        await this.forgetKey(machine);
      }
      if (outcome === 'superseded') {
        // The master switch, the token or the computer changed meanwhile: the pass that follows sends what is wanted
        // now.
        void this.sync();
        return;
      }
      // Its removal started meanwhile: what it answered to this request goes with it.
      if (this.removed.has(machine.id)) continue;
      // The entry means another computer now: this answer says nothing about it.
      if (!samePairing()) continue;
      // Only `done` confirms. A request that got no answer, or one that says no, may have changed what the computer
      // holds, so nothing it confirmed before keeps the next occasion from asking.
      if (outcome !== 'done') this.taken.delete(machine.id);
      if (outcome === 'noPush') {
        this.offersNoPush(machine);
        continue;
      }
      if (outcome === 'tokenHeld' && (await this.leavesItToTheOther(machine, params, current))) continue;
      if (params.action === 'register' && params.deviceId === undefined && (machine.deviceId ?? '').length > 0) {
        // The id itself stays out of the log: it is pairing metadata, not something the log needs.
        this.deps.log(
          `${machine.label}: pairing id left out of the push token registration (not one the computer takes)`,
        );
      }
      const what = params.action === 'unregister' ? 'removal' : 'registration';
      if (outcome === 'done') {
        this.taken.set(machine.id, params);
        this.standsAside.delete(machine.id);
        if (params.action === 'register' && params.apnsToken !== undefined) this.registeredWithApple.add(machine.id);
        this.deps.accepted(machine.id, params.action === 'register');
        // Only a registration that sent one Needs you choice for the three bundles them. A computer that takes only
        // the switches (`kinds`) gets them as before and has no choices to bundle.
        this.deps.splitSupported(
          machine.id,
          params.action === 'unregister' || params.alerts === undefined || isSplitPushAlertChoices(params.alerts),
        );
        this.deps.log(
          params.action === 'unregister'
            ? `${machine.label}: push token removed`
            : `Push: ${machine.label} registered this phone's push token; its notifications reach the phone`,
        );
        if (params.action === 'register' && params.apnsToken !== undefined && params.pairingKey === undefined) {
          this.deps.log(
            `${machine.label}: registered without a notification key (not saved or not readable on this phone); its notifications come with fixed words`,
          );
        }
      } else if (outcome === 'unsupported' || outcome === 'legacy') {
        this.blocked.set(machine.id, outcome);
        // Only a Ghostex that answered it knows no push route surely holds no token.
        if (outcome === 'unsupported') {
          this.deps.accepted(machine.id, false);
          this.deps.splitSupported(machine.id, true);
        }
        this.deps.log(`${machine.label}: this computer has no push yet; not asked again until the app starts again`);
      } else {
        if (params.action === 'register') notTaken ??= machine.label;
        const next = params.action === 'register' ? this.nextRetryMs() : null;
        this.deps.log(
          next === null
            ? `${machine.label}: push token ${what} not taken (${outcome}); asked again at the next occasion`
            : `${machine.label}: push token ${what} not taken (${outcome}); trying again in ${next / 1000} s`,
        );
      }
    }
    if (notTaken !== null) this.scheduleRetry();
    if (wanted !== null) await this.removeDoubles(wanted);
  }

  /**
   * CDXC:Notifications 2026-12-30 WHY: a computer refuses a second registration only for the same token or pairing. The
   * entry kept sends Apple's token while its hidden double can still be there with the Expo one of an earlier app
   * version, so both stood and every notification came twice. Once the kept entry is registered, the double's goes.
   * After the pass, so a double out of reach holds up no other computer; one not removed is tried at the next occasion.
   */
  private async removeDoubles(wanted: PushAddress | undefined): Promise<void> {
    for (const machine of this.deps.machines()) {
      const { id, doubleOf } = machine;
      if (doubleOf === undefined) {
        this.doublesRemoved.delete(id);
        continue;
      }
      const current = (): boolean =>
        !this.removed.has(id) &&
        this.taken.get(doubleOf)?.action === 'register' &&
        this.stillWanted(wanted) &&
        this.deps.machines().some((entry) => entry.id === id && entry.doubleOf === doubleOf);
      if (this.doublesRemoved.has(id) || !current()) continue;
      const removed = await this.deps.removeDouble(doubleOf, id, current).catch(() => false);
      if (!removed) {
        this.deps.log(`${machine.label}: this hidden double may still be registered; asked again at the next occasion`);
        continue;
      }
      this.doublesRemoved.add(id);
      this.deps.accepted(id, false);
    }
  }

  /**
   * `machine`'s computer refused it: it sends to this very token under another entry, so both are one computer, whether
   * shown, shown again or hidden by the person. Its own registration of an earlier app version (Expo) would send every
   * notification a second time: it is removed. True once `machine` holds nothing; it is no failed registration then.
   * A shown entry does not give way to a hidden one (`sendOverHidden`).
   */
  private async leavesItToTheOther(
    machine: { id: string; label: string; hidden: boolean },
    params: PushTokenParams,
    current: () => boolean,
  ): Promise<boolean> {
    if (params.action !== 'register' || params.apnsToken === undefined) return false;
    if ((await this.othersWithApple(machine.id)).length === 0) return false;
    if (this.standsAside.has(machine.id)) return true;
    const removal = { action: 'unregister', machineId: machine.id } as const;
    const outcome = current() ? await this.deps.send(machine.id, removal, current).catch(() => 'unreachable') : null;
    if (outcome !== 'done') return false;
    this.standsAside.add(machine.id);
    this.deps.accepted(machine.id, false);
    this.deps.log(`${machine.label}: saved twice; its notifications come through the other entry`);
    return true;
  }

  /**
   * Sends `params`. When the computer holds the token under another entry, a shown `machine` first has it remove what
   * it holds for each hidden one, then asks once more. Every computer takes the same token, so the phone cannot tell
   * which hidden entry is this computer's; one that is another computer's is unknown here, and its removal does nothing.
   */
  private async sendOverHidden(
    machine: { id: string; hidden: boolean },
    params: PushTokenParams,
    current: () => boolean,
  ): Promise<PushTokenSendOutcome> {
    const outcome = await this.deps.send(machine.id, params, current);
    if (outcome !== 'tokenHeld' || machine.hidden) return outcome;
    const hidden = (await this.othersWithApple(machine.id)).filter((entry) => entry.hidden);
    if (hidden.length === 0) return outcome;
    for (const { id } of hidden) await this.deps.removeDouble(machine.id, id, current).catch(() => false);
    return current() ? this.deps.send(machine.id, params, current) : 'superseded';
  }

  /** The other saved entries registered with Apple, of this computer or any other. */
  private async othersWithApple(id: string): Promise<{ id: string; hidden: boolean }[]> {
    const others: { id: string; hidden: boolean }[] = [];
    for (const entry of this.deps.machines()) {
      if (entry.id === id || this.removed.has(entry.id)) continue;
      if (await this.registeredWithAppleAs(entry.id)) others.push(entry);
    }
    return others;
  }

  /** Whether entry `id` holds Apple's token, as far as the phone knows: taken in this launch, or confirmed before. */
  private async registeredWithAppleAs(id: string): Promise<boolean> {
    const taken = this.taken.get(id);
    if (taken !== undefined) return taken.action === 'register' && taken.apnsToken !== undefined;
    return this.deps.acceptedBefore(id) === true && (await this.deps.hasPairingKey(id));
  }

  /** The wait before the next retry, or null when this run of retries is spent. */
  private nextRetryMs(): number | null {
    return REGISTRATION_RETRY_DELAYS_MS[this.retries] ?? null;
  }

  /**
   * CDXC:Notifications 2026-11-11 WHY: a computer that did not take the registration (its link not ready yet right
   * after pairing, or its answer lost) was asked again only at the next occasion, so a phone that paired and stayed
   * open got no push until it left the front and came back. A few spaced tries follow while the app stays in front;
   * each is a whole pass, so it also reaches any other computer that did not take it.
   */
  private scheduleRetry(): void {
    const delay = this.nextRetryMs();
    if (delay === null || this.retry !== null) return;
    this.retries += 1;
    const timer = this.deps.startTimer(delay);
    this.retry = timer;
    void timer.expired.then(() => {
      if (this.retry !== timer) return;
      this.retry = null;
      // Out of the front, coming back is the next occasion.
      if (!this.deps.inFront()) return;
      this.retrying = true;
      void this.sync();
    });
  }

  /**
   * `machine` does not offer push: no registration, and it counts as holding none. Not kept as without push: a removal
   * still goes to it, the next occasion looks again, and what it took before is sent anew once it offers push.
   */
  private offersNoPush(machine: { id: string; label: string }): void {
    this.taken.delete(machine.id);
    this.deps.accepted(machine.id, false);
    this.deps.splitSupported(machine.id, true);
    this.deps.log(`${machine.label}: this computer does not offer push; no push token registered`);
  }

  /**
   * Whether `machineId` still has no push or cannot be asked. Its link says when that is over, from what it knows
   * without a request: an endpoint it read ends the exec route; one that lists push ends the unknown route.
   */
  private stillBlocked(machineId: string): boolean {
    const reason = this.blocked.get(machineId);
    if (reason === undefined) return false;
    const offers = this.deps.offersPush(machineId);
    if (offers === true || (offers === false && reason === 'legacy')) {
      this.blocked.delete(machineId);
      return false;
    }
    return true;
  }

  /**
   * Whether the computer's Ghostex sends pushes, but not through Apple: what it holds for an iPhone goes through
   * another service. Never for Android, whose pushes every such Ghostex sends through Expo.
   */
  private sendsThroughOtherService(machineId: string): boolean {
    return (
      this.deps.service === 'apple' &&
      this.deps.offersPush(machineId) === true &&
      this.deps.offersRelay(machineId) === false
    );
  }

  /**
   * Whether `machine` holds, as far as the phone knows, the registration of an app version that did not use Apple
   * yet: it confirmed one, and the phone has no key for it, which every registration with Apple makes. A shown one is
   * registered in any case, so for it "not known yet" counts, too. Never for Android, which did not change its service.
   */
  private async holdsEarlierRegistration(machine: { id: string; hidden: boolean }): Promise<boolean> {
    if (this.deps.service !== 'apple' || this.registeredWithApple.has(machine.id)) return false;
    const accepted = this.deps.acceptedBefore(machine.id);
    if (accepted === false || (accepted === null && machine.hidden)) return false;
    return !(await this.deps.hasPairingKey(machine.id));
  }

  /**
   * The registration of `wanted` with `machine`: its key, the switches as they are now and its pairing device id when
   * the route takes it (an empty one is none; one it does not take is left out).
   */
  private async request(
    machine: { id: string; label: string; deviceId?: string },
    wanted: PushAddress,
  ): Promise<PushTokenParams> {
    const address = await this.addressParams(machine, wanted);
    const { finished, waiting, error, choices, workerQuestions } = this.deps.settings();
    const deviceId = machine.deviceId ?? '';
    const wantsSplit = this.deps.offersSeparateNeedsYou(machine.id);
    // Android only (server/src/push/channels.rs); an older computer refuses the field.
    const channels = this.deps.offersChannels?.(machine.id) === true ? this.deps.channels?.() : undefined;
    const bundledNeedsYou = legacyNeedsYouChoice(choices);
    const alerts: PushAlertChoices | undefined = wantsSplit
      ? {
          needsYou: bundledNeedsYou,
          approvals: choices.approvals,
          questions: choices.questions,
          waiting: choices.waiting,
          workerQuestions,
          finished: choices.finished,
          errors: choices.errors,
          threadReports: choices.threadReports,
        }
      : this.deps.offersAlertChoices(machine.id)
        ? {
            needsYou: bundledNeedsYou,
            finished: choices.finished,
            errors: choices.errors,
            threadReports: choices.threadReports,
          }
        : undefined;
    return {
      action: 'register',
      ...address,
      machineId: machine.id,
      kinds: { finished, waiting, error },
      ...(DEVICE_ID.test(deviceId) ? { deviceId } : {}),
      /*
      CDXC:Notifications 2026-11-11 DECISION: the computer builds the push, so it learns the "Show session names"
      switch with the registration: off (the default), its pushes lead with the agent's name; on, with the session's
      title, like the Live Activity and the widgets. A computer whose endpoint does not list `pushSessionNames` refuses
      the field and never puts a session title in a push, so it is not sent there.
      */
      ...(this.deps.offersSessionNames(machine.id) ? { sessionNames: this.deps.sessionNames() } : {}),
      hideProjectNames: this.deps.hideProjectNames?.() ?? false,
      quietWhileActive: this.deps.quietWhileActive?.() ?? true,
      /*
      CDXC:Notifications 2026-11-11 DECISION: the computer learns the Sound, Silent or Off choice of each kind with
      the registration, so it sends nothing the phone would drop and a Silent kind without its sound; a thread's
      turn under a coordinator reaches the phone only where its choice is not Off. A computer whose endpoint does not
      list `pushAlertChoices` refuses the field and keeps the finished, waiting and error switches (`kinds`).
      */
      /*
      CDXC:Notifications 2026-11-27 WHY: a computer whose endpoint lists `pushSeparateNeedsYou` takes the Approvals,
      Questions and Waiting choices and the Include worker questions switch one by one; one that lists only
      `pushAlertChoices` refuses the extra fields, so it takes one Needs you choice for all three, the most alerting
      of them (Sound before Silent before Off).
      */
      ...(alerts !== undefined ? { alerts } : {}),
      /*
      CDXC:Notifications 2026-11-29 WHY: a push sounds on the iPhone before Ghostex runs, so the computer names the
      chosen sound file (src/notifications/sounds.ts) in the push. Only a computer whose endpoint lists `pushSounds`
      takes the field (an older one refuses it); it sends the file only to phones that sent it, so phones without
      the bundled sounds keep the standard sound.
      */
      ...(this.deps.offersSounds?.(machine.id) === true && this.deps.sounds !== undefined
        ? { sounds: this.deps.sounds() }
        : {}),
      ...(channels !== undefined ? { channels } : {}),
    };
  }

  /** Where `machine` sends this phone's pushes: Apple's token with the key shared with it, or the Expo push token. */
  private async addressParams(machine: { id: string; label: string }, wanted: PushAddress): Promise<PushAddressParams> {
    if (wanted.environment === null) return { token: wanted.token };
    if (this.foreignKeys.has(machine.id)) await this.forgetKey(machine);
    // While it is not known whether the computer sends through Apple, `send` finds out first and does not send this
    // one, so no key is made for a computer that may not take it.
    const key =
      this.deps.offersRelay(machine.id) !== true || this.foreignKeys.has(machine.id)
        ? null
        : await this.deps.pairingKey(machine.id);
    return {
      apnsToken: wanted.token,
      apnsEnvironment: wanted.environment,
      ...(key === null ? {} : { pairingKey: key }),
    };
  }

  /** The Expo push token that delivers to `apple`, asked for once per token; null when Expo gives none now. */
  private async expoAddress(apple: PushAddress): Promise<PushAddress | null> {
    if (this.expo?.delivers === apple) return this.expo.address;
    if (this.deps.obtainExpoToken === undefined) return null;
    try {
      const address = await this.deps.obtainExpoToken(apple);
      if (!EXPO_PUSH_TOKEN.test(address.token)) throw new TokenFetchError('notAnExpoPushToken');
      this.expo = { delivers: apple, address };
      return address;
    } catch (error) {
      this.deps.log(
        `Push: no Expo push token for computers with an older Ghostex (${tokenFetchFailure(error)}); they keep what they hold`,
      );
      return null;
    }
  }

  /** Whether the master switch and the phone's token still ask each computer to hold `wanted`. */
  private stillWanted(wanted: PushAddress | null | undefined): boolean {
    const settings = this.deps.settings();
    if (settings.askedAt === undefined || wanted === undefined) return false;
    if (!settings.enabled) return wanted === null;
    return wanted !== null && wanted === this.token;
  }

  /**
   * The token each computer should hold: the phone's (master switch on, permission), null (master switch off: none),
   * or undefined when there is none to register now.
   */
  private async wantedToken(): Promise<PushAddress | null | undefined> {
    if (!this.deps.settings().enabled) return null;
    if ((await this.deps.permission()) !== 'granted') return undefined;
    if (this.token !== null) return this.token;
    const issued = this.tokenIssues;
    this.fetching = true;
    try {
      const token = await this.deps.obtainToken();
      if (token === null) {
        if (!this.toldNoProject) this.deps.log('Push: this build has no push project; push notifications stay off');
        this.toldNoProject = true;
        return undefined;
      }
      if (token.environment === null) {
        if (!EXPO_PUSH_TOKEN.test(token.token)) throw new TokenFetchError('notAnExpoPushToken');
      } else if (!APNS_TOKEN.test(token.token)) throw new TokenFetchError('notADeviceToken');
      // The system issued a newer token while this one was fetched: the pass that issue asked for fetches that one.
      if (issued !== this.tokenIssues) return undefined;
      this.token = token;
      return token;
    } catch (error) {
      // The system's or Expo's own error text stays out of the app log (it can carry the token); its code says why.
      this.deps.log(`Push: no push token this time (${tokenFetchFailure(error)}); asked again at the next occasion`);
      return undefined;
    } finally {
      this.fetching = false;
    }
  }
}

class TokenFetchError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/**
 * Why a token fetch failed, fit for the app log: the error's code (`registrationFailed`, `noAnswer`, Expo's
 * `ERR_NOTIFICATIONS_…`), else its name, and, for an answer Expo refused, its HTTP status; never the message, which
 * can name the network or the device, or quote the token.
 */
export function tokenFetchFailure(error: unknown): string {
  const record = typeof error === 'object' && error !== null ? (error as { code?: unknown; message?: unknown }) : {};
  const code = typeof record.code === 'string' && /^[A-Za-z0-9_.-]{1,64}$/u.test(record.code) ? record.code : null;
  const message = typeof record.message === 'string' ? record.message : '';
  const status = /expected an OK response, received: (\d{3})\b/u.exec(message)?.[1];
  const name = error instanceof Error && /^[A-Za-z]{1,40}$/u.test(error.name) ? error.name : 'unexpected';
  return [code ?? name, status === undefined ? null : `HTTP ${status}`].filter(Boolean).join(', ');
}
