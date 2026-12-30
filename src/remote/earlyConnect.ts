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
 * SEE-ALSO: src/remote/connection.ts, src/app/inheritedNative.ts.
 */

import type GhostexNativeModule from '../../modules/ghostex-native/src/GhostexNativeModule';
import type { ConnectionStateEvent, GhostexErrorCode, SshConfig } from '../../modules/ghostex-native/src/GhostexNative.types';
import { isSignInRefusal } from './signInRefusal';
import { addDialSteps } from '../netlog/dialSteps';
import { netEvent, netNow, netSpan, timed } from '../netlog/netlog';
import { jsonValuesEqual } from '../inventory/keepUnchanged';
import { credentialKey, type CredentialKind } from '../machines/credentialKeys';
import { decodeSavedAddresses, easyConnectDialOrder } from '../machines/easyConnectAddresses';

type AppStateModule = { getConstants(): { initialAppState: string } };
type NativeModules = {
  GhostexNative: typeof GhostexNativeModule;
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
/** The computer's own answer to the sign-in: asking again would be a second refused sign-in there. */
/** How long a new connect waits for an early one to end; see `CHANGE_WAIT_MS` in connection.ts. */
const END_WAIT_MS = 30_000;

const SECRETS = { password: 'password', privateKey: 'sshkey', passphrase: 'passphrase' } as const satisfies Partial<
  Record<keyof SshConfig, CredentialKind>
>;
type Secret = keyof typeof SECRETS;

/** One computer's last connect that worked, without its secrets. */
type KeptConnect = {
  id: string;
  config: Omit<SshConfig, Secret | 'tailcatToken'>;
  secrets: Secret[];
  easyConnect: boolean;
  /** Reached over Tailscale: not dialled while that is off on the phone (remote/tailscaleOff.ts). */
  tailscale: boolean;
  /** Its Easy Connect link uses a key of its own (machines/easyConnectLinkKeyState.ts). */
  ownKey: boolean;
};
type Kept = { computers: KeptConnect[] };

type EarlyConnect = {
  config: SshConfig;
  ownKey: boolean;
  startedAt: number;
  done: Promise<void>;
  /** Why it failed, once it did. */
  failure?: { error: unknown };
  /** Set once it is being ended; a new connect waits for it. */
  ending?: Promise<void>;
};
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

function configOf({ id, config, secrets, easyConnect }: KeptConnect): SshConfig | null {
  const full: SshConfig = { ...config };
  for (const name of secrets) {
    const value = secret(id, SECRETS[name]);
    if (value === null) return null;
    full[name] = value;
  }
  if (!easyConnect) return full;
  const paired = secret(id, 'tailcattoken');
  const [first] = easyConnectDialOrder({
    paired,
    saved: decodeSavedAddresses(secret(id, 'easyconnectaddresses'), paired),
    failedRecently: () => false,
    relayDown: () => false,
  });
  return first === undefined ? null : { ...full, tailcatToken: first.address };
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

function dialKept(): void {
  startNativeModules();
  const { GhostexNative } = nativeModules();
  kept = read();
  const appState = reactNative().TurboModuleRegistry.get('AppState') as AppStateModule | null;
  if (appState?.getConstants().initialAppState === 'background') return;
  dialled = true;
  for (const computer of kept.computers) {
    if (process.env.EXPO_OS !== 'ios') {
      dialComputer(computer);
      continue;
    }
    // On the iPhone connections outlive a restart of the script: such a one is checked first, as before
    // (app/inheritedNative.ts), and neither its connection nor its tunnel is touched here.
    GhostexNative.isConnected(computer.id).then(
      (up) => {
        if (!up) dialComputer(computer);
      },
      () => undefined,
    );
  }
}

function dialComputer(computer: KeptConnect): void {
  const { id } = computer;
  if (settled.has(id)) return;
  try {
    const { GhostexNative } = nativeModules();
    if (computer.ownKey) void GhostexNative.useTailcatMachineClientKey?.(id, true).catch(() => undefined);
    const config = configOf(computer);
    if (config === null) return;
    // The tunnel first, on its own: the connect loads its sign-in code for about half a second, then joins the tunnel.
    if (config.tailcatToken !== undefined) {
      const { tailcatToken, port } = config;
      void timed(id, 'tunnel.start', () => GhostexNative.startTailcatForward(id, tailcatToken, port), { early: true }).catch(
        () => undefined,
      );
    }
    const connect: EarlyConnect = { config, ownKey: computer.ownKey, startedAt: Date.now(), done: dialOnce(computer, config) };
    connect.done.then(
      () => outcomes.set(id, { machineId: id, at: Date.now(), state: 'connected' }),
      (error: unknown) => {
        connect.failure = { error };
        const errorCode = (error as { code?: GhostexErrorCode } | null)?.code;
        outcomes.set(id, { machineId: id, at: Date.now(), state: 'failed', errorCode });
      },
    );
    early.set(id, connect);
  } catch {
    // A kept entry this build cannot use: the usual attempt dials.
  }
}

async function dialOnce({ id, tailscale }: KeptConnect, config: SshConfig): Promise<void> {
  const { GhostexNative } = nativeModules();
  if (tailscale && !(await GhostexNative.isTailscaleConnected())) throw new Error('Tailscale is off on this phone.');
  const route = config.tailcatToken !== undefined ? 'easyConnect' : tailscale ? 'tailscale' : 'ssh';
  const span = netSpan(id, `dial.${route}`, { early: true });
  const from = netNow();
  try {
    await GhostexNative.connect(id, config);
    span.end('ok');
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    span.end(code === 'E_TIMEOUT' ? 'timeout' : 'failed', { code: typeof code === 'string' ? code : 'error' });
    throw error;
  } finally {
    void addDialSteps(GhostexNative, id, from, span);
  }
}

/** How the early connects that ended by now ended: their events came before most of the app listened. */
export function earlyOutcomes(): EarlyOutcome[] {
  return [...outcomes.values()];
}

/** Whether a connect made at the start still waits for the computer's attempt to take it over. */
export function earlyConnectWaits(machineId: string): boolean {
  const connect = early.get(machineId);
  return connect !== undefined && connect.ending === undefined;
}

/** Ends an early connect made with the other Easy Connect key: choosing the key took its tunnel away. */
export async function dropEarlyConnectOfOtherKey(machineId: string, ownKey: boolean): Promise<void> {
  if ((early.get(machineId)?.ownKey ?? ownKey) !== ownKey) await dropEarlyConnect(machineId);
}

/** Ends an early connect nobody took over; resolves once it can no longer come up, or after `END_WAIT_MS`. */
export function dropEarlyConnect(machineId: string): Promise<void> {
  settled.add(machineId);
  const connect = early.get(machineId);
  if (connect === undefined) return Promise.resolve();
  const end = (): Promise<unknown> => nativeModules().GhostexNative.disconnect(machineId).catch(() => undefined);
  // The iPhone's connect goes on past a disconnect and registers itself once it is up, so it is ended again then.
  connect.ending ??= Promise.race([
    end()
      .then(() => connect.done)
      .then(end, () => undefined),
    new Promise((resolve) => setTimeout(resolve, END_WAIT_MS)),
  ]).then(() => {
    early.delete(machineId);
    outcomes.delete(machineId);
  });
  return connect.ending;
}

/**
 * Ends and forgets every early connect but those of `machineIds`, the computers in use, once they are known: one turned
 * off, removed or merged into another entry is dialled neither now nor at the next start.
 */
export function keepEarlyConnectsOf(machineIds: ReadonlySet<string>): void {
  for (const id of early.keys()) if (!machineIds.has(id)) void endEarlyConnect(id);
  for (const { id } of kept.computers) if (!machineIds.has(id)) void endEarlyConnect(id);
}

async function endEarlyConnect(machineId: string): Promise<void> {
  forgetEarlyConnect(machineId);
  const { GhostexNative } = nativeModules();
  const waits = early.has(machineId);
  await dropEarlyConnect(machineId);
  if (waits) await GhostexNative.stopTailcatForward(machineId).catch(() => undefined);
}

/** Connects `machineId`: takes over the connect made at the start when it used these details, else dials. */
export async function connectOrTakeEarly(
  machineId: string,
  config: SshConfig,
  dial: () => Promise<void>,
): Promise<void> {
  settled.add(machineId);
  const connect = early.get(machineId);
  if (connect !== undefined && !connect.ending && jsonValuesEqual(connect.config, config)) {
    const failedBefore = connect.failure !== undefined;
    early.delete(machineId);
    try {
      await connect.done;
      // It can have ended again before anything asked for it.
      if (await nativeModules().GhostexNative.isConnected(machineId).catch(() => true)) return;
    } catch (error) {
      if (isSignInRefusal(error)) throw error;
      if (!failedBefore && Date.now() - connect.startedAt >= QUICK_FAILURE_MS) throw error;
    }
  }
  await dropEarlyConnect(machineId);
  await dial();
}

/** Keeps a connect that worked for the next start; of its secrets, only which ones it used. */
export function keepEarlyConnect(machineId: string, dialled: SshConfig, options: Pick<KeptConnect, 'ownKey' | 'tailscale'>): void {
  const { password, privateKey, passphrase, tailcatToken, ...config } = dialled;
  const present = { password, privateKey, passphrase };
  const entry: KeptConnect = {
    id: machineId,
    config,
    secrets: (Object.keys(SECRETS) as Secret[]).filter((name) => present[name] !== undefined),
    easyConnect: tailcatToken !== undefined,
    ...options,
  };
  const next = { computers: [entry, ...kept.computers.filter(({ id }) => id !== machineId)].slice(0, MAX_COMPUTERS) };
  if (!jsonValuesEqual(kept, next)) save(next);
}

/** The computer was removed, turned off, paired again or edited: the next start does not dial what was kept. */
export function forgetEarlyConnect(machineId: string): void {
  save({ computers: kept.computers.filter(({ id }) => id !== machineId) });
}

netEvent(null, 'app.start');
dialKeptComputers();
