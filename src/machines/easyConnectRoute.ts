/**
 * A Tailscale or SSH computer's second route: Easy Connect, paired over the phone's own SSH login
 * (`sshPairing.ts`), so one saved computer reaches its computer either way (`routeChoice.ts` says
 * which first). What it signs in with lives in the secure store under the computer's own id: its
 * own SSH key (`ecsshkey`, apart from the person's key) and the computer's Easy Connect addresses
 * (`easyconnectaddresses`, as for an Easy Connect computer).
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';

import { GhostexNative, type SshConfig } from '../../modules/ghostex-native/src';
import { logAppEvent } from '../app/appLog';
import { forgetEarlyFallback } from '../remote/earlyConnect';
import {
  getEasyConnectSshKey,
  setEasyConnectAddresses,
  setEasyConnectPublicKey,
  setEasyConnectSshKey,
  type MachineConnectionTarget,
} from './credentials';
import { yesFromKey, type YesFrom } from './easyConnectAdopt';
import { onlyNamedByOthers } from './groupEntries';
import { RACED_TAILSCALE_TIMEOUT_SEC, type MachineRoute } from './routeChoice';
import { tailcatSyntheticHost, useMachinesStore } from './store';

export type { MachineRoute } from './routeChoice';

type RoutesState = {
  /** The route each connected computer with both routes is on now. */
  active: Record<string, MachineRoute>;
};

export const useMachineRoutes = create<RoutesState>(() => ({ active: {} }));

/** The route a connected computer with both is on now; null when it has one route only, or nothing was dialled yet. */
export function getActiveRoute(machineId: string): MachineRoute | null {
  return useMachineRoutes.getState().active[machineId] ?? null;
}

export function setActiveRoute(machineId: string, route: MachineRoute | null): void {
  if ((useMachineRoutes.getState().active[machineId] ?? null) === route) return;
  useMachineRoutes.setState((state) => {
    const { [machineId]: _was, ...rest } = state.active;
    return { active: route === null ? rest : { ...rest, [machineId]: route } };
  });
}

/*
CDXC:RemotePairing 2026-11-13 DECISION:
The phone never says Easy Connect is on or set up for a computer unless Easy Connect
is actually on there; a key the phone holds is not "on". What counts is the computer's own switch:
`enabled` in its `/api/easyConnectAddresses` answer (an older computer has no such field, and there
only a list of addresses proves "on", since its helper runs only while the switch is on; an empty
list there says nothing, the helper may be restarting). The answer is kept per computer across
launches, tied to the Easy Connect pairing it was given under (`easyConnectPairedAt`), and unknown
never reads as on: until the computer has said it is on, a Tailscale or SSH computer is never dialled
through Easy Connect (routeChoice.ts).
*/
/** What each computer said (`on`), with the Easy Connect pairing it was said under (`pairing`). */
type KnownOn = { on: boolean; pairing: string };
type EasyConnectOnState = { on: Record<string, KnownOn> };

export const useEasyConnectOn = create<EasyConnectOnState>(() => ({ on: {} }));

const KNOWN_KEY = (machineId: string) => `easyConnect.enabled.${machineId}`;

/** The Easy Connect pairing the computer's answer belongs to: the route's pairing time, if any. */
function routePairing(machineId: string): string {
  const record = useMachinesStore.getState().machines.find((entry) => entry.id === machineId);
  return record?.easyConnectPairedAt ?? '';
}

/**
 * `known` when it was said under `easyConnectPairedAt` (the entry's pairing now); undefined
 * otherwise, so what another pairing (an edited address, say) said never shows for this one.
 */
export function easyConnectOnFor(known: KnownOn | undefined, easyConnectPairedAt: string | undefined): boolean | undefined {
  return known !== undefined && known.pairing === (easyConnectPairedAt ?? '') ? known.on : undefined;
}

/**
 * What a computer's `/api/easyConnectAddresses` answer says about its switch: its `enabled` field,
 * or, from an older computer, `true` when it named addresses and nothing otherwise.
 */
