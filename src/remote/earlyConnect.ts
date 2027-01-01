/**
 * Dials the phone's computers as soon as the app's script starts, ahead of the rest of the app.
 *
 * CDXC:RemoteMachines 2026-12-27 WHY:
 * User: "please make it INSTANT to connect". The first dial used to begin once the app's script had loaded, its stores
 * were read and the first list was drawn, over a second after the script started, and only then came the tunnel and the
 * sign-in. index.ts imports this file first: it repeats each computer's last connect that worked while the rest of the
 * script still loads, and the computer's usual connection attempt takes that connect over (`connectOrTakeEarly`) instead
 * of dialling again. Everything that decides what is dialled stays in connection.ts: a connect made with other details
 * than the attempt would use is ended there.
 * The kept file holds no secret: names and ports only. The keys are read from the secure store, as in any connect.
 * A computer with both routes is dialled over Tailscale first and, a moment later, over Easy Connect beside it, only while
 * the person allows that fallback and the computer says Easy Connect is on (2026-12-30; both are checked when it is kept,
 * and taking either back forgets it). Which of the two is used is still connection.ts's choice.
 * SEE-ALSO: src/remote/connection.ts, src/app/inheritedNative.ts.
 */

import type GhostexNativeModule from '../../modules/ghostex-native/src/GhostexNativeModule';
import type { ConnectionStateEvent, GhostexErrorCode, SshConfig } from '../../modules/ghostex-native/src/GhostexNative.types';
import { isSignInRefusal } from './signInRefusal';
import { jsonValuesEqual } from '../inventory/keepUnchanged';
import { addDialSteps } from '../netlog/dialSteps';
import { netEvent, netNow, netSpan, timed } from '../netlog/netlog';
import { credentialKey, type CredentialKind } from '../machines/credentialKeys';
import { ADDRESS_HEAD_START_MS, decodeSavedAddresses, easyConnectDialOrder } from '../machines/easyConnectAddresses';
import {
  freeSlot,
  hasSideDials,
  holdSlot,
  occupySlot,
  possibleSlots,
  setCurrentSlot,
} from '../../modules/ghostex-native/src/connectionSlots';

type AppStateModule = { getConstants(): { initialAppState: string } };
type NativeModules = {
  /** The three that answer at once are only in newer app builds. */
  GhostexNative: typeof GhostexNativeModule & {
    inFrontSince?(): number | null;
    tailscaleOnNow?(): boolean;
    holdsConnections?(): boolean;
  };
  ExpoSecureStore: { getValueWithKeySync(key: string, options: object): string | null };
  FileSystem: {
    documentDirectory: string;
    FileSystemFile: new (uri: string) => { exists: boolean; textSync(): string; writeSync(content: string): void };
  };
};

/** React Native loads each of its parts when it is first used, so this loads two small ones (metro.config.js). */
function reactNative(): Pick<typeof import('react-native'), 'NativeModules' | 'TurboModuleRegistry'> {
  return require('react-native') as typeof import('react-native');
}

/**
 * Has native install the app's modules and tell them that they may start, as `expo-modules-core` does while it loads.
 * Not through their packages: importing those loads Expo and React Native's components first, half a second on a phone,
 * and this file's point is to go before them.
 */
function startNativeModules(): void {
  const { NativeModules, TurboModuleRegistry } = reactNative();
  if (globalThis.expo === undefined) {
    (TurboModuleRegistry.get('ExpoModulesCore') as { installModules(): void } | null)?.installModules();
  }
  // Android starts them (their `OnCreate`) when this constant is first read. `Reflect`, because the minifier drops a
  // plain read whose value goes nowhere.
  const proxy = NativeModules.NativeUnimoduleProxy as object | undefined;
  if (proxy !== undefined && proxy !== null) Reflect.get(proxy, 'modulesConstants');
}

function nativeModules(): NativeModules {
  return globalThis.expo.modules as NativeModules;
}

const FILE_NAME = 'early-connect.v1.json';
/** The computers connected last; each costs a few reads of the secure store before the app is drawn. */
const MAX_COMPUTERS = 4;
/** An early connect that failed sooner than this may have lost its tunnel to the choice of key, so it is dialled again. */
const QUICK_FAILURE_MS = 5_000;
/** How long an early connect that is being ended keeps its slot. */
const END_WAIT_MS = 30_000;

