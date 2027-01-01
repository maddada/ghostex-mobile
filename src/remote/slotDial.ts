/**
 * One native connect in a slot of its own, and the end of one: what src/remote/connection.ts races.
 *
 * CDXC:RemoteMachines 2026-12-30 WHY:
 * A native connect cannot always be called off: on the iPhone a direct SSH connect runs on past a disconnect and
 * registers itself once it is up. With one id per computer it could then close the connection a newer attempt had made,
 * so a newer attempt waited up to 30 s for it. In a slot of its own it lands where nobody looks and is ended there; the
 * slot is used again only once nothing can come up in it any more.
 *
 * CDXC:RemotePairing 2026-12-30 WHY:
 * A relay delivers a key's traffic only to that key's newest connection, so two tunnels with one key starve each other
 * (easyConnectLinkKeyState.ts). A computer's own key belongs to its first slot (native names keys by id) and every other
 * slot dials with the phone's shared key, which a computer paired through Easy Connect keeps accepting beside its own. So
 * such a computer has at most two tunnels at once, one with each key, and the shared key is lent to a computer that has a
 * key of its own only while no other computer needs it. One added over SSH accepts only its own key, and beside it the
 * second one this phone registers for its second slot (machines/easyConnectSpareKey.ts); before that it has one tunnel at
 * a time.
 *
 * App builds that dial beside a connection themselves (`sideDials`) need none of the keys' bookkeeping: all of a
 * computer's dials share its one tunnel, with the computer's own key, and native starts, repairs and gives up that tunnel.
 * Here such a dial only names its computer (`dialFor`) and moves to the computer's own id once it won (`switchToDial`).
 * SEE-ALSO: modules/ghostex-native/src/connectionSlots.ts, src/remote/dialRace.ts.
 */

import { GhostexNative, type SshConfig } from '../../modules/ghostex-native/src';
import {
  currentSlot,
  expectSwitch,
  freeSlot,
  hasSideDials,
  holdSlot,
  machineOfSlot,
  occupySlot,
  slotBusy,
  slotId,
  spareKeySlot,
  takeSlot,
  takeOwnPorts,
  type OwnPort,
} from '../../modules/ghostex-native/src/connectionSlots';
import { stepName } from '../netlog/dialSteps';
import { netNow, netStep, timed, type NetAttrs, type NetSpan } from '../netlog/netlog';
import { connectOrTakeEarly } from './earlyConnect';
import { hasNetFeature } from './netFeatures';

/** How long each native call that ends a slot may take before the next step goes on without it. */
const END_STEP_MS = 10_000;
/** How long a pairing or a cloud box waits for the shared key to come back. */
const TAKE_BACK_MS = 1_000;
/** The longest a called-off connect keeps its slot: past every stage limit the iPhone's connect has. */
const CONNECT_ENDS_MS = 120_000;

/** How long a won dial waits for native to say that it is in use; native puts it in use first and tidies up after. */
const SWITCH_WAIT_MS = 1_000;

/** Whether the app build dials beside a computer's connection itself (`hasSideDials`). */
export const sideDials = (): boolean => hasSideDials(GhostexNative);

export type TunnelKey = 'own' | 'spare' | 'shared';

/** The Easy Connect keys a computer accepts from this phone; `sharedIdle` is false while another computer needs that one. */
export type AcceptedKeys = { own: boolean; spare: boolean; sharedIdle: boolean };

export type SlotDial = {
  slot: string;
  /** When native was asked to connect (`netNow`). */
  from(): number;
  /** Taken over from the app's start, which told native's own steps itself. */
  early(): boolean;
  /** Resolves once connected; rejects with the connect's failure. */
  up: Promise<void>;
  /** Whether its Easy Connect tunnel has reached the computer: what is left is the sign-in. */
  tunnelUp(): boolean;
  /** Ends it, connected or not, and frees its slot. */
  end(): void;
};

/** Slots whose native connect has not settled, the called-off ones too. */
const connecting = new Set<string>();
/** The key each slot's Easy Connect tunnel uses. */
const tunnelKeys = new Map<string, TunnelKey>();
const emptying = new Map<string, Promise<void>>();
/** Free slots whose tunnel was left standing for the computer's next dial; it holds its key until then. */
const standing = new Set<string>();
/** Slots whose tunnel uses the shared key although the computer has a key of its own. */
const lent = new Set<string>();

export function connectsUnderWay(): number {
  return connecting.size;
}