export function easyConnectOnFromAnswer(result: unknown, addressCount: number): boolean | undefined {
  const enabled = (result as { enabled?: unknown } | null)?.enabled;
  if (typeof enabled === 'boolean') return enabled;
  return addressCount > 0 ? true : undefined;
}

/** Whether the computer said Easy Connect is on there, for the current pairing; undefined when unknown. */
export async function knownEasyConnectOn(machineId: string): Promise<boolean | undefined> {
  const pairing = routePairing(machineId);
  const inMemory = useEasyConnectOn.getState().on[machineId];
  if (inMemory !== undefined && inMemory.pairing === pairing) return inMemory.on;
  try {
    const raw = await AsyncStorage.getItem(KNOWN_KEY(machineId));
    const saved: unknown = raw === null ? null : JSON.parse(raw);
    const known = saved as { on?: unknown; pairing?: unknown } | null;
    if (known === null || typeof known.on !== 'boolean' || known.pairing !== pairing) return undefined;
    setKnown(machineId, { on: known.on, pairing });
    return known.on;
  } catch {
    return undefined;
  }
}

function setKnown(machineId: string, known: KnownOn | undefined): void {
  const was = useEasyConnectOn.getState().on[machineId];
  if (was?.on === known?.on && was?.pairing === known?.pairing) return;
  useEasyConnectOn.setState((state) => {
    const { [machineId]: _was, ...rest } = state.on;
    return { on: known === undefined ? rest : { ...rest, [machineId]: known } };
  });
}

/** Keeps what the computer's own answer said about its Easy Connect switch, for this pairing. */
export function noteEasyConnectOn(machineId: string, on: boolean): void {
  const pairing = routePairing(machineId);
  setKnown(machineId, { on, pairing });
  void AsyncStorage.setItem(KNOWN_KEY(machineId), JSON.stringify({ on, pairing })).catch(
    () => undefined,
  );
  // Off there: the saved addresses go, so no later launch dials them (CDXC:RemotePairing 2026-11-13
  // in routeChoice.ts). The list is asked for again after a connect and comes back once it is on.
  if (!on) {
    forgetEarlyFallback(machineId);
    const record = useMachinesStore.getState().machines.find((entry) => entry.id === machineId);
    if (record?.easyConnectPairedAt !== undefined && record.transport !== 'tailcat') {
      void setEasyConnectAddresses(machineId, '').catch(() => undefined);
    }
  }
}

/** Forgets what a computer said (its Easy Connect route went, or it was paired again). */
function forgetKnown(machineId: string): void {
  setKnown(machineId, undefined);
  void AsyncStorage.removeItem(KNOWN_KEY(machineId)).catch(() => undefined);
}

/*
CDXC:RemotePairing 2026-11-13 DECISION:
Whether a Tailscale or SSH computer falls back to Easy Connect is the person's own choice per
computer: "when some one connects in tailscale we add a toggle that allows falling back to easy
connect when tailscale disconnects. make it not enabled or disabled by default ... make it a dialog
actually that asks the user". The phone asks once (EasyConnectFallbackAsk.tsx), the computer's page
has the switch (Fall back to Easy Connect), and a computer is dialled through Easy Connect only when
the choice is yes (connection.ts). A route with no choice (one 11.6.0 added by itself at a sign-in)
is not used until the person says yes.
*/
export type FallbackChoice = 'yes' | 'no';
type FallbackState = { choices: Record<string, FallbackChoice> };

/** Each computer's saved answer to "Fall back to Easy Connect?"; absent until the person answers. */
export const useEasyConnectFallback = create<FallbackState>(() => ({ choices: {} }));

const FALLBACK_KEY = (machineId: string) => `easyConnect.fallback.${machineId}`;
/** Computers whose saved answer has been read (or written) this launch. */
const fallbackRead = new Set<string>();