const SECRETS = { password: 'password', privateKey: 'sshkey', passphrase: 'passphrase' } as const satisfies Partial<
  Record<keyof SshConfig, CredentialKind>
>;
type Secret = keyof typeof SECRETS;

/** What a config holds that is not kept: read from the secure store at the next start. */
type Unkept = Secret | 'tailcatToken' | 'tailcatMore';

/** One computer's last connect that worked, without its secrets. */
type KeptConnect = {
  id: string;
  config: Omit<SshConfig, Unkept>;
  secrets: Secret[];
  easyConnect: boolean;
  /** Reached over Tailscale: not dialled while that is off on the phone (remote/tailscaleOff.ts). */
  tailscale: boolean;
  /** Its Easy Connect link uses a key of its own (machines/easyConnectLinkKeyState.ts). */
  ownKey: boolean;
  /** A computer with both routes: its Easy Connect route, dialled beside Tailscale. */
  fallback?: KeptFallback;
  /** The relay to meet the computer on while its first address is held back for having failed (easyConnectDial.ts). */
  relayFirst?: { relay: string; until: number };
  /** Where its gxserver answered last over SSH: asked for with the sign-in, where the app build can (`openForward`). */
  forward?: { port: number; host: string };
};
/** The Easy Connect route of a computer with both; its key is read from the secure store like any other. */
export type KeptFallback = {
  config: Omit<SshConfig, Unkept>;
  ownKey: boolean;
  /** Tailscale's head start over it, in ms. */
  afterMs: number;
};
type Kept = { computers: KeptConnect[] };

type EarlyConnect = {
  machineId: string;
  config: SshConfig;
  ownKey: boolean;
  startedAt: number;
  done: Promise<void>;
  /** Why it failed, once it did. */
  failure?: { error: unknown };
  /** Set once it is being ended; a new connect waits for it. */
  ending?: Promise<void>;
  /** Its slot is another connection's now: nothing is ended there for it any more. */
  over?: true;
};
/** By the slot each one dials in. */
const early = new Map<string, EarlyConnect>();
/** Computers whose usual attempt began, or which are not to be dialled: no early connect starts for them any more. */
const settled = new Set<string>();
/** How each early connect ended, for the listeners that did not hear its event because they came later. */
const outcomes = new Map<string, EarlyOutcome>();
type EarlyOutcome = ConnectionStateEvent & { state: 'connected' | 'failed'; at: number };

let kept: Kept = { computers: [] };

function file(): InstanceType<NativeModules['FileSystem']['FileSystemFile']> {
  const { FileSystem } = nativeModules();
  return new FileSystem.FileSystemFile(`${FileSystem.documentDirectory.replace(/\/+$/u, '')}/${FILE_NAME}`);
}

function save(next: Kept): void {
  kept = next;
  try {
    file().writeSync(JSON.stringify(next));
  } catch {
    // The next start dials when the app is ready, as it did before.
  }
}

function read(): Kept {
  try {
    const stored = file();
    if (!stored.exists) return { computers: [] };
    const value = JSON.parse(stored.textSync()) as Partial<Kept> | null;
    if (value === null || !Array.isArray(value.computers)) return { computers: [] };
    return { computers: value.computers.filter(isKeptConnect) };
  } catch {
    return { computers: [] };
  }
}

function isKeptConnect(value: unknown): value is KeptConnect {
  const { id, config, secrets } = (value ?? {}) as Partial<KeptConnect>;
  return typeof id === 'string' && typeof config?.host === 'string' && typeof config.port === 'number' && Array.isArray(secrets);
}

function secret(id: string, kind: CredentialKind): string | null {
  const value = nativeModules().ExpoSecureStore.getValueWithKeySync(credentialKey(id, kind), {});
  return value === null || value.length === 0 ? null : value;
}

/** `config` that dials all of `addresses`, best first, as one race inside native (`hasSideDials`). */
export function racedConfig(config: SshConfig, [first, ...more]: readonly string[]): SshConfig {
  if (more.length === 0) return { ...config, tailcatToken: first };
  return { ...config, tailcatToken: first, tailcatMore: more, tailcatStaggerMs: ADDRESS_HEAD_START_MS };
}

