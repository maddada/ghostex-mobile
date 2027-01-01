/**
 * Lets one computer have more than one native connection at a time, on every app build people have.
 *
 * The native layer keeps one SSH connection (and one Easy Connect tunnel) per id. A slot is such an id: a computer's
 * first one is its own id, the others are `<id>#2`, `<id>#3` and so on. One slot is the computer's connection
 * (`currentSlot`); a dial goes out in another one, and becomes the computer's connection only once it is up.
 *
 * CDXC:RemoteMachines 2026-12-30 WHY:
 * User: "please make networking as instant as it can get". With one id per computer a replacement could only be dialled
 * after the old connection was checked (5 to 7 s) and ended, routes only one after the other, and on the iPhone a
 * dial that was called off held the next one back for up to 30 s, because it would have landed on the same id. With
 * slots a dial never touches the connection in use, several run at once, and a late one lands where nobody looks.
 *
 * Everything in the app keeps naming the computer: `withConnectionSlots` turns its id into the slot in use, on the way
 * in for calls and on the way out for `onConnectionState`. Only src/remote names a slot itself (`slotId`).
 * It imports nothing at run time, because src/remote/earlyConnect.ts uses it before the rest of the script has loaded.
 * SEE-ALSO: src/remote/connection.ts (who dials in which slot), src/remote/earlyConnect.ts.
 */

import type GhostexNativeModule from './GhostexNativeModule';
import type { ConnectionStateEvent, NetFeature } from './GhostexNative.types';

type Native = typeof GhostexNativeModule;

/** Marks an argument that already names a slot, so it is not turned into the one in use. */
const EXACT = '=';
/** The old connection, both routes and three addresses, with room for one that is still ending. */
export const MAX_SLOTS = 7;

const SIDE_DIAL_PARTS: readonly NetFeature[] = ['sideDial', 'cancelDial', 'dialReport', 'tunnelRace', 'tunnelRepair'];
const sideDialling = new WeakMap<object, boolean>();

/**
 * Whether the app build itself dials beside a computer's connection (15.2 on): every dial of a computer then shares its one
 * Easy Connect tunnel, which native starts, repairs and gives up by itself, and a dial that won moves to the computer's own
 * id (`switchConnection`). The connection in use is always in the computer's own slot then, and the other slots' native ids
 * exist only while they dial.
 */
export function hasSideDials(native: { netFeatures?(): NetFeature[] }): boolean {
  let known = sideDialling.get(native);
  if (known === undefined) {
    try {
      const parts = new Set(native.netFeatures?.() ?? []);
      known = SIDE_DIAL_PARTS.every((part) => parts.has(part));
    } catch {
      known = false;
    }
    sideDialling.set(native, known);
  }
  return known;
}

const current = new Map<string, string>();
/** Slots something dials in, or whose connection has not ended yet. */
const busy = new Set<string>();
/** Slots whose native events are not the computer's news yet: `announceConnection` says what came of them. */
const held = new Set<string>();
/** Slots whose `connected` the app has heard. */
const heardConnected = new Set<string>();
/** Slots this run may have used, by computer. */
const used = new Map<string, Set<string>>();

/** Every id `machineId`'s connections can have, its own first. */
export function possibleSlots(machineId: string): string[] {
  return Array.from({ length: MAX_SLOTS }, (_, index) => (index === 0 ? machineId : `${machineId}#${index + 1}`));
}

/** The slot whose tunnel has this phone's second key for the computer, where it accepted one (easyConnectSpareKey.ts). */
export function spareKeySlot(machineId: string): string {
  return `${machineId}#2`;
}

/** The computer a native id belongs to: `<id>#2` to `#7` are slots, any other `#…` (a test connection) is not. */
export function machineOfSlot(slot: string): string {
  return /^(.+)#[2-7]$/u.exec(slot)?.[1] ?? slot;
}

/** The native id `machineId`'s connection has now. */
export function currentSlot(machineId: string): string {
  return current.get(machineId) ?? machineId;
}

export function setCurrentSlot(machineId: string, slot: string): void {
  if (slot === machineId) current.delete(machineId);
  else current.set(machineId, slot);
}

/** `slot` as an argument of a native call that means exactly this connection. */
export function slotId(slot: string): string {
  return `${EXACT}${slot}`;
}

/** Marks a slot as taken, for a connection made before this could be asked. */
export function occupySlot(slot: string): void {
  busy.add(slot);
  const machineId = machineOfSlot(slot);
  const known = used.get(machineId);
  if (known === undefined) used.set(machineId, new Set([slot]));
  else known.add(slot);
}

/** Takes the first free one of `machineId`'s slots that `allowed` accepts; null when all are taken. */
export function takeSlot(machineId: string, allowed: (slot: string) => boolean = () => true): string | null {
  const slot = possibleSlots(machineId).find((id) => !busy.has(id) && allowed(id));
  if (slot === undefined) return null;
  occupySlot(slot);
  return slot;
}