/** The person's answer for this computer, read from the phone's storage once; undefined when never answered. */
export async function fallbackChoice(machineId: string): Promise<FallbackChoice | undefined> {
  const inMemory = useEasyConnectFallback.getState().choices[machineId];
  if (inMemory !== undefined || fallbackRead.has(machineId)) return inMemory;
  let saved: FallbackChoice | undefined;
  try {
    const raw = await AsyncStorage.getItem(FALLBACK_KEY(machineId));
    saved = raw === 'yes' || raw === 'no' ? raw : undefined;
  } catch {
    saved = undefined;
  }
  fallbackRead.add(machineId);
  // An answer given while this read ran is newer than what it found.
  const now = useEasyConnectFallback.getState().choices[machineId];
  if (now !== undefined) return now;
  if (saved !== undefined) {
    useEasyConnectFallback.setState((state) => ({ choices: { ...state.choices, [machineId]: saved } }));
  }
  return saved;
}

/** Where each answer given in this run came from. */
const answersFrom = new Map<string, YesFrom>();

/**
 * Whether the yes for this computer is the person's own, given on this phone. Falling back to Easy Connect takes any yes;
 * loading the list before SSH has checked the computer takes only this one (CDXC:RemotePairing 2026-12-27 in
 * remote/gxserverPort.ts). False when that can't be told.
 */
export async function personSaidYes(machineId: string): Promise<boolean> {
  try {
    if ((await fallbackChoice(machineId)) !== 'yes') return false;
    const from = answersFrom.get(machineId) ?? (await AsyncStorage.getItem(yesFromKey(machineId)));
    if (from !== null) return from === 'person';
    // Saved before 15.2, which didn't keep where it came from. It came with an entry another computer had named if that
    // entry is this one now, or if this one took its Easy Connect over (`adoptEasyConnectRoute`).
    const named = (await onlyNamedByOthers()).filter(({ host }) => host === null).map((entry) => entry.machineId);
    // Read after the list: a computer that is just being added is in both by now, and not taken for one that is gone.
    const { hydrated, machines } = useMachinesStore.getState();
    if (!hydrated) return false;
    const pairedAt = machines.find(({ id }) => id === machineId)?.easyConnectPairedAt;
    // One that is off the phone since may have been merged into this one: that can't be told any more.
    const other = named.some((id) => {
      const entry = machines.find((one) => one.id === id);
      return id === machineId || entry === undefined || entry.pairedAt === pairedAt;
    });
    // Kept, as the group's list forgets a computer that left it. An answer given meanwhile is newer.
    if (other && !answersFrom.has(machineId)) await AsyncStorage.setItem(yesFromKey(machineId), 'other');
    return !other;
  } catch {
    return false;
  }
}

/** Saves the answer for this computer, and where it came from. */
export function setFallbackChoice(machineId: string, choice: FallbackChoice, from: YesFrom): void {
  fallbackRead.add(machineId);
  if (choice === 'no') forgetEarlyFallback(machineId);
  // Only a yes has one: when two entries become one, it moves by itself, and a no's would stand beside the other's yes.
  if (choice === 'yes') answersFrom.set(machineId, from);
  else answersFrom.delete(machineId);
  void (choice === 'yes' ? AsyncStorage.setItem(yesFromKey(machineId), from) : AsyncStorage.removeItem(yesFromKey(machineId))).catch(
    () => undefined,
  );
  useEasyConnectFallback.setState((state) => ({ choices: { ...state.choices, [machineId]: choice } }));
  void AsyncStorage.setItem(FALLBACK_KEY(machineId), choice).catch(() => undefined);
}

/** Forgets the answer (the computer was removed from this phone). */
export function forgetFallbackChoice(machineId: string): void {
  fallbackRead.delete(machineId);
  answersFrom.delete(machineId);
  void AsyncStorage.removeItem(yesFromKey(machineId)).catch(() => undefined);
  useEasyConnectFallback.setState((state) => {
    const { [machineId]: _was, ...rest } = state.choices;
    return { choices: rest };
  });
  void AsyncStorage.removeItem(FALLBACK_KEY(machineId)).catch(() => undefined);
}