/** `config` with the address a start dials first, or all of them where native races them; null when none is saved. */
function withAddresses(config: SshConfig, computer: KeptConnect): SshConfig | null {
  const addresses = startAddresses(computer);
  if (addresses.length === 0) return null;
  return racedConfig(config, hasSideDials(nativeModules().GhostexNative) ? addresses : addresses.slice(0, 1));
}

/** The addresses a start dials, best first; of those that failed it knows only what was kept. */
function startAddresses({ id, relayFirst }: KeptConnect): string[] {
  const paired = secret(id, 'tailcattoken');
  const order = easyConnectDialOrder({
    paired,
    saved: decodeSavedAddresses(secret(id, 'easyconnectaddresses'), paired),
    failedRecently: () => false,
    relayDown: () => false,
  });
  const held = relayFirst !== undefined && Date.now() < relayFirst.until;
  const first = held ? order.find(({ relay }) => relay === relayFirst.relay) : undefined;
  return (first === undefined ? order : [first, ...order.filter((one) => one !== first)]).map(({ address }) => address);
}

function fallbackConfigOf(computer: KeptConnect, { config }: KeptFallback): SshConfig | null {
  const privateKey = secret(computer.id, 'ecsshkey');
  return privateKey === null ? null : withAddresses({ ...config, privateKey }, computer);
}

function configOf(computer: KeptConnect): SshConfig | null {
  const { id, config, secrets, easyConnect } = computer;
  const full: SshConfig = { ...config };
  for (const name of secrets) {
    const value = secret(id, SECRETS[name]);
    if (value === null) return null;
    full[name] = value;
  }
  if (!easyConnect) return full;
  return withAddresses(full, computer);
}

let dialled = false;

/**
 * Dials the kept computers, once. Asked again when the script has loaded (index.ts): on a slow start Android runs the
 * script before the app counts as in front, which looks like a start in the background for a notification, when nobody
 * is looking and nothing is dialled.
 */
export function dialKeptComputers(): void {
  if (dialled || __DEV__) return;
  try {
    dialKept();
  } catch {
    // Whatever fails here, the usual attempt dials once the app has loaded.
  }
}

/**
 * Whether this start is one somebody looks at, and not one for a notification.
 *
 * CDXC:RemoteMachines 2026-12-31 WHY:
 * React Native calls the app "background" until its own part is ready, on Android often later than this script begins. Of
 * 21 recorded starts 13 dialled only once the whole app had loaded, and their list was fresh 0.3 to 0.4 s later. The
 * native part knows the screen that was opened, and says so at once.
 */
function startedInFront(): boolean {
  // Since when the app's own screen is open; null in a start for a notification, and for a moment on an iPhone whose
  // screen is just coming up, so React Native's word is enough too.
  if (typeof nativeModules().GhostexNative.inFrontSince?.() === 'number') return true;
  const appState = reactNative().TurboModuleRegistry.get('AppState') as AppStateModule | null;
  return appState?.getConstants().initialAppState !== 'background';
}

/** Measuring only, not for a release: how long each step at the start held up the script, in ms. */
const held: Record<string, number> = {};
let heldFrom = netNow();
function heldUp(name: string): void {
  const now = netNow();
  held[name] = Math.round((held[name] ?? 0) + now - heldFrom);
  heldFrom = now;
}

function dialKept(): void {
  heldFrom = netNow();
  startNativeModules();
  heldUp('modulesMs');
  // Before this run's first dial, or that one would count.
  noneInherited ||= nativeModules().GhostexNative.holdsConnections?.() === false;
  heldUp('askMs');
  kept = read();
  heldUp('fileMs');
  if (!startedInFront()) return;
  heldUp('frontMs');
  dialled = true;
  for (const computer of kept.computers) {
    // Not through a promise, not even one that is answered already: those wait until the whole app has loaded.
    if (process.env.EXPO_OS !== 'ios' || noneInherited) {
      dialComputer(computer);
      continue;
    }
    // On the iPhone connections outlive a restart of the script: such a one is checked first, as before
    // (app/inheritedNative.ts), and neither its connection nor its tunnel is touched here.
    adoptInherited(computer.id).then(
      (up) => {
        if (!up) dialComputer(computer);
      },
      () => undefined,
    );
  }
}