export function slotBusy(slot: string): boolean {
  return busy.has(slot);
}

/** Nothing dials in `slot` and nothing is connected there any more. What native still says about it stays held back. */
export function freeSlot(slot: string): void {
  busy.delete(slot);
  heardConnected.delete(slot);
}

/** The slots `machineId` has used in this run, the one in use among them. */
export function usedSlots(machineId: string): string[] {
  return [...new Set([currentSlot(machineId), ...(used.get(machineId) ?? [])])];
}

/** From now on `slot`'s native events are not passed on, until `releaseSlot`. */
export function holdSlot(slot: string): void {
  held.add(slot);
}

export function releaseSlot(slot: string): void {
  held.delete(slot);
}

type StateListener = (event: ConnectionStateEvent) => void;
const listeners = new Set<StateListener>();

function deliver(event: ConnectionStateEvent): void {
  for (const listener of [...listeners]) {
    try {
      listener(event);
    } catch (error) {
      // One listener's fault must not keep the others from hearing that a computer connected.
      console.error('A connection listener failed', error);
    }
  }
}

/** By slot and port of the computer, the phone port the connection there opened itself (`takeOwnPorts`). */
const ownPorts = new Map<string, Map<number, { host: string; localPort: number }>>();

export type OwnPort = { remotePort: number; host: string; localPort: number };

/**
 * From now on `slot`'s connection is asked for these ports by the phone ports it opened itself, until it ends. Returns how
 * to have it as before.
 *
 * CDXC:RemoteMachines 2026-12-31 WHY:
 * With `keepAs` the old connection's phone ports go on with the new one, but what is open on them stays with the old one.
 * The phone's HTTP keeps its connections open and asks over them again: after a return with a dead connection the new one
 * was ready in 0.4 s, and the message still waited 10 s, until the old one was given up (15.2 network lab, case 4a). A port
 * of its own has none of them.
 * Only until the next one, though: what stays open longer, a page, takes `lastingPort`, the one that goes on.
 */
export function takeOwnPorts(slot: string, ports: readonly OwnPort[]): () => void {
  const before = ownPorts.get(slot);
  ownPorts.set(slot, new Map(ports.map(({ remotePort, host, localPort }) => [remotePort, { host, localPort }])));
  return () => {
    if (before === undefined) ownPorts.delete(slot);
    else ownPorts.set(slot, before);
  };
}

/** Computers whose next `connected` from native only says that `switchConnection` was done. */
const switching = new Set<string>();

export function expectSwitch(machineId: string, expected: boolean): void {
  if (expected) switching.add(machineId);
  else switching.delete(machineId);
}

/** What native said about one slot, passed on when it is the computer's connection and nobody holds it. */
export function heardFromNative(event: ConnectionStateEvent): void {
  const machineId = machineOfSlot(event.machineId);
  // `announceConnection` tells the app.
  if (event.state === 'connected' && switching.delete(event.machineId)) return;
  heardConnected.delete(event.machineId);
  if (event.state === 'disconnected' || event.state === 'failed') ownPorts.delete(event.machineId);
  if (held.has(event.machineId) || currentSlot(machineId) !== event.machineId) return;
  if (event.state === 'connected') heardConnected.add(event.machineId);
  deliver({ ...event, machineId });
}

/**
 * Tells the app what became of `machineId`'s connection, in native's place: several dials are one attempt, and only its
 * outcome is news. A `connected` the app already heard from native is not said twice.
 */
export function announceConnection(machineId: string, event: Omit<ConnectionStateEvent, 'machineId'>): void {
  const slot = currentSlot(machineId);
  if (event.state === 'connected') {
    if (heardConnected.has(slot)) return;
    heardConnected.add(slot);
  } else {
    heardConnected.delete(slot);
  }
  deliver({ ...event, machineId });
}

/** The calls whose first argument names a computer. */
const BY_COMPUTER = new Set<PropertyKey>([
  'connect',
  'isConnected',
  'openTailcatPort',
  'tailcatPath',
  'sshChannelStats',
  'dialReport',
  'pingConnection',
  'linkStats',
  'checkTunnel',
  'exec',
  'execWithInput',
  'uploadFile',
  'tailcatMachineClientKey',
  'useTailcatMachineClientKey',
]);
/** The calls that end something of a computer: named by the computer, they end it in each of its slots. */
const ENDS_ALL = new Set<PropertyKey>(['disconnect', 'stopTailcatForward']);
/** The calls about a computer's ports, answered with the phone ports of its own (`takeOwnPorts`). */
const PORTS = new Set<PropertyKey>(['startPortForward', 'stopPortForward', 'listPortForwards']);
/** An Easy Connect key belongs to the computer's own id, whichever slot is in use. */
const BY_OWN_ID = new Set<PropertyKey>(['tailcatMachineClientKey', 'useTailcatMachineClientKey']);