/** Whether this computer is a Tailscale or SSH one that also has Easy Connect. */
export function hasEasyConnectRoute(machine: Pick<MachineConnectionTarget, 'id' | 'transport'>): boolean {
  if (machine.transport === 'tailcat' || machine.transport === 'demo') return false;
  const record = useMachinesStore.getState().machines.find((entry) => entry.id === machine.id);
  return record?.easyConnectPairedAt !== undefined;
}

/** `config` with `RACED_TAILSCALE_TIMEOUT_SEC`, or `seconds`; unchanged on an app build that takes no per-call timeout. */
export function withRacedTailscaleTimeout(config: SshConfig, seconds = RACED_TAILSCALE_TIMEOUT_SEC): SshConfig {
  try {
    if (GhostexNative.supportsDialTimeout?.() !== true) return config;
  } catch {
    return config;
  }
  return { ...config, dialTimeoutSec: seconds };
}

let lastTailscaleOnPhone: boolean | null = null;

/** Whether Tailscale's VPN is on here; null when this app build can't tell. */
export async function tailscaleOnPhone(): Promise<boolean | null> {
  try {
    lastTailscaleOnPhone = await GhostexNative.isTailscaleConnected();
  } catch {
    lastTailscaleOnPhone = null;
  }
  return lastTailscaleOnPhone;
}

/** What `tailscaleOnPhone` answered last, without asking again (for log lines); null before it was asked. */
export function lastKnownTailscaleOnPhone(): boolean | null {
  return lastTailscaleOnPhone;
}

/**
 * The connection settings for the Easy Connect route: the computer's own SSH port behind the
 * tunnel, its synthetic host (so its host key is pinned apart from the Tailscale address's), and
 * the route's own key in place of the person's password or key. Null when no key is saved.
 */
export async function easyConnectConfig(machine: MachineConnectionTarget, config: SshConfig): Promise<SshConfig | null> {
  const privateKey = await getEasyConnectSshKey(machine.id);
  if (privateKey === null || privateKey.length === 0) return null;
  const { password: _password, passphrase: _passphrase, authMethod: _authMethod, ...rest } = config;
  return { ...rest, host: tailcatSyntheticHost(machine.id), privateKey, authMethod: 'credentials' };
}

/**
 * Saves the route once the computer approved it: its key, and the addresses its answer named. A
 * computer whose Easy Connect is off names none; the route is kept all the same (the pairing is
 * done, and asking again would pair again), and its addresses are fetched after a later connect
 * (`refreshEasyConnectAddressesSoon`), once Easy Connect is on there.
 */
export async function saveEasyConnectRoute(
  machineId: string,
  key: { privateKey: string; publicKey: string },
  saveAddresses: () => Promise<boolean>,
): Promise<void> {
  await Promise.all([setEasyConnectSshKey(machineId, key.privateKey), setEasyConnectPublicKey(machineId, key.publicKey)]);
  const named = await saveAddresses();
  useMachinesStore.getState().setEasyConnectRoute(machineId, new Date().toISOString());
  // The computer approves this only while its switch is on (CDXC:RemotePairing 2026-11-13 in
  // server/src/tailcat/status.rs), so the new pairing starts as on.
  noteEasyConnectOn(machineId, true);
  logAppEvent(
    named
      ? `Easy Connect: ${machineId} also reaches its computer through Easy Connect now`
      : `Easy Connect: ${machineId} paired for Easy Connect; the computer named no address yet (Easy Connect off there)`,
  );
}

/** Drops the route (the computer removed this phone, or the person did). */
export async function forgetEasyConnectRoute(machineId: string): Promise<void> {
  useMachinesStore.getState().setEasyConnectRoute(machineId, null);
  forgetEarlyFallback(machineId);
  forgetKnown(machineId);
  setActiveRoute(machineId, null);
  await Promise.all([
    setEasyConnectSshKey(machineId, ''),
    setEasyConnectPublicKey(machineId, ''),
    setEasyConnectAddresses(machineId, ''),
  ]);
  await GhostexNative.stopTailcatForward(machineId).catch(() => undefined);
}