const inherited = new Map<string, Promise<boolean>>();
/** The iPhone held no connection when this script began, so whatever is found later is this run's own. */
let noneInherited = false;
/** How long the iPhone may take to say which connections it still has. */
const INHERITED_WAIT_MS = 1_000;

/**
 * Whether `machineId` has a connection from before the script restarted (iPhone only), which is then in use whichever
 * slot it is in; any other one it left behind is ended. Asked once per run.
 */
export function adoptInherited(machineId: string): Promise<boolean> {
  if (process.env.EXPO_OS !== 'ios' || noneInherited) return Promise.resolve(false);
  let asked = inherited.get(machineId);
  if (asked === undefined) {
    asked = lookForInherited(machineId).catch(() => false);
    inherited.set(machineId, asked);
  }
  return asked;
}

async function lookForInherited(machineId: string): Promise<boolean> {
  const { GhostexNative } = nativeModules();
  const slots = possibleSlots(machineId);
  const late = new Promise<false>((resolve) => setTimeout(() => resolve(false), INHERITED_WAIT_MS));
  const up = await Promise.all(
    slots.map((slot) => Promise.race([GhostexNative.isConnected(slot).catch(() => false), late])),
  );
  const left = slots.filter((_, index) => up[index]);
  // A side dial nobody put in use never says when it ends, so it is not taken over.
  const first = hasSideDials(GhostexNative) ? left.find((slot) => slot === machineId) : left[0];
  const rest = left.filter((slot) => slot !== first);
  if (first === undefined && rest.length === 0) return false;
  if (first !== undefined) {
    occupySlot(first);
    setCurrentSlot(machineId, first);
  }
  for (const slot of rest) {
    void GhostexNative.disconnect(slot).catch(() => undefined);
    void GhostexNative.stopTailcatForward(slot).catch(() => undefined);
  }
  return first !== undefined;
}

function dialComputer(computer: KeptConnect): void {
  const { id, fallback } = computer;
  if (settled.has(id)) return;
  try {
    const { GhostexNative } = nativeModules();
    if (computer.ownKey || fallback?.ownKey === true) {
      void GhostexNative.useTailcatMachineClientKey?.(id, true).catch(() => undefined);
    }
    heldUp('otherMs');
    const config = configOf(computer);
    heldUp('secretsMs');
    if (config === null) return;
    if (fallback === undefined) {
      const connect = startEarly(id, id, config, computer.ownKey, computer.tailscale);
      heldUp('connectMs');
      connect.done.then(
        () => outcomes.set(id, { machineId: id, at: Date.now(), state: 'connected' }),
        (error: unknown) => {
          const errorCode = (error as { code?: GhostexErrorCode } | null)?.code;
          outcomes.set(id, { machineId: id, at: Date.now(), state: 'failed', errorCode });
        },
      );
      return;
    }
    // Easy Connect's keys belong to the computer's first two slots, so Tailscale takes another. Neither is the computer's
    // connection until its usual attempt chose one, so what they say is held back.
    // Where native keeps one tunnel and key for all of a computer's dials, Tailscale, the likelier winner, gets that slot.
    const [own, second, third] = possibleSlots(id) as [string, string, string];
    const [slot, other] = hasSideDials(GhostexNative) ? [own, second] : [third, own];
    holdSlot(slot);
    const first = startEarly(id, slot, config, false, computer.tailscale);
    let begun = false;
    const beginSecond = (): void => {
      clearTimeout(timer);
      // The usual attempt times the second route itself once it began.
      if (begun || settled.has(id)) return;
      begun = true;
      const dialled = fallbackConfigOf(computer, fallback);
      if (dialled === null) return;
      holdSlot(other);
      startEarly(id, other, dialled, fallback.ownKey, false);
    };
    const timer = setTimeout(beginSecond, fallback.afterMs);
    first.done.then(() => clearTimeout(timer), beginSecond);
  } catch {
    // A kept entry this build cannot use: the usual attempt dials.
  }
}