/** `task`'s answer, or `late` when it has none within `ms` (what it answers later is dropped). */
export async function withinDeadline<T>(task: Promise<T>, ms: number): Promise<T | 'late'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), Math.max(0, ms));
  });
  try {
    return await Promise.race([task, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Which key a new tunnel to `machineId` could use now; null while neither may be used beside what runs. */
export function freeTunnelKey(machineId: string, keys: AcceptedKeys): TunnelKey | null {
  const { own: hasOwnKey, spare, sharedIdle: sharedKeyIdle } = keys;
  if (sideDials()) return hasOwnKey ? 'own' : 'shared';
  const second = spareKeySlot(machineId);
  const spareFree = spare && !slotBusy(second);
  if (spareFree && standing.has(second)) return 'spare';
  if (hasOwnKey && !slotBusy(machineId)) return 'own';
  if (spareFree) return 'spare';
  if (hasOwnKey && !sharedKeyIdle) return null;
  for (const [slot, key] of tunnelKeys) {
    const own = machineOfSlot(slot) === machineId;
    // One left standing for this computer is dialled again, with the key it has.
    if (key !== 'shared' || (own && standing.has(slot))) continue;
    if (hasOwnKey || own || lent.has(slot)) return null;
  }
  return 'shared';
}

let endLent: (machineId: string, slot: string) => void = () => undefined;

/** `end` ends the connection of a computer that has the shared key on loan, which then connects again with its own. */
export function onSharedKeyNeeded(end: (machineId: string, slot: string) => void): void {
  endLent = end;
}

/** Takes the shared key back from every computer that has its own; resolves once no tunnel of theirs uses it. */
export async function takeBackSharedKey(): Promise<void> {
  const slots = [...lent];
  for (const slot of slots) endLent(machineOfSlot(slot), slot);
  await Promise.all(slots.map((slot) => slotEmptied(slot, TAKE_BACK_MS)));
}

/** Takes a slot for a tunnel to `machineId`, with the key it will use; null when it has to wait for one. */
export function takeTunnelSlot(machineId: string, keys: AcceptedKeys): string | null {
  if (sideDials()) return takeSlot(machineId);
  if (!keys.own && lent.size > 0) void takeBackSharedKey();
  const key = freeTunnelKey(machineId, keys);
  if (key === null) return null;
  // The slot of a tunnel left standing with that key: in another one there would be two tunnels with it.
  const left = [...standing].find((slot) => machineOfSlot(slot) === machineId && tunnelKeys.get(slot) === key);
  if (left !== undefined) occupySlot(left);
  // Native names keys by id: the first slot dials with the computer's own key once it has one, the second with the spare.
  const keyOf = (id: string): TunnelKey =>
    keys.own && id === machineId ? 'own' : keys.spare && id === spareKeySlot(machineId) ? 'spare' : 'shared';
  const slot = left ?? takeSlot(machineId, (id) => keyOf(id) === key);
  if (slot === null) return null;
  standing.delete(slot);
  tunnelKeys.set(slot, key);
  if (key === 'shared' && keys.own) lent.add(slot);
  else lent.delete(slot);
  return slot;
}

/** Slots with a tunnel that only asks whether the computer takes the second key; not once somebody else ended it. */
const asking = new Set<string>();

/** Makes a tunnel to `machineId` at `address` with its second key, without signing in; null while that key is in use. */
export function tunnelWithSpareKey(
  machineId: string,
  address: string,
  port: number,
): { answered: Promise<boolean>; end(): void } | null {
  const slot = spareKeySlot(machineId);
  if (sideDials() || slotBusy(slot) || standing.has(slot)) return null;
  occupySlot(slot);
  tunnelKeys.set(slot, 'spare');
  asking.add(slot);
  // It holds one of the iPhone's few threads, as a connect does.
  connecting.add(slot);
  const tunnel = startTunnel(slot, address, port);
  return {
    answered: tunnel.answered,
    end: () => {
      if (asking.has(slot)) tunnel.end();
    },
  };
}

/**
 * Starts a tunnel in `slot`, which the caller has taken, without a connect. Native can only end what it has begun, and on a
 * busy phone it begins a moment after it was asked. So `end` keeps the slot until the start is over, and one that came up
 * all the same is ended once more.
 */
function startTunnel(slot: string, address: string, port: number): { answered: Promise<boolean>; end(): void } {
  let over = false;
  const answered = GhostexNative.startTailcatForward(slotId(slot), address, port).then(
    () => true,
    () => false,
  );
  void answered.then(() => {
    over = true;
  });
  return {
    answered,
    end: () => {
      if (over) return void emptySlot(slot);
      connecting.add(slot);
      void emptySlot(
        slot,
        answered.then((up) => {
          if (!up) connecting.delete(slot);
        }),
      );
    },
  };
}

/** Whether a tunnel was left standing in `slot`: a dial that needs none takes another. */
export function tunnelStands(slot: string): boolean {
  return standing.has(slot);
}

/** Ends the tunnel `machineId` no longer uses: its dial went another way, or there will be none. */
export function dropUnusedTunnels(machineId: string): void {
  if (sideDials()) void GhostexNative.stopTailcatForward(slotId(machineId)).catch(() => undefined);
  for (const slot of [...standing]) if (machineOfSlot(slot) === machineId) void emptySlot(slot);
}

/** `slot` has a tunnel this module did not take a slot for (a connect made as the script started). */
export function noteTunnel(slot: string, key: TunnelKey): void {
  if (!sideDials()) tunnelKeys.set(slot, key);
}

/**
 * The same for the connection `machineId` had before the script restarted, unless its key is known: the first slot dials
 * with the computer's own key once it has one. Only where a tunnel can have the shared key.
 */
export function noteInheritedTunnel(machineId: string, hasOwnKey: boolean): void {
  const slot = currentSlot(machineId);
  if (sideDials() || !slotBusy(slot) || tunnelKeys.has(slot)) return;
  const own = hasOwnKey && slot === machineId;
  tunnelKeys.set(slot, own ? 'own' : 'shared');
  if (hasOwnKey && !own) lent.add(slot);
}

/**
 * The connection in `slot` is gone, but its tunnel may still stand: the slot can be dialled again, and the bridge uses
 * the tunnel once more after a check of its own.
 */
export function keepTunnelForRedial(slot: string): void {
  if (emptying.has(slot)) return;
  if (tunnelKeys.has(slot)) standing.add(slot);
  freeSlot(slot);
}

/**
 * Adds the steps native timed for `dial`, the last connect in its slot, to the timings. Answers what the dial's own record ends with: how the tunnel was made and what SSH agreed on.
 */
export async function noteNativeSteps(machineId: string, dial: SlotDial, span: NetSpan): Promise<NetAttrs> {
  if (!hasNetFeature('dialReport')) return {};
  const report = await GhostexNative.dialReport?.(slotId(dial.slot)).catch(() => null);
  if (report === null || report === undefined) return {};
  for (const step of report.steps) {
    if (step.ms === null || step.outcome === null) continue;
    if (!dial.early()) netStep(machineId, stepName(step.name), dial.from() + step.startMs, step.ms, step.outcome, undefined, span);
  }
  const { tunnelReused, tunnelAddress, kex, cipher } = report;
  return { tunnelReused, tunnelAddress, kex, cipher };
}

/** Connects in `slot`, which the caller has taken; its native events are held back until the slot is put in use. */
export function dialInSlot(machineId: string, slot: string, config: SshConfig, span: NetSpan | null = null): SlotDial {
  let ended = false;
  let tunnelUp = false;
  let tunnelStart: Promise<unknown> = Promise.resolve();
  let from = netNow();
  let early = true;
  holdSlot(slot);
  connecting.add(slot);
  const up = connectOrTakeEarly(slot, config, async () => {
    if (ended) throw Object.assign(new Error('Another way to the computer was used.'), { code: 'E_CANCELLED' });
    from = netNow();
    early = false;
    if (sideDials()) {
      await GhostexNative.connect(slotId(slot), slot === machineId ? config : { ...config, dialFor: machineId });
      return;
    }
    if (config.tailcatToken !== undefined) {
      // On its own first: the connect loads its sign-in code meanwhile, then joins this tunnel.
      tunnelStart = timed(
        machineId,
        'tunnel.start',
        () => GhostexNative.startTailcatForward(slotId(slot), config.tailcatToken!, config.port),
        undefined,
        span,
      ).then(
        () => (tunnelUp = true),
        () => undefined,
      );
    }
    await GhostexNative.connect(slotId(slot), config);
  });
  const settle = (): void => void connecting.delete(slot);
  const settled = up.then(
    () => {
      // One that came up after it was told to end is ended once more (`emptySlot`).
      if (!ended) settle();
    },
    // So is a tunnel native only begins after it was told to end it: until then its key is not free either.
    () => tunnelStart.then(settle),
  );
  return {
    slot,
    from: () => from,
    early: () => early,
    up,
    tunnelUp: () => tunnelUp,
    end: () => {
      if (ended) return;
      ended = true;
      void emptySlot(slot, settled);
    },
  };
}

/**
 * Ends what `slot` holds, its connection and its tunnel, and frees it. `settled` is a connect still under way there: the
 * slot stays taken until it has ended, and what it still brought up is ended too.
 */
export function emptySlot(slot: string, settled?: Promise<void>): Promise<void> {
  const under = emptying.get(slot);
  if (under !== undefined) return under;
  standing.delete(slot);
  asking.delete(slot);
  occupySlot(slot);
  holdSlot(slot);
  const endTunnel = async (): Promise<void> => {
    // The computer's other dials, and its next one, use the same tunnel there.
    if (sideDials()) return;
    await withinDeadline(GhostexNative.stopTailcatForward(slotId(slot)).catch(() => undefined), END_STEP_MS);
    if (settled === undefined || !connecting.has(slot)) tunnelKeys.delete(slot);
    if (!tunnelKeys.has(slot)) lent.delete(slot);
  };
  const end = async (): Promise<void> => {
    // Side by side: a disconnect that hangs (the iPhone's waits for the connection) must not keep the tunnel's key.
    await Promise.all([
      withinDeadline(GhostexNative.disconnect(slotId(slot)).catch(() => undefined), END_STEP_MS),
      endTunnel(),
    ]);
  };
  const emptied = (async () => {
    await end();
    if (settled !== undefined) {
      const connectWasUnderWay = connecting.has(slot);
      await withinDeadline(settled, CONNECT_ENDS_MS);
      if (connectWasUnderWay) await end();
    }
    connecting.delete(slot);
    tunnelKeys.delete(slot);
    lent.delete(slot);
    emptying.delete(slot);
    freeSlot(slot);
  })();
  emptying.set(slot, emptied);
  return emptied;
}

/** How long a connection that is ready waits to be put in use until it has opened its ports. */
const OWN_PORTS_MS = 1_000;

/** Has the connection dialled in `slot` open `remotePort` for itself, before it takes the place of one that runs on. */
export async function openOwnPorts(slot: string, remotePort: number | null, host: string): Promise<OwnPort[]> {
  if (remotePort === null) return [];
  const opened = GhostexNative.startPortForward(slotId(slot), remotePort, host).catch(() => null);
  const port = await withinDeadline(opened, OWN_PORTS_MS);
  return port === null || port === 'late' ? [] : [{ remotePort, host, localPort: port.localPort }];
}

/**
 * Puts the connection dialled in `slot` in use as the computer's own, in the place of the one before (`sideDials`): only
 * there does native say when it ends. With `keepOld` that one goes on in `slot`, which stays taken until it is emptied.
 */
export async function switchToDial(
  machineId: string,
  slot: string,
  keepOld: boolean,
  /** The ports it opened itself (`openOwnPorts`). */
  ports: readonly OwnPort[] = [],
): Promise<void> {
  // A late end of what the computer's own id had would take the new connection with it.
  await slotEmptied(machineId, END_STEP_MS);
  // Taken before native is asked: a dial begun there meanwhile would be called off by the switch.
  const wasBusy = slotBusy(machineId);
  occupySlot(machineId);
  expectSwitch(machineId, true);
  // Already before: they work, and nobody asks for the old one's in between.
  const portsAsBefore = takeOwnPorts(machineId, ports);
  try {
    const switched = keepOld
      ? GhostexNative.switchConnection!(slot, machineId, slot)
      : GhostexNative.switchConnection!(slot, machineId);
    await withinDeadline(switched, SWITCH_WAIT_MS);
  } catch (error) {
    portsAsBefore();
    expectSwitch(machineId, false);
    if (!wasBusy) freeSlot(machineId);
    throw error;
  }
  if (!keepOld) freeSlot(slot);
}

/** Whether the last dial in `slot` got through its Easy Connect tunnel, as native's own record says. */
export async function tunnelReached(slot: string): Promise<boolean> {
  const report = await GhostexNative.dialReport?.(slotId(slot)).catch(() => null);
  return report?.steps.some(({ name, outcome }) => name === 'tunnel.start' && outcome === 'ok') === true;
}

export type WarmTunnel = {
  /** The slot whose tunnel was begun, for the dial that uses it now; null when none was. */
  takeOver(): string | null;
  /** Ends it unless a dial took it over. */
  end(): void;
};

/**
 * Begins the tunnel `config` needs after `afterMs`, in the slot `take` gives, without signing in: the dial that may follow
 * finds it ready.
 */
export function warmTunnel(
  machineId: string,
  config: SshConfig,
  afterMs: number,
  take: () => string | null,
): WarmTunnel {
  let slot: string | null = null;
  let tunnel: { end(): void } | null = null;
  const timer = setTimeout(() => {
    if (sideDials()) {
      // The dial that follows joins it; without one it ends with the attempt (`dropUnusedTunnels`).
      GhostexNative.startTailcatForward(slotId(machineId), config.tailcatToken!, config.port).catch(() => undefined);
      return;
    }
    slot = take();
    if (slot === null || config.tailcatToken === undefined) return;
    holdSlot(slot);
    tunnel = startTunnel(slot, config.tailcatToken, config.port);
  }, afterMs);
  const takeOver = (): string | null => {
    clearTimeout(timer);
    const warmed = slot;
    slot = null;
    return warmed;
  };
  return {
    takeOver,
    end: () => {
      const unused = takeOver();
      if (unused !== null) tunnel?.end();
    },
  };
}

/** Resolves when `slot` is no longer being ended, or after `ms`. */
export async function slotEmptied(slot: string, ms: number): Promise<void> {
  const under = emptying.get(slot);
  if (under !== undefined) await withinDeadline(under, ms);
}