function slotOf(id: string): string {
  return id.startsWith(EXACT) ? id.slice(EXACT.length) : currentSlot(id);
}

type Call = (...args: unknown[]) => unknown;

let beforeOtherTunnel: (() => Promise<void>) | null = null;

/**
 * `ready` runs before a tunnel this module's slots know nothing of is started (pairing a computer, a cloud box): those use
 * the phone's shared key, which may be lent to a computer that has its own (src/remote/slotDial.ts).
 */
export function whenOthersTunnel(ready: () => Promise<void>): void {
  beforeOtherTunnel = ready;
}

/** `native`, whose calls and connection events name the computer whichever slot its connection is in. */
export function withConnectionSlots(native: Native): Native {
  const wrapped = new Map<PropertyKey, { from: unknown; to: Call }>();
  let hearing = false;

  const addListener = (name: string, listener: StateListener): { remove(): void } => {
    const listen = native.addListener as unknown as Call;
    if (name === 'onLinkSilent') {
      // Only about the connection in use, and named by its computer.
      return listen.call(native, name, (event: ConnectionStateEvent) => {
        const machineId = machineOfSlot(event.machineId);
        if (!held.has(event.machineId) && currentSlot(machineId) === event.machineId) listener({ ...event, machineId });
      }) as { remove(): void };
    }
    if (name !== 'onConnectionState') return listen.call(native, name, listener) as { remove(): void };
    if (!hearing) {
      hearing = true;
      listen.call(native, 'onConnectionState', heardFromNative);
    }
    listeners.add(listener);
    return { remove: () => void listeners.delete(listener) };
  };

  const wrap = (key: PropertyKey, from: Call): Call => {
    if (key === 'addListener') return addListener as Call;
    if (ENDS_ALL.has(key)) {
      return (id, ...rest) => {
        if (typeof id !== 'string') return from.call(native, id, ...rest);
        const slots = id.startsWith(EXACT) ? [slotOf(id)] : usedSlots(id);
        if (key === 'disconnect') for (const slot of slots) ownPorts.delete(slot);
        if (id.startsWith(EXACT)) return from.call(native, slots[0], ...rest);
        return Promise.all(slots.map((slot) => from.call(native, slot, ...rest))).then(() => undefined);
      };
    }
    if (key === 'startTailcatForward') {
      return async (id, ...rest) => {
        if (typeof id === 'string' && !id.startsWith(EXACT)) await beforeOtherTunnel?.();
        return from.call(native, typeof id === 'string' ? slotOf(id) : id, ...rest);
      };
    }
    if (PORTS.has(key)) {
      return async (id, remotePort, ...rest) => {
        if (typeof id !== 'string') return from.call(native, id, remotePort, ...rest);
        const slot = slotOf(id);
        if (key === 'stopPortForward') ownPorts.get(slot)?.delete(remotePort as number);
        const answer = await from.call(native, slot, remotePort, ...rest);
        const own = ownPorts.get(slot);
        if (own === undefined) return answer;
        if (key === 'listPortForwards') {
          return (answer as { remotePort: number; localPort: number }[]).map((forward) => {
            const port = own.get(forward.remotePort);
            return port === undefined ? forward : { ...forward, localPort: port.localPort, lastingPort: forward.localPort };
          });
        }
        const port = own.get(remotePort as number);
        if (key !== 'startPortForward' || port === undefined || port.host !== rest[0]) return answer;
        return { localPort: port.localPort, lastingPort: (answer as { localPort: number }).localPort };
      };
    }
    if (BY_COMPUTER.has(key)) {
      return (id, ...rest) => {
        if (key === 'connect' && typeof id === 'string') ownPorts.delete(slotOf(id));
        const own = BY_OWN_ID.has(key) && typeof id === 'string' && !id.startsWith(EXACT);
        return from.call(native, typeof id === 'string' && !own ? slotOf(id) : id, ...rest);
      };
    }
    if (key === 'openTerminal') {
      return (sessionKey, id, ...rest) =>
        from.call(native, sessionKey, typeof id === 'string' ? slotOf(id) : id, ...rest);
    }
    return (...args) => from.apply(native, args);
  };

  // The target is an empty object: a proxy over the module itself may not answer differently for its fixed properties.
  return new Proxy({} as Native, {
    has: (_target, key) => Reflect.has(native, key),
    get(_target, key) {
      const value: unknown = Reflect.get(native, key, native);
      if (typeof value !== 'function') return value;
      const known = wrapped.get(key);
      if (known !== undefined && known.from === value) return known.to;
      const to = wrap(key, value as Call);
      wrapped.set(key, { from: value, to });
      return to;
    },
  });
}