function startEarly(
  machineId: string,
  slot: string,
  config: SshConfig,
  ownKey: boolean,
  tailscale: boolean,
): EarlyConnect {
  occupySlot(slot);
  const sideDials = hasSideDials(nativeModules().GhostexNative);
  const beside = sideDials && slot !== machineId;
  // The tunnel first, on its own: the connect loads its sign-in code for about half a second, then joins the tunnel.
  if (config.tailcatToken !== undefined && !sideDials) {
    const { tailcatToken, port } = config;
    void timed(machineId, 'tunnel.start', () => nativeModules().GhostexNative.startTailcatForward(slot, tailcatToken, port), {
      early: true,
    }).catch(() => undefined);
  }
  const connect: EarlyConnect = {
    machineId,
    config,
    ownKey,
    startedAt: Date.now(),
    done: dialOnce(
      machineId,
      slot,
      { ...config, ...(beside ? { dialFor: machineId } : {}), ...lastForward(machineId) },
      tailscale,
      () => connect.ending === undefined,
    ),
  };
  connect.done.catch((error: unknown) => (connect.failure = { error }));
  early.set(slot, connect);
  return connect;
}

/** The list, the open chat and the health question go through the forward together, right after the sign-in. */
export const READY_CHANNELS = 3;

/** The port the list and the chats need, asked for with the sign-in: opened after it, that costs another round trip. */
function lastForward(machineId: string): Pick<SshConfig, 'openForwards'> {
  const forward = kept.computers.find(({ id }) => id === machineId)?.forward;
  const { GhostexNative } = nativeModules();
  if (forward === undefined || GhostexNative.netFeatures?.().includes('openForward') !== true) return {};
  return { openForwards: [{ ...forward, channels: READY_CHANNELS }] };
}

async function dialOnce(
  machineId: string,
  slot: string,
  config: SshConfig,
  tailscale: boolean,
  wanted: () => boolean,
): Promise<void> {
  const { GhostexNative } = nativeModules();
  if (tailscale) {
    // Answered at once where the app build can: a promise is kept waiting until the whole app has loaded.
    const known = GhostexNative.tailscaleOnNow?.();
    if (!(known ?? (await GhostexNative.isTailscaleConnected()))) throw new Error('Tailscale is off on this phone.');
    if (known === undefined && !wanted()) throw new Error('Ended before it began.');
  }
  const route = config.tailcatToken !== undefined ? 'easyConnect' : tailscale ? 'tailscale' : 'ssh';
  const span = netSpan(machineId, `dial.${route}`, { early: true });
  const from = netNow();
  try {
    await GhostexNative.connect(slot, config);
    span.end('ok');
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    span.end(code === 'E_TIMEOUT' ? 'timeout' : 'failed', { code: typeof code === 'string' ? code : 'error' });
    throw error;
  } finally {
    void addDialSteps(GhostexNative, slot, from, span, machineId);
  }
}

/** How the early connects that ended by now ended: their events came before most of the app listened. */
export function earlyOutcomes(): EarlyOutcome[] {
  return [...outcomes.values()];
}

/** The connects made at the start that still wait for `machineId`'s attempt, by slot. */
function waitingFor(machineId: string): [string, EarlyConnect][] {
  return [...early].filter(([, connect]) => connect.machineId === machineId && connect.ending === undefined);
}

/** Whether a connect made at the start still waits for the computer's attempt to take it over. */
export function earlyConnectWaits(machineId: string): boolean {
  return waitingFor(machineId).length > 0;
}

/**
 * Whether two connects reach the same computer the same way. Which ports open with them makes no difference, nor does how
 * often they ask, nor the order of its addresses where they are raced.
 */
function sameDial(left: SshConfig, right: SshConfig): boolean {
  const { openForwards: _a, tailcatToken: firstLeft = '', tailcatMore: moreLeft = [], ...a } = left;
  const { openForwards: _b, tailcatToken: firstRight = '', tailcatMore: moreRight = [], ...b } = right;
  const asked = { askAgainMs: undefined };
  return (
    jsonValuesEqual({ ...a, ...asked }, { ...b, ...asked }) &&
    jsonValuesEqual([firstLeft, ...moreLeft].sort(), [firstRight, ...moreRight].sort())
  );
}

/** The slot of the connect made at the start with exactly these details, and when it began; null when there is none. */
export function earlyConnectWith(
  machineId: string,
  config: SshConfig,
): Pick<EarlyConnect, 'startedAt' | 'config'> & { slot: string } | null {
  const found = waitingFor(machineId).find(([, connect]) => sameDial(connect.config, config));
  return found === undefined ? null : { slot: found[0], startedAt: found[1].startedAt, config: found[1].config };
}

/** The computer's usual attempt began: from here on it decides what is dialled. */
export function usualAttemptBegan(machineId: string): void {
  settled.add(machineId);
}

/**
 * Ends the early connects in the way of the computer's tunnel: one made with the other Easy Connect key, whose tunnel went
 * when the key was chosen, and one over another route in the computer's own slot, where its own key is. That one was kept
 * before the computer had a second route, and nothing takes it over any more.
 */
export async function dropEarlyConnectOfOtherKey(machineId: string, ownKey: boolean): Promise<void> {
  const other = waitingFor(machineId).filter(([slot, connect]) =>
    connect.config.tailcatToken !== undefined
      ? connect.ownKey !== ownKey
      : ownKey && slot === machineId && !hasSideDials(nativeModules().GhostexNative),
  );
  await Promise.all(other.map(([slot]) => endEarly(slot)));
}

/** Ends the early connects of `machineId` nobody took over; resolves once none can come up any more, or after `END_WAIT_MS`. */
export async function dropEarlyConnect(machineId: string): Promise<void> {
  settled.add(machineId);
  const slots = [...early].filter(([, connect]) => connect.machineId === machineId).map(([slot]) => slot);
  await Promise.all(slots.map((slot) => endEarly(slot)));
}

/** How long a connection that is ready waits for the end of an early connect that has the slot it moves to. */
const CLEAR_SLOT_MS = 1_000;

/**
 * Ends the early connect in `slot` that nobody took over: another connection gets that slot now.
 *
 * CDXC:RemoteMachines 2026-12-31 WHY:
 * With Tailscale off on the phone, a computer with both routes was reached over Easy Connect, moved to the slot where the
 * start had tried Tailscale, and the end of that try then took the new connection with it: every such start connected
 * twice, 1.6 s for nothing at a round trip of 300 ms (15.2 network lab, cases 2, 5d, 5e, 7e and 12).
 */
export async function clearEarlySlot(slot: string): Promise<void> {
  const connect = early.get(slot);
  if (connect === undefined) return;
  await Promise.race([endEarly(slot), new Promise((resolve) => setTimeout(resolve, CLEAR_SLOT_MS))]);
  connect.over = true;
  if (early.get(slot) !== connect) return;
  early.delete(slot);
  outcomes.delete(connect.machineId);
  freeSlot(slot);
}

function endEarly(slot: string): Promise<void> {
  const connect = early.get(slot);
  if (connect === undefined) return Promise.resolve();
  const { GhostexNative } = nativeModules();
  const end = async (): Promise<void> => {
    if (connect.over) return;
    await GhostexNative.disconnect(slot).catch(() => undefined);
    // Nothing else uses this slot's tunnel yet; ending it also ends a connect that still waits for it.
    if (connect.config.tailcatToken !== undefined && !hasSideDials(GhostexNative)) {
      await GhostexNative.stopTailcatForward(slot).catch(() => undefined);
    }
  };
  holdSlot(slot);
  // The iPhone's connect goes on past a disconnect and registers itself once it is up, so it is ended again then.
  connect.ending ??= Promise.race([
    end()
      .then(() => connect.done)
      .then(end, () => undefined),
    new Promise((resolve) => setTimeout(resolve, END_WAIT_MS)),
  ]).then(() => {
    if (connect.over) return;
    early.delete(slot);
    outcomes.delete(connect.machineId);
    freeSlot(slot);
  });
  return connect.ending;
}

/**
 * Ends and forgets every early connect but those of `machineIds`, the computers in use, once they are known: one turned
 * off, removed or merged into another entry is dialled neither now nor at the next start.
 */
export function keepEarlyConnectsOf(machineIds: ReadonlySet<string>): void {
  for (const { machineId } of early.values()) if (!machineIds.has(machineId)) void endEarlyConnect(machineId);
  for (const { id } of kept.computers) if (!machineIds.has(id)) void endEarlyConnect(id);
}

async function endEarlyConnect(machineId: string): Promise<void> {
  forgetEarlyConnect(machineId);
  await dropEarlyConnect(machineId);
  const { GhostexNative } = nativeModules();
  if (hasSideDials(GhostexNative)) await GhostexNative.stopTailcatForward(machineId).catch(() => undefined);
}

/** Connects in `slot`: takes over the connect made there at the start when it used these details, else dials. */
export async function connectOrTakeEarly(slot: string, config: SshConfig, dial: () => Promise<void>): Promise<void> {
  const connect = early.get(slot);
  if (connect !== undefined && connect.ending === undefined && sameDial(connect.config, config)) {
    const failedBefore = connect.failure !== undefined;
    early.delete(slot);
    try {
      await connect.done;
      // It can have ended again before anything asked for it.
      if (await nativeModules().GhostexNative.isConnected(slot).catch(() => true)) return;
    } catch (error) {
      if (isSignInRefusal(error)) throw error;
      if (!failedBefore && Date.now() - connect.startedAt >= QUICK_FAILURE_MS) throw error;
    }
  } else if (connect !== undefined) {
    await endEarly(slot);
    occupySlot(slot);
    holdSlot(slot);
  }
  await dial();
}

/** Keeps a connect that worked for the next start; of its secrets, only which ones it used. */
export function keepEarlyConnect(
  machineId: string,
  dialled: SshConfig,
  options: Pick<KeptConnect, 'ownKey' | 'tailscale' | 'fallback' | 'relayFirst'>,
): void {
  const forward = kept.computers.find(({ id }) => id === machineId)?.forward;
  const { password, privateKey, passphrase, tailcatToken, ...rest } = dialled;
  const { tailcatMore: _more, tailcatStaggerMs: _staggerMs, ...config } = rest;
  const present = { password, privateKey, passphrase };
  const entry: KeptConnect = {
    id: machineId,
    config,
    secrets: (Object.keys(SECRETS) as Secret[]).filter((name) => present[name] !== undefined),
    easyConnect: tailcatToken !== undefined,
    ...options,
    ...(forward === undefined ? {} : { forward }),
  };
  const next = { computers: [entry, ...kept.computers.filter(({ id }) => id !== machineId)].slice(0, MAX_COMPUTERS) };
  if (!jsonValuesEqual(kept, next)) save(next);
}

/** `machineId`'s gxserver was reached there over SSH. */
export function keepEarlyForward(machineId: string, forward: { port: number; host: string }): void {
  const computer = kept.computers.find(({ id }) => id === machineId);
  if (computer === undefined || jsonValuesEqual(computer.forward, forward)) return;
  save({ computers: kept.computers.map((one) => (one === computer ? { ...one, forward } : one)) });
}

/** The person took Easy Connect back as this computer's second route, or it is off there: the next start leaves it alone. */
export function forgetEarlyFallback(machineId: string): void {
  if (!kept.computers.some(({ id, fallback }) => id === machineId && fallback !== undefined)) return;
  save({
    computers: kept.computers.map(({ fallback, ...computer }) =>
      computer.id === machineId || fallback === undefined ? computer : { ...computer, fallback },
    ),
  });
}

/** The computer was removed, turned off, paired again or edited: the next start does not dial what was kept. */
export function forgetEarlyConnect(machineId: string): void {
  save({ computers: kept.computers.filter(({ id }) => id !== machineId) });
}

const scriptAt = Date.now();
netEvent(null, 'app.start');
// Measuring only, not for a release: the dial waits until the script has loaded (index.ts).
startNativeModules();
try {
  // How long the app's screen was open before the script's first line. Only now: the dial starts the native modules.
  const since = nativeModules().GhostexNative.inFrontSince?.() ?? null;
  netEvent(null, 'app.inFront', { beforeScriptMs: since === null ? null : scriptAt - since, ...held });
} catch {
  // Not known.
}
