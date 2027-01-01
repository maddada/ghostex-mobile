import { Platform } from 'react-native';

import { GhostexNative, type GhostexErrorCode, type SshConfig } from '../../modules/ghostex-native/src';
import {
  announceConnection,
  currentSlot,
  machineOfSlot,
  releaseSlot,
  setCurrentSlot,
  slotBusy,
  slotId,
  spareKeySlot,
  takeSlot,
  whenOthersTunnel,
  type OwnPort,
} from '../../modules/ghostex-native/src/connectionSlots';
import { getTailcatToken, resolveSshConfig, type MachineConnectionTarget } from '../machines/credentials';
import { enabledMachines, machineNameById, useMachinesStore } from '../machines/store';
import { forgetRemoteEnvironment } from './commands';
import { isCloudBoxMachineId } from '../cloudBoxes/types';
import { isDemoMachine } from '../demo/identity';
import {
  addressHeldUntil,
  checkEasyConnectOn,
  easyConnectDialCandidates,
  noteEasyConnectDial,
  refreshEasyConnectAddressesSoon,
} from '../machines/easyConnectDial';
import { ADDRESS_HEAD_START_MS, type DialCandidate } from '../machines/easyConnectAddresses';
import { sshProofScope } from '../machines/computerIdentity';
import { noteConnectedThrough, setDuplicateDisconnectHandler } from '../machines/duplicateComputers';
import {
  allHaveOwnKeys,
  applyEasyConnectLinkKey,
  applySpareKey,
} from '../machines/easyConnectLinkKeyState';
import {
  connectionOwes,
  linkBringsFile,
  linkBringsNothing,
  linkOpensTerminal,
  linkProgressAt,
  linkTransferring,
  moveOpenWork,
  noteLinkProgress,
  onLinkProgress,
  TRANSFER_SILENCE_MS,
  waitForLinkProgressOrIdle,
} from './linkActivity';
import { onPairingChanged, pairingEpoch, samePairing } from '../machines/pairingEpoch';
import {
  easyConnectConfig,
  fallbackChoice,
  hasEasyConnectRoute,
  knownEasyConnectOn,
  getActiveRoute,
  setActiveRoute,
  tailscaleOnPhone,
  withRacedTailscaleTimeout,
} from '../machines/easyConnectRoute';
import {
  EASY_CONNECT_HEAD_START_MS,
  routeDialOrder,
  TAILSCALE_HEAD_START_MS,
  triesOtherRoute,
  type MachineRoute,
} from '../machines/routeChoice';
import { logAppEvent } from '../app/appLog';
import { GXSERVER_FORWARD_HOST, knownGxserverPort } from '../chat/rust/serverEndpoint';
import {
  connectionGeneration,
  endConnectionBudget,
  isChannelRefusal,
  reportChannelRefused,
  withProbeChannel,
} from './channelBudget';
import { nativeProbeLane } from './probeLane';
import {
  isSlowOpenFailure,
  offerResetInstead,
  plainShellsOnLink,
  plainShellsOpen,
  STALL_SUSPECT_MS,
  type StallCheckOutcome,
} from './stallWatch';
import { channelSnapshot, terminalsOpen } from './channelPressure';
import {
  clearDialBackoff,
  dialWaitError,
  dialWaitMs,
  noteDialFailure,
  noteDialSuccess,
  tailscaleRests,
  unansweredDialCode,
} from './dialBackoff';
import { noteConnected } from './connectionTrace';
import { GaveWay, RaceLost, startRace, type Race, type RaceEntry } from './dialRace';
import {
  adoptInherited,
  clearEarlySlot,
  dropEarlyConnect,
  dropEarlyConnectOfOtherKey,
  earlyConnectWaits,
  earlyConnectWith,
  forgetEarlyConnect,
  keepEarlyConnect,
  racedConfig,
  READY_CHANNELS,
  usualAttemptBegan,
  type KeptFallback,
} from './earlyConnect';
import {
  endOldConnections,
  type Finish,
  letOldFinish,
  needOldKeys,
  oldConnections,
  whenOldGone,
} from './oldConnection';
import {
  carriesAnswer,
  noteRouteDisturbed,
  noteRouteInUse,
  noteRouteOnlySlow,
  noteRouteSilent,
  printBytes,
  measureLink,
  proveTailscale,
  routeIsOnlySlow,
} from './routeProof';
import { isSignInRefusal, noteAttemptEnded, noteAttemptFailed } from './signInRefusal';
import { checkSpareKey, endSpareKeyCheck } from './spareKeyCheck';
import {
  connectsUnderWay,
  dialInSlot,
  dropUnusedTunnels,
  emptySlot,
  freeTunnelKey,
  keepTunnelForRedial,
  noteNativeSteps,
  noteTunnel,
  noteInheritedTunnel,
  onSharedKeyNeeded,
  openOwnPorts,
  sideDials,
  slotEmptied,
  switchToDial,
  takeBackSharedKey,
  takeTunnelSlot,
  tunnelReached,
  tunnelStands,
  warmTunnel,
  withinDeadline,
  type SlotDial,
  type AcceptedKeys,
  type WarmTunnel,
} from './slotDial';
import { reachedOverTailscale, refuseWhileTailscaleOff, tailscaleOffFor, tailscaleOffNote } from './tailscaleOff';
import { connectionReplaced } from '../netlog/moments';
import { netEvent, netNow, netSpan, type NetAttrs, type NetOutcome, type NetSpan } from '../netlog/netlog';
import { hasNetFeature } from './netFeatures';
import { whereTheAppIs } from '../app/foregroundClock';

type Attempt = {
  promise: Promise<void>;
  reset: boolean;
  verify: boolean;
  dialed: boolean;
  dialedAt: number;
  withinWait: boolean;
  /** The connection in use opens nothing new any more (`stuck` of `ensureConnected`); someone who joins may know it first. */
  stuck: boolean;
  /** Hears that, while this attempt dials. */
  onStuck: (() => void) | null;
  /** Ends what this attempt still dials; a newer one began, or nobody wants it any more. */
  callOff: (why: Error) => void;
};
const attempts = new Map<string, Attempt>();
const revisions = new Map<string, number>();
/** Machines whose SSH connection this JS run has already initiated a dial for (not inherited from before an OTA reload). */
const dialedInThisRun = new Set<string>();

/** True once this JS process has started dialing `machineId` (so a native socket cannot be an inherited pre-reload one). */
export function wasDialedInThisRun(machineId: string): boolean {
  return dialedInThisRun.has(machineId) || earlyConnectWaits(machineId);
}

export function cancelConnectionAttempt(machineId: string): void {
  revisions.set(machineId, (revisions.get(machineId) ?? 0) + 1);
  attempts.get(machineId)?.callOff(new Error('Connection attempt was called off.'));
  attempts.delete(machineId);
  unansweredChecks.delete(machineId);
}

/** How long an attempt has been dialling `machineId` (its tunnel included); null when none is. */
export function diallingForMs(machineId: string): number | null {
  const attempt = attempts.get(machineId);
  return attempt?.dialed === true ? Date.now() - attempt.dialedAt : null;
}

/**
 * Ends the connection a computer has in use, with its Easy Connect tunnel, and says so. Nothing waits for native to have
 * ended it: a new dial takes another slot (slotDial.ts).
 */
function endInUse(machineId: string, event: Parameters<typeof announceConnection>[1]): void {
  unansweredChecks.delete(machineId);
  phoneReplacedAt.set(machineId, Date.now());
  endConnectionBudget(machineId);
  void emptySlot(currentSlot(machineId));
  announceConnection(machineId, event);
}

/** Ends whatever `machineId` has or dials: another computer now, replaced by another entry, or removed by the person. */
export function endConnection(machineId: string): void {
  cancelConnectionAttempt(machineId);
  forgetEarlyConnect(machineId);
  void dropEarlyConnect(machineId);
  endOldConnections(machineId, 'the computer is no longer connected');
  if (slotBusy(currentSlot(machineId))) endInUse(machineId, { state: 'disconnected' });
  dropUnusedTunnels(machineId);
}

/*
 * The phone's shared key was lent to a computer that has its own (slotDial.ts), and another one needs it: two tunnels with
 * one key starve each other. Its next dial, at once, is made with its own key.
 */
onSharedKeyNeeded((machineId, slot) => {
  if (currentSlot(machineId) === slot) endInUse(machineId, { state: 'disconnected' });
  else void emptySlot(slot);
});
whenOthersTunnel(takeBackSharedKey);

/** Easy Connect computers whose tunnel may have died unseen: a dial builds a new one instead of using it again. */
const suspectTunnels = new Set<string>();

/** The network changed or the phone was away: `machineId`'s next dial does not trust the tunnel it still has. */
export function suspectTunnel(machineId: string): void {
  // One that native repairs in place is worth more than a new one.
  if (!hasNetFeature('tunnelRepair')) suspectTunnels.add(machineId);
}

/*
 * CDXC:RemotePairing 2026-11-11 WHY:
 * An entry paired again or given another address is another pairing, maybe another computer: the
 * connect running under the address before is ended with its connection and tunnel, so nothing of
 * the computer before is dialled, reused or saved under the entry (machines/pairingEpoch.ts).
 */
onPairingChanged((machineId) => {
  forgetRemoteEnvironment(machineId);
  clearDialBackoff(machineId, 'paired again');
  endConnection(machineId);
});

setDuplicateDisconnectHandler((staleMachineId) => {
  forgetRemoteEnvironment(staleMachineId);
  endConnection(staleMachineId);
});

/** When the phone last ended a computer's connection itself to dial it again (a Retry, a check, a move back). */
const phoneReplacedAt = new Map<string, number>();

/**
 * Whether the phone ended `machineId`'s connection itself at or after `since`: a read that failed since then was
 * cut off by the phone, not the computer, and is read again (inventory/store.ts).
 */
export function replacedByPhoneSince(machineId: string, since: number): boolean {
  return (phoneReplacedAt.get(machineId) ?? -1) >= since;
}

/** The connection in use answered while a new one was dialled beside it: it stays, and the dial is called off. */
class StillInUse extends Error {}

/** How long native may take to say whether a computer is connected; past it the connection is checked. */
const IS_CONNECTED_WAIT_MS = 1_000;

async function connectedNow(machineId: string): Promise<boolean | 'late'> {
  return withinDeadline(GhostexNative.isConnected(machineId), IS_CONNECTED_WAIT_MS);
}

/**
 * Whether the script or native held up a dial after a change of network. From its beginning: `ms` until native had said
 * whether the old connection is there, `turnMs` until an answered promise went on, `taskMs` until a timer of 0 ms ran
 * (null: not yet). `nativeMs`: that question alone. Only `ms` and `nativeMs` late: native. The others too: the script.
 */
function whoWaited(machineId: string): (askedAt: number) => void {
  const beganAt = Date.now();
  let turnMs: number | null = null;
  let taskMs: number | null = null;
  void Promise.resolve().then(() => (turnMs = Date.now() - beganAt));
  setTimeout(() => (taskMs = Date.now() - beganAt), 0);
  return (askedAt) => {
    const now = Date.now();
    netEvent(machineId, 'dial.asked', { ms: now - beganAt, nativeMs: now - askedAt, turnMs, taskMs });
  };
}

/**
 * CDXC:RemoteMachines 2026-09-14 WHY:
 * Inventory, chat and terminal opens share one connection attempt per computer.
 * Explicit Retry supersedes old work so a hung request cannot hold the recovery path hostage.
 *
 * CDXC:RemoteMachines 2026-12-30 WHY:
 * User: "I see it takes ages to connect and load my session chat ... please make networking as instant as it can get".
 * A connection that might be dead used to be checked for up to 7 s, then ended, and only then was a new one dialled. Now
 * the check gets `checkHeadStartMs`, and after that a new connection is dialled beside the old one, in a slot of its own
 * (slotDial.ts): whichever answers first is used. A slow link that lives answers its check in about three round trips and
 * a new connection takes about twice that, so it keeps its connection. The old one ends when the new one is up, when the
 * check finds it dead, or when the dial that was to replace it failed; a dead one is never left in place, because native
 * goes on calling it connected and no later attempt would dial (2026-09-22).
 * SEE-ALSO: src/remote/dialRace.ts, modules/ghostex-native/src/connectionSlots.ts.
 */
export function ensureConnected(
  machine: MachineConnectionTarget,
  options: {
    verify?: boolean;
    reset?: boolean;
    /** Why the caller asks, for the log line written when this replaces a connection. */
    reason?: string;
    /** The person asked for this: it dials even while the computer waits after unanswered dials (dialBackoff.ts). */
    dialNow?: boolean;
    /**
     * One dial inside that wait, for an upload that would end before it (`posixUpload.ts`). Without an answer the wait
     * goes on as it was, and other callers meanwhile get the wait's answer. Once the wait is cleared while it runs (the
     * app back in front, a terminal opened), they join this dial, as any other one. A network change or Retry calls it
     * off.
     */
    withinWait?: boolean;
    /** With `reset`: only Tailscale is dialled, and the working connection in use stays when that fails (routeMoveBack.ts). */
    moveToTailscale?: boolean;
    /**
     * With `verify`: only a request that has had no answer for this long (ms) asks, so the connection may just be busy
     * (`oldSpeaksUp`).
     */
    suspicion?: number;
    /**
     * With `verify`: it opens nothing new any more, though what runs on it may go on. A new one takes its place as soon as
     * that carried an answer, whatever the old one still brings.
     */
    stuck?: boolean;
    /** With `verify`: the phone has just moved to another network, so an answer may only be late (`oldAnswersBy`). */
    networkChanged?: boolean;
  } = {},
): Promise<void> {
  // A Cloud Box has no SSH: its chat link reaches it through `cloudBoxes/boxLink.ts`.
  // The demo computer has no SSH either: its inventory is bundled on the phone.
  if (isCloudBoxMachineId(machine.id) || isDemoMachine(machine)) return Promise.resolve();
  if (options.reset === true || options.dialNow === true)
    clearDialBackoff(machine.id, options.reason ?? 'asked by the person');
  const existing = attempts.get(machine.id);
  const refused = existing?.withinWait === true ? dialWaitError(machine.id) : null;
  if (existing !== undefined && refused !== null) {
    // Joined to that dial, the reconnect ladder would start its next delay only when it ends, and connect later.
    return GhostexNative.isConnected(machine.id).then((connected) => {
      if (!connected) throw refused;
      return existing.promise;
    });
  }
  if (existing && (!options.reset || existing.reset)) {
    if (options.stuck === true && !existing.stuck) {
      existing.stuck = true;
      existing.onStuck?.();
    }
    return options.verify && !existing.verify && !existing.reset
      ? existing.promise.then(() =>
          // If the in-flight attempt actually dialed a brand new connection, verifying it 1 ms later with `echo` is redundant.
          existing.dialed
            ? undefined
            : ensureConnected(machine, { verify: true, ...(options.reason ? { reason: options.reason } : {}) }),
        )
      : existing.promise;
  }
  existing?.callOff(new Error('Connection attempt was replaced by a newer retry.'));
  const revision = (revisions.get(machine.id) ?? 0) + 1;
  revisions.set(machine.id, revision);
  const epoch = pairingEpoch(machine.id);
  const isCurrent = (): boolean => revisions.get(machine.id) === revision && samePairing(machine.id, epoch);
  const assertCurrent = (): void => {
    if (revisions.get(machine.id) !== revision) {
      throw new Error('Connection attempt was replaced by a newer retry.');
    }
    if (!samePairing(machine.id, epoch)) {
      throw new Error('The computer was paired again while this connection attempt ran.');
    }
  };
  let race: Race<Up> | null = null;
  let callOffStandby: ((why: Error) => void) | null = null;
  const attempt: Attempt = {
    promise: Promise.resolve(),
    reset: options.reset === true,
    verify: options.verify === true,
    dialed: false,
    dialedAt: 0,
    withinWait: options.withinWait === true,
    stuck: options.stuck === true,
    onStuck: null,
    callOff: (why) => {
      race?.cancel(why);
      callOffStandby?.(why);
    },
  };
  // Begun with the dial itself, as before 15.2: a check that was answered is `link.check` and no dial.
  let span: NetSpan | null = null;
  let result: { outcome: NetOutcome; did: string } = { outcome: 'cancelled', did: 'replaced' };
  let keptAfterAll = (): void => undefined;
  let keysFound = (): void => undefined;
  const dialing = (async () => {
    usualAttemptBegan(machine.id);
    const told = options.networkChanged === true ? whoWaited(machine.id) : null;
    const inherited = await adoptInherited(machine.id);
    assertCurrent();
    if (attempt.reset) void dropEarlyConnect(machine.id);
    // A connect made as the script started is taken over by the dial below, even when it is up already.
    const askedAt = Date.now();
    const connected = earlyConnectWaits(machine.id) ? false : await connectedNow(machine.id);
    told?.(askedAt);
    assertCurrent();
    if (options.suspicion !== undefined && Date.now() < (busyLinkUntil.get(machine.id) ?? 0)) {
      result = { outcome: 'ok', did: 'busy' };
      return;
    }
    if (options.networkChanged === true) {
      noteRouteDisturbed(machine.id);
      networkChangedAt.set(machine.id, Date.now());
    }
    const checkedAt = Date.now();
    let inUse = connected !== false;
    let because = options.reason ?? 'reset';
    const ended = (): void => {
      if (!inUse) return;
      inUse = false;
      keptAfterAll = () => undefined;
      logAppEvent(
        `Connection: ${machine.id} ended by the phone (${because}; app ${whereTheAppIs()}). ${channelSnapshot(machine.id)}`,
      );
      endInUse(machine.id, { state: 'disconnected' });
    };
    const keys = await tunnelKeysOf(machine);
    assertCurrent();
    // Only that one: a dial made at the start of the app has its slot too, and gives it back when it isn't taken over.
    if (inherited && machine.transport === 'tailcat') noteInheritedTunnel(machine.id, keys.own);
    const noTunnelKey = (): boolean => freeTunnelKey(machine.id, keys) === null;
    const onEasyConnect = (): boolean => machine.transport === 'tailcat' || getActiveRoute(machine.id) === 'easyConnect';
    let check: Promise<Verdict> | null = null;
    if (inUse && !attempt.reset && !attempt.verify && connected === true) {
      result = { outcome: 'ok', did: 'connected' };
      return;
    }
    await endSpareKeyCheck(machine.id);
    assertCurrent();
    if (inUse && !attempt.reset) {
      // No new one beside it while a terminal opens or a plain shell is open, whose program ends with the connection, nor
      // when the new tunnel would need the key of the one in use: these wait for the check's own answer. An upload waits as
      // well where the old connection can't run on; elsewhere nobody has to wait for an upload whose connection may be dead.
      const noKeyFree = (): boolean => machine.transport === 'tailcat' && noTunnelKey();
      if (noKeyFree()) {
        // On a mere suspicion one that still answers keeps it: the check of the connection in use decides then.
        const spare = options.suspicion !== undefined && options.stuck !== true;
        const holders = endOldConnections(machine.id, 'its Easy Connect key is needed', spare);
        await Promise.all(holders.map((slot) => slotEmptied(slot, OLD_KEY_WAIT_MS)));
        assertCurrent();
      }
      if (options.networkChanged === true && onEasyConnect() && noTunnelKey()) {
        const { ended: holders, stop } = needOldKeys(machine.id);
        keysFound = stop;
        await Promise.all(holders.map((slot) => slotEmptied(slot, OLD_KEY_WAIT_MS)));
        assertCurrent();
      }
      const keyless = noKeyFree();
      const uploads = oldRunsOn() ? linkOpensTerminal(machine.id) : linkBringsNothing(machine.id);
      const waits = uploads || plainShellsOnLink(machine.id) > 0 || keyless;
      check =
        options.stuck === true
          ? // Without a key for a second tunnel the old one has to end first; also for a computer that has two ways, whose
            // other one didn't answer when this one was dialled.
            Promise.resolve<Verdict>(keyless || (onEasyConnect() && noTunnelKey()) ? 'dead' : 'unsure')
          : checkInUse(machine.id, isCurrent, { suspicion: options.suspicion !== undefined, beside: !waits });
      /**
       * CDXC:RemoteMachines 2026-12-31 WHY:
       * On another network, or on any after a time without one, the old connection seldom answers at once: a tunnel does not
       * follow the phone, Tailscale takes a second or two. Its check used to have a head start all the same, so every return
       * of the network cost that much more. The new one is dialled beside it, and called off as soon as the old one answers.
       */
      const headStart = options.networkChanged === true ? 0 : checkHeadStartMs(machine.id);
      let verdict: Verdict | 'late' = headStart === 0 ? 'late' : await withinDeadline(check, headStart);
      assertCurrent();
      if (verdict === 'late' && waits) {
        verdict = await check;
        assertCurrent();
      }
      if (verdict === 'alive' || (verdict === 'unsure' && waits)) {
        result = { outcome: 'ok', did: 'answered' };
        return;
      }
      if (options.stuck !== true) keptAfterAll = noteRouteSilent(machine.id);
      because = `its check ${verdict === 'dead' ? 'failed' : 'was not answered'}${options.reason ? `, asked by ${options.reason}` : ''}`;
      if (verdict === 'dead') {
        check = null;
        ended();
      }
    }
    const oldAnswers = async (): Promise<boolean> => check !== null && (await check) !== 'dead';
    // A computer that did not answer its last dials is not dialled again before its wait ends (dialBackoff.ts).
    const waiting = dialWaitError(machine.id);
    if (waiting !== null && !attempt.withinWait) {
      if (await oldAnswers()) {
        result = { outcome: 'ok', did: 'kept' };
        return;
      }
      assertCurrent();
      ended();
      if (sideDials()) dropUnusedTunnels(machine.id);
      result = { outcome: 'failed', did: 'waits' };
      throw waiting;
    }
    const dialStartedAt = Date.now();
    const dialledFrom = netNow();
    span = netSpan(machine.id, 'dial.attempt', { reset: attempt.reset, verify: attempt.verify, why: options.reason });
    if (!inUse) {
      const old = currentSlot(machine.id);
      if (slotBusy(old) && !earlyConnectWaits(machine.id)) {
        // Its connection dropped. The bridge can use the tunnel under it again, unless it may be what died.
        const hasKey = !keys.own || old === machine.id || (keys.spare && old === spareKeySlot(machine.id));
        const reuse = !attempt.reset && !suspectTunnels.has(machine.id) && hasKey;
        if (reuse) keepTunnelForRedial(old);
        else void emptySlot(old);
      }
    } else if (
      check === null &&
      keys.any &&
      options.moveToTailscale !== true &&
      onEasyConnect() &&
      noTunnelKey()
    ) {
      // The new tunnel needs the key the old one holds.
      ended();
    }
    let watching: (() => void) | null = null;
    let entries: readonly Entry[] = [];
    let raceOver: (() => void) | undefined;
    let tailscaleLeftOut = false;
    try {
      const config = await resolveSshConfig(machine);
      assertCurrent();
      attempt.dialed = true;
      attempt.dialedAt = Date.now();
      dialedInThisRun.add(machine.id);
      if (!inUse && !earlyConnectWaits(machine.id)) announceConnection(machine.id, { state: 'connecting' });
      const plan = await planDial(machine, config, keys, options.moveToTailscale === true, span);
      raceOver = plan.over;
      tailscaleLeftOut = plan.tailscaleLeftOut === true;
      assertCurrent();
      entries = plan.entries;
      const running = startRace(entries, {
        graceMs: PREFERRED_GRACE_MS,
        // A changed host key is a warning the person must see: nothing dials around it.
        isFatal: (error) => !triesOtherRoute((error as { code?: unknown } | null)?.code),
        mayJoin: () => Platform.OS !== 'ios' || hasNetFeature('cancelDial') || connectsUnderWay() < IOS_CONNECTS_AT_ONCE,
      });
      race = running;
      attempt.onStuck = (): void => {
        // The key this dial waits for is held by a connection that is of no use any more.
        if (isCurrent() && race === running && onEasyConnect() && noTunnelKey()) ended();
      };
      if (check !== null && !attempt.stuck) {
        // Whatever still comes back over the old connection proves it alive, the check's answer or anything else.
        watching = onLinkProgress(machine.id, () => running.cancel(new StillInUse()));
        void check.then((verdict) => {
          if (verdict === 'alive') running.cancel(new StillInUse());
          else if (verdict === 'dead' && isCurrent() && race === running) ended();
        });
      }
      const { value: up } = await running.outcome.finally(() => raceOver?.());
      try {
        assertCurrent();
      } catch (error) {
        // It came up after the attempt was replaced or the entry paired again (pairingEpoch.ts).
        up.dial.end();
        throw error;
      }
      race = null;
      watching?.();
      // Beside the last check of the old one, so that nothing waits for them.
      const ports =
        inUse && sideDials() && oldRunsOn()
          ? openOwnPorts(up.dial.slot, knownGxserverPort(machine.id), GXSERVER_FORWARD_HOST)
          : Promise.resolve([]);
      const mayBeBusy =
        options.suspicion !== undefined || connectionOwes(currentSlot(machine.id)) || plainShellsOnLink(machine.id) > 0;
      // Where the old one runs on under the new one's id, its late answer still counts, so only an open terminal, which
      // the change would end, is worth the wait. So it is where Easy Connect was ready before Tailscale has followed.
      const answersBy =
        options.networkChanged === true &&
        reachedOverTailscale(machine) &&
        (terminalsOpen(machine.id) > 0 || (up.route === 'tailscale' && !hasNetFeature('keepOld')))
          ? oldAnswersBy(checkedAt)
          : 0;
      // Which way the old one goes isn't known after a restart of the script.
      const sameWay = !hasEasyConnectRoute(machine) || getActiveRoute(machine.id) === up.route;
      if (inUse && check !== null) {
        const silentSince = checkedAt - (options.suspicion ?? 0);
        const old = await oldSpeaksUp(
          machine.id,
          up.dial.slot,
          silentSince,
          check,
          (callOff) => (callOffStandby = callOff),
          {
            mayBeBusy,
            answersBy,
            sameWay,
            stuck: attempt.stuck,
            moved: options.networkChanged === true,
            otherWay: entries.some(({ route }) => route !== up.route),
          },
        ).catch((error: unknown) => {
          up.dial.end();
          throw error;
        });
        callOffStandby = null;
        if (old || !isCurrent()) up.dial.end();
        assertCurrent();
        if (old) {
          if (mayBeBusy) busyLinkUntil.set(machine.id, Date.now() + BUSY_LINK_MS);
          logAppEvent(
            `Connection: ${machine.id} answered after ${Date.now() - checkedAt}ms, only ${mayBeBusy ? 'busy' : 'late'}; kept`,
          );
          result = { outcome: 'ok', did: mayBeBusy ? 'busy' : 'kept' };
          return;
        }
        // Its end was held back like everything native says of a slot not in use yet.
        const stillUp = await isUp(up.dial.slot);
        if (!stillUp || !isCurrent()) up.dial.end();
        assertCurrent();
        if (!stillUp) {
          throw Object.assign(new Error('The new connection ended before it was used.'), { code: 'E_NOT_CONNECTED' });
        }
      }
      if (inUse) {
        logAppEvent(
          `Connection: ${machine.id} replaced by the phone (${because}; app ${whereTheAppIs()}). ${channelSnapshot(machine.id)}`,
        );
        connectionReplaced(machine.id, dialledFrom, options.reason);
      }
      const wasTailscale = getActiveRoute(machine.id) === 'tailscale';
      const takeBack = keptAfterAll;
      const onlySlow = (): void => {
        takeBack();
        if (wasTailscale && up.route !== 'tailscale') noteRouteOnlySlow(machine.id);
      };
      const { stuck } = attempt;
      await putInUse(machine, up, inUse, assertCurrent, onlySlow, { proven: mayBeBusy || stuck, stuck, sameWay }, ports);
      keptAfterAll = () => undefined;
      plan.won(up);
      result = { outcome: 'ok', did: up.route };
    } catch (failure) {
      race = null;
      raceOver?.();
      watching?.();
      if (failure instanceof StillInUse) {
        logAppEvent(`Connection: ${machine.id} answered after ${Date.now() - dialStartedAt}ms beside a new dial; kept`);
        result = { outcome: 'ok', did: 'kept' };
        return;
      }
      if (!isCurrent()) throw failure;
      if (inUse && options.moveToTailscale !== true && (await oldAnswers())) {
        result = { outcome: 'ok', did: 'kept' };
        return;
      }
      assertCurrent();
      const error = failureOf(machine.id, failure, entries);
      result = { outcome: unansweredDialCode(error) === 'E_TIMEOUT' ? 'timeout' : 'failed', did: codeOf(error) };
      // The Easy Connect link works meanwhile, and goes on.
      if (inUse && options.moveToTailscale === true) throw error;
      // Refused before it dialled (Tailscale is off): the connect made at the start is not left running.
      void dropEarlyConnect(machine.id);
      if (hasEasyConnectRoute(machine)) setActiveRoute(machine.id, null);
      const code = unansweredDialCode(error);
      noteAttemptFailed(machine.id, error);
      noteAttemptEnded(machine.id);
      const unnoticed = attempt.withinWait && dialWaitMs(machine.id) > 0;
      if (code !== null && !unnoticed) {
        noteDialFailure(
          machine.id,
          code,
          error instanceof Error ? error.message : String(error),
          tailscaleOffNote(machine),
          Date.now() - dialStartedAt,
          Date.now(),
          {
            tailscaleLeftOut,
            onlyTailscale:
              Platform.OS === 'ios' && reachedOverTailscale(machine) && entries.every(({ route }) => route === 'tailscale'),
          },
        );
      }
      const said = { state: 'failed', errorCode: codeOf(error) as GhostexErrorCode } as const;
      if (inUse) {
        keptAfterAll = () => undefined;
        endInUse(machine.id, said);
      } else announceConnection(machine.id, said);
      throw error;
    }
    // A connect made at the start that this attempt did not use, such as the other route's.
    void dropEarlyConnect(machine.id);
    noteDialSuccess(machine.id);
    unansweredChecks.delete(machine.id);
    noteConnected(machine, Date.now() - dialStartedAt);
  })().finally(() => {
    keptAfterAll();
    keysFound();
  });
  const promise = withAttemptDeadline(machine.id, revision, dialing);
  attempt.promise = promise;
  attempts.set(machine.id, attempt);
  const clear = (): void => {
    span?.end(result.outcome, { did: result.did });
    if (attempts.get(machine.id) !== attempt) return;
    attempts.delete(machine.id);
    // With Easy Connect only, the next dial goes over the tunnel there is; after a restart of the script the route of the
    // connection in use isn't known.
    const route = getActiveRoute(machine.id);
    const unknown = route === null && result.outcome === 'ok';
    const tunnelUsed = machine.transport === 'tailcat' || route === 'easyConnect' || unknown;
    if (tunnelUsed && sideDials()) return;
    // A connection that runs on beside the new one may go through that tunnel.
    whenOldGone(machine.id, () => {
      if (sideDials() && (attempts.has(machine.id) || getActiveRoute(machine.id) === 'easyConnect')) return;
      dropUnusedTunnels(machine.id);
    });
  };
  void promise.then(clear, clear);
  return promise;
}

function codeOf(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : 'error';
}

/** Makes `up` the computer's connection, in place of the one it had. */
async function putInUse(
  machine: MachineConnectionTarget,
  up: Up,
  replaces: boolean,
  assertCurrent: () => void,
  /** The one before was only slow: an answer still came over it. */
  onlySlow: () => void,
  /** How the one before finishes (`letOldFinish`). */
  finish: Finish,
  /** The ports `up` opened itself. */
  ports: Promise<readonly OwnPort[]>,
): Promise<void> {
  // The slot of the connection that ends now, or runs on.
  let old = currentSlot(machine.id);
  if (sideDials() && up.dial.slot !== machine.id) {
    const dialled = up.dial.slot;
    const runsOn = replaces && oldRunsOn();
    try {
      // The connect made at the start for the route that lost has that id: ended later, it would take this one with it.
      if (!replaces) await clearEarlySlot(machine.id);
      await switchToDial(machine.id, dialled, runsOn, runsOn ? await ports : []);
    } catch (error) {
      up.dial.end();
      throw error;
    }
    if (runsOn) {
      moveOpenWork(machine.id, machine.id, dialled);
      old = dialled;
    }
    try {
      assertCurrent();
    } catch (error) {
      if (runsOn) void emptySlot(dialled);
      // It took the old one's place while a newer attempt began or the computer was removed.
      endInUse(machine.id, { state: 'disconnected' });
      throw error;
    }
    up = { ...up, dial: { ...up.dial, slot: machine.id } };
  }
  if (replaces) {
    phoneReplacedAt.set(machine.id, Date.now());
    endConnectionBudget(machine.id);
  }
  suspectTunnels.delete(machine.id);
  setCurrentSlot(machine.id, up.dial.slot);
  releaseSlot(up.dial.slot);
  if (hasEasyConnectRoute(machine)) {
    setActiveRoute(machine.id, up.route);
    noteRouteInUse(machine.id, up.route);
  }
  // Its terminals and what is opened from now on belong to the new one, so everyone hears that the old one ended first. It
  // runs on for what it still owes (oldConnection.ts); a chat sends the rest again at once (`replacedByPhoneSince`,
  // chat/rust/machine-link.ts).
  const left = old !== up.dial.slot && slotBusy(old);
  const heard = left && replaces ? letOldFinish(machine.id, old, () => void emptySlot(old), onlySlow, finish) : null;
  if (replaces) announceConnection(machine.id, { state: 'disconnected' });
  announceConnection(machine.id, { state: 'connected' });
  if (heard !== null) heard();
  else if (left) void emptySlot(old);
}

/** Whether the connection before the one in use can run on beside it: a build that dials beside it may end it instead. */
function oldRunsOn(): boolean {
  return !sideDials() || hasNetFeature('keepOld');
}

/** How long a dial waits for the key of a connection that ran on beside the one in use. */
const OLD_KEY_WAIT_MS = 1_000;

/** Until when a computer's link counts as busy: its unanswered requests are left to the stall watch's longer wait. */
const busyLinkUntil = new Map<string, number>();
const BUSY_LINK_MS = 15_000;

/** How many times what `measureLink` fetches a loading chat may be. */
const LARGEST_ANSWER_PARTS = 4;
/** The same for a file: 8 MB. */
const LARGEST_FILE_PARTS = 64;
/** What the computer may need to put a large answer together before its first byte leaves. */
const ANSWER_READY_MS = 500;
/** Where the phone sees the bytes come in (`linkPing`): this long without one, and without a round trip, is no slow link. */
const NO_BYTES_MS = 2_000;

/**
 * Whether the connection in use, which says nothing while something large may be on its way, answers after all. A new one
 * is ready in `slot` meanwhile, and used at once when this comes back false.
 *
 * CDXC:RemoteMachines 2026-12-31 WHY:
 * On a slow link a chat's snapshot or a large list keeps everything behind it waiting for many seconds, the check too, and
 * older app builds can't see that bytes still come in. Taking that silence for a dead connection threw the answer away and
 * asked for it again, in a loop (2026-11-10 in linkActivity.ts, #1924), so a check used to wait 15 s for such a transfer,
 * and someone who came back on a dead connection and opened a chat waited with it. Now the ready connection fetches
 * 128 KB (`measureLink`) over the same link: a living one would have delivered something in the time four times that takes. How
 * fast the new one connected says nothing, because a router can let a small new connection past a large transfer.
 * App builds that see the bytes come in need no measurement.
 */
async function oldSpeaksUp(
  machineId: string,
  slot: string,
  since: number,
  check: Promise<Verdict>,
  callOff: (end: (why: Error) => void) => void,
  {
    mayBeBusy,
    answersBy,
    sameWay,
    stuck,
    moved,
    otherWay,
  }: { mayBeBusy: boolean; answersBy: number; sameWay: boolean; stuck: boolean; moved: boolean; otherWay: boolean },
): Promise<boolean> {
  if (stuck) {
    await carriesAnswer(machineId, slotId(slot), otherWay);
    return false;
  }
  if (linkProgressAt(machineId) > since) return true;
  let stop: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<boolean>((resolve, reject) => {
      callOff(() => resolve(false));
      stop = onLinkProgress(machineId, () => resolve(true));
      void check.then((verdict) => {
        if (verdict !== 'unsure') resolve(verdict === 'alive');
      });
      const lastChance = async (): Promise<number> => {
        // Nothing is on its way over the old one, which stays until the new one has carried an answer (`letOldFinish`).
        if (!mayBeBusy) return answersBy;
        // An upload or a plain terminal that began meanwhile: the old one gets the whole wait.
        if (linkBringsNothing(machineId) || plainShellsOnLink(machineId) > 0) {
          await carriesAnswer(machineId, slotId(slot), otherWay);
          return since + TRANSFER_SILENCE_MS;
        }
        // On another network the old one is most likely dead, or comes back a second later than the new one is there. What
        // waits on it is small, and its answers still count when they come (`letOldFinish`): nobody waits for them here.
        if (moved && oldRunsOn() && !linkTransferring(machineId)) {
          await carriesAnswer(machineId, slotId(slot), otherWay);
          return sameWay || !routeIsOnlySlow(machineId) ? 0 : since + TRANSFER_SILENCE_MS;
        }
        if (hasNetFeature('linkPing')) {
          await carriesAnswer(machineId, slotId(slot), otherWay);
          const stats = await GhostexNative.linkStats?.(machineId).catch(() => null);
          return (stats ? Date.now() - stats.silentMs : since) + NO_BYTES_MS;
        }
        // Easy Connect can be fast where Tailscale is slow, and the other way round: measuring one says nothing about both.
        // The old one's answers still count when they come (`letOldFinish`), so nobody has to wait for them here.
        if (!sameWay) {
          await carriesAnswer(machineId, slotId(slot), otherWay);
          return oldRunsOn() && !routeIsOnlySlow(machineId) ? 0 : since + TRANSFER_SILENCE_MS;
        }
        const ms = await measureLink(slot);
        // The new one is gone already: nothing to wait with.
        if (ms === null && !(await isUp(slot))) return 0;
        const longest = ms === null
            ? Number.POSITIVE_INFINITY
            : ms * (linkBringsFile(machineId) ? LARGEST_FILE_PARTS : LARGEST_ANSWER_PARTS) + ANSWER_READY_MS;
        // A file longer than that keeps every further connection as silent: each one gets twice the time of the one before.
        const most = TRANSFER_SILENCE_MS * (linkBringsFile(machineId) ? 2 ** oldConnections(machineId) : 1);
        return since + Math.min(most, longest);
      };
      void lastChance().then((until) => {
        timer = setTimeout(() => resolve(false), Math.max(0, Math.max(until, answersBy) - Date.now()));
      }, reject);
    });
  } finally {
    stop?.();
    clearTimeout(timer);
  }
}

/**
 * The longest gap between two sends that is waited for, and what the answer then needs: generous, as an open terminal is
 * lost without it and the new connection was dialled right at the change.
 */
const LONGEST_RESEND_GAP_MS = 3_000;
const RESENT_ANSWER_MS = 800;

/**
 * Until when the connection in use may still answer what was asked at `askedAt`, now that a new one got through.
 *
 * CDXC:RemoteMachines 2026-12-31 WHY:
 * Tailscale needs about a second to follow the phone to another network, and then every connection through it goes on.
 * TCP sends again what was lost in between after gaps that double, so a new connection can be ready up to a second or two
 * before the old one's answer. The next send comes at the latest when as much time has passed again as until now.
 */
function oldAnswersBy(askedAt: number): number {
  const now = Date.now();
  return now + Math.min(now - askedAt, LONGEST_RESEND_GAP_MS) + RESENT_ANSWER_MS;
}

/** Whether the connection in `slot` is there; a build that can't say is taken to have it. */
function isUp(slot: string): Promise<boolean> {
  return GhostexNative.isConnected(slotId(slot)).catch(() => true);
}

type Verdict = 'alive' | 'dead' | 'unsure';

/** How long the last answered check of each computer took: a slow link's next one gets as long. */
const lastCheckMs = new Map<string, number>();
const CHECK_HEAD_START_MS = 150;
const MAX_CHECK_HEAD_START_MS = 1_000;

/** How long a check of the connection in use runs before a new one is dialled beside it. */
function checkHeadStartMs(machineId: string): number {
  return Math.min(MAX_CHECK_HEAD_START_MS, Math.max(CHECK_HEAD_START_MS, (lastCheckMs.get(machineId) ?? 0) * 1.5));
}

/** Checks the connection in use once. `unsure`: nothing says it is dead, so it stays unless a new one gets through first. */
async function checkInUse(
  machineId: string,
  isCurrent: () => boolean,
  { suspicion, beside }: { suspicion: boolean; beside: boolean },
): Promise<Verdict> {
  const startedAt = Date.now();
  const ask = hasNetFeature('linkPing') ? pingProbe : echoProbe;
  const step = netSpan(machineId, 'link.check');
  const checked = await probeConnection(machineId, startedAt, PROBE_TIMEOUT_MS, ask, beside);
  step.end('ok', { answer: String(checked) });
  // A late check of an attempt that was replaced meanwhile says nothing about the current connection.
  if (!isCurrent()) return 'unsure';
  const probe = judgeUnanswered(machineId, checked);
  logAppEvent(`Connection: ${machineId} check ${probe} in ${Date.now() - startedAt}ms`);
  if (checked === 'answered') lastCheckMs.set(machineId, Date.now() - startedAt);
  // Out of channels is a working connection: replacing it would only end what runs on it
  // (CDXC:RemoteMachines 2026-11-13 in src/remote/channelBudget.ts).
  if (probe === 'answered' || probe === 'capacity') return 'alive';
  // With a new connection dialled beside it, that one's say decides (`oldSpeaksUp`).
  if (probe === 'busy' || probe === 'unknown') return linkTransferring(machineId) && !beside ? 'alive' : 'unsure';
  /**
   * CDXC:RemoteMachines 2026-11-13 WHY:
   * The check's echo has its own lane now (src/remote/stallWatch.ts), so a stuck iPhone connection reaches
   * `stalled` here where it used to come back `busy` and be kept. Replacing it ends every plain shell's program,
   * so an automatic check (resume, network change, a failed read) follows the stall watch's rule: with a plain
   * shell open the connection is kept and the computer's Reset connection button shows. That holds for Easy
   * Connect too: it runs the same libssh2 session, and an echo that timed out does not prove its tunnel died. A
   * check that failed outright (`failed`: the socket is gone) still replaces it, and the user's Retry or Reset
   * (`reset: true`) never gets here and still replaces it.
   */
  const shells = plainShellsOpen(machineId);
  if (probe === 'stalled' && shells > 0) {
    offerResetInstead(machineId, `check ${probe}; ${shells} plain terminals open would end`);
    return 'alive';
  }
  // An echo without an answer looks the same on a dead link and on a busy one. Where only an unanswered request asked,
  // the new connection beside it decides (`oldSpeaksUp`), and the stall watch's longer wait where there is none.
  if (probe === 'stalled' && suspicion) return 'unsure';
  // The tunnel under a connection that stalled is not used again: the bridge would spend up to 4 s finding that it is
  // dead before it built a new one (#490). One whose socket closed at once leaves its tunnel standing.
  if (probe === 'stalled') suspectTunnel(machineId);
  return 'dead';
}

/** Checks in a row that got no answer (`busy`, `unknown`) over at least this long count as a stalled connection. */
const UNANSWERED_CHECKS_TO_STALL = 3;
const UNANSWERED_SPAN_MS = 60_000;
/** A check this long after the run's last one starts a new run: checks far apart say nothing about one stall. */
const UNANSWERED_GAP_MS = 90_000;
const unansweredChecks = new Map<string, { checks: number; since: number; last: number }>();

/**
 * `outcome`, or `stalled` when it ends a run of checks that got no answer for a minute.
 *
 * CDXC:RemoteMachines 2026-12-04 WHY:
 * `busy` and `unknown` keep the connection, which is right for one check: another check holds the probe lane, or a
 * transfer is under way. But the lane is given back only when its native echo ends, so an echo that never ends made
 * every later check `busy` and kept a dead connection until the app was force-quit (issue #1163). Three such checks
 * over a minute, each within `UNANSWERED_GAP_MS` of the one before, with no transfer running, are treated as the
 * stall they are; an answer, any other outcome, a long gap, or the connection being called off or ended starts the
 * count again.
 */
function judgeUnanswered(machineId: string, outcome: ProbeOutcome): ProbeOutcome {
  if (outcome !== 'busy' && outcome !== 'unknown') {
    unansweredChecks.delete(machineId);
    return outcome;
  }
  if (linkTransferring(machineId)) return outcome;
  const now = Date.now();
  const earlier = unansweredChecks.get(machineId);
  const run =
    earlier !== undefined && now - earlier.last <= UNANSWERED_GAP_MS ? earlier : { checks: 0, since: now, last: now };
  run.checks += 1;
  run.last = now;
  unansweredChecks.set(machineId, run);
  if (run.checks < UNANSWERED_CHECKS_TO_STALL || now - run.since < UNANSWERED_SPAN_MS) return outcome;
  unansweredChecks.delete(machineId);
  logAppEvent(
    `Connection: ${machineId} ${run.checks} checks in ${Math.round((now - run.since) / 1000)} s got no answer (last ${outcome}); counted as stalled`,
  );
  return 'stalled';
}

/** The longest one connection attempt may take, past the slowest dial that still ends by itself. */
const ATTEMPT_DEADLINE_MS = 150_000;

/**
 * `dialing`, or an `E_TIMEOUT` failure once it has run `ATTEMPT_DEADLINE_MS` while still the computer's attempt.
 *
 * CDXC:RemoteMachines 2026-12-30 WHY:
 * Every chat request, picture upload, retry and return to the app joins the computer's one attempt
 * (`ensureConnected`), and only a Reset replaced it. A native call that never answered (a connect, a disconnect or
 * an `isConnected` with no deadline of its own) left that attempt pending for good: "Reconnecting…" stayed, pictures
 * spun, and only a force-quit started over (issue #1163). Past the deadline the attempt is called off: its revision
 * moves on, so nothing it still does is kept, its dials are ended and so is the connection the computer had. Nothing
 * waits for those native calls to answer (2026-12-04 had to, up to 20 s, while a computer had a single native id): the
 * next dial takes another slot, and a slot whose calls hang is not used again until they end (slotDial.ts).
 */
function withAttemptDeadline(machineId: string, revision: number, dialing: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const timedOut = Object.assign(new Error(`${machineNameById(machineId)} did not connect in time.`), {
        code: 'E_TIMEOUT',
      });
      // A newer attempt already replaced this one: only the callers still waiting on it are let go.
      if (revisions.get(machineId) === revision) {
        logAppEvent(
          `Connection: ${machineId} attempt not finished after ${ATTEMPT_DEADLINE_MS / 1000} s (app ${whereTheAppIs()}); called off so the next try dials again`,
        );
        cancelConnectionAttempt(machineId);
        if (slotBusy(currentSlot(machineId))) endInUse(machineId, { state: 'disconnected' });
      }
      reject(timedOut);
    }, ATTEMPT_DEADLINE_MS);
  });
  // What the attempt still ends with after its deadline is nobody's answer any more.
  dialing.catch(() => undefined);
  return Promise.race([dialing, late]).finally(() => clearTimeout(timer));
}

/** A connection that came up, not in use yet. */
type Up = { dial: SlotDial; route: MachineRoute; config: SshConfig; candidate: DialCandidate | null; index: number };
type Entry = RaceEntry<Up> & { route: MachineRoute };
type Plan = {
  /** The ways to the computer, best first (dialRace.ts). */
  entries: Entry[];
  /** Tailscale is not among them: it has its own wait (`tailscaleRests`). */
  tailscaleLeftOut?: boolean;
  /** What follows once one of them is in use. */
  won(up: Up): void;
  /** The race ended, whichever way: what was only made ready for it goes. */
  over?(): void;
};

/** How long a computer's second route waits for its first one, which connects a moment later. */
const PREFERRED_GRACE_MS = 100;
/**
 * The iPhone's connect holds a thread of a pool as small as its number of cores until it ends, and every connection's
 * own work runs on that pool too: with more dials at once, computers that are off would hold up the ones that answer.
 * App builds that can call a dial off (`cancelDial`) don't need this.
 */
const IOS_CONNECTS_AT_ONCE = 3;
/**
 * Without a free key the address before it is called off, so it gets this long to answer, about ten round trips over a
 * slow link, and twice that each time round.
 */
const ADDRESS_TURN_MS = 2_500;
const MAX_ADDRESS_TURN_MS = 20_000;
/** An address whose tunnel has reached the computer has only the sign-in left: the next one waits this long for it. */
const REACHED_ADDRESS_TURN_MS = 4_000;
/** How long a dial waits for the slot that has the computer's own key when that is just being ended. */
const OWN_SLOT_WAIT_MS = 300;
const SLOT_WAIT_MS = 30_000;
/**
 * A computer with both routes gets its Easy Connect tunnel ready once Tailscale has not connected for this long, while
 * Tailscale's head start goes on: nothing signs in over it, and it is ended when Tailscale connects.
 */
const WARM_TUNNEL_AFTER_MS = 500;

/** Which Easy Connect keys `machine` can use (slotDial.ts). `any` is false for a computer that never uses a tunnel. */
type TunnelKeys = AcceptedKeys & { any: boolean };

async function tunnelKeysOf(machine: MachineConnectionTarget): Promise<TunnelKeys> {
  if (machine.transport !== 'tailcat' && !hasEasyConnectRoute(machine)) {
    return { any: false, own: false, spare: false, sharedIdle: false };
  }
  const others = enabledMachines(useMachinesStore.getState()).filter(
    (other) => other.id !== machine.id && (other.transport === 'tailcat' || hasEasyConnectRoute(other)),
  );
  // A cloud box is reached with the phone's shared key, outside of this file (cloudBoxes/boxLink.ts).
  const boxes = enabledMachines(useMachinesStore.getState()).some(({ id }) => isCloudBoxMachineId(id));
  // This computer's own key once it accepted one, the phone's shared key otherwise (easyConnectLinkKeyState.ts).
  const [own, sharedIdle] = await Promise.all([
    applyEasyConnectLinkKey(machine.id),
    allHaveOwnKeys(others.map(({ id }) => id)),
  ]);
  // One added over SSH accepted only the key of its own (`easyConnectKeys` in machines/sshPairing.ts), so a tunnel with
  // the shared one is never answered there; one paired through Easy Connect accepts both.
  const takesShared = machine.transport === 'tailcat';
  // One tunnel is enough where the app build dials beside a connection itself.
  const spare = !takesShared && own && !sideDials() && (await applySpareKey(machine.id));
  return { any: true, own, spare, sharedIdle: takesShared && sharedIdle && !boxes };
}

/** Whether Easy Connect may be used for a Tailscale or SSH computer: the person said yes and the computer says it is on. */
async function easyConnectAllowed(machine: MachineConnectionTarget): Promise<boolean> {
  if (!hasEasyConnectRoute(machine)) return false;
  const [choice, on] = await Promise.all([fallbackChoice(machine.id), knownEasyConnectOn(machine.id)]);
  return choice === 'yes' && on === true;
}

/**
 * The ways to reach `machine` now.
 *
 * A Tailscale or SSH computer that also has Easy Connect gets both: Tailscale first, and Easy Connect beside it once
 * Tailscale's head start is over, or Easy Connect first when Tailscale is off on this phone (routeChoice.ts,
 * CDXC:RemotePairing 2026-11-13). Easy Connect takes part only where the person chose to fall back to it and the
 * computer said its switch is on; otherwise only the route the person set up is dialled, with its full time.
 */
async function planDial(
  machine: MachineConnectionTarget,
  config: SshConfig,
  keys: TunnelKeys,
  onlyTailscale: boolean,
  parent: NetSpan,
): Promise<Plan> {
  const epoch = pairingEpoch(machine.id);
  if (machine.transport === 'tailcat') {
    const [pairedAddress, candidates] = await Promise.all([
      getTailcatToken(machine.id),
      easyConnectDialCandidates(machine.id),
    ]);
    return {
      entries: tunnelEntries(machine, config, candidates, keys, 0, parent),
      won: (up) => {
        if (up.candidate !== null) {
          keepForNextStart(machine.id, up.config, { ownKey: keys.own, tailscale: false, ...relayFirst(candidates, up) });
        }
        // What a connect proves counts for the pairing it began under: here the paired address (machines/provenComputer.ts).
        noteReached(machine.id, pairedAddress, up);
        refreshEasyConnectAddressesSoon(machine, { epoch, pairedAddress });
      },
    };
  }
  const tailscale = reachedOverTailscale(machine);
  const wonDirectly = (up: Up): void => {
    keepForNextStart(machine.id, up.config, { ownKey: false, tailscale });
    if (hasEasyConnectRoute(machine)) afterSecondRoute(machine, epoch);
  };
  const second = onlyTailscale || !(await easyConnectAllowed(machine)) ? null : await secondRoute(machine, config);
  if (second === null) {
    // A Tailscale computer is not dialled while Tailscale is off on this phone (tailscaleOff.ts).
    await refuseWhileTailscaleOff(machine);
    return { entries: [directEntry(machine, config, () => 0, false, parent, onlyTailscale)], won: wonDirectly };
  }
  // Tailscale was asked a moment ago and did not answer.
  const tailscaleLeftOut = tailscale && tailscaleRests(machine.id);
  const order = tailscaleLeftOut ? (['easyConnect'] as const) : routeDialOrder(await tailscaleOnPhone());
  const directConfig = withRacedTailscaleTimeout(config);
  // A connect made as the script started has used part of the head start already.
  const early = earlyConnectWith(machine.id, directConfig);
  const headStartMs = Math.max(0, TAILSCALE_HEAD_START_MS - (early === null ? 0 : Date.now() - early.startedAt));
  const tailscaleFirst = order[0] === 'tailscale';
  const direct = directEntry(
    machine,
    directConfig,
    tailscaleFirst ? () => 0 : () => EASY_CONNECT_HEAD_START_MS,
    tailscaleFirst,
    parent,
    true,
  );
  const warm =
    tailscaleFirst && headStartMs > WARM_TUNNEL_AFTER_MS && earlyConnectWith(machine.id, second.first) === null
      ? warmTunnel(machine.id, second.first, WARM_TUNNEL_AFTER_MS, () =>
          takeTunnelSlot(machine.id, keys),
        )
      : null;
  const tunnels = tunnelEntries(
    machine,
    second.config,
    second.candidates,
    keys,
    tailscaleFirst ? headStartMs : 0,
    parent,
    warm,
  );
  const entries = tailscaleFirst
    ? [direct, ...tunnels]
    : // Off on this phone, Tailscale would only run out its time; an address on the same network still can answer.
      [...tunnels, ...(tailscaleLeftOut || (await tailscaleOffFor(machine)) ? [] : [direct])];
  return {
    entries,
    tailscaleLeftOut,
    over: () => warm?.end(),
    won: (up) => {
      const { privateKey: _key, password: _password, passphrase: _passphrase, tailcatToken: _token, ...fallback } = second.config;
      const kept: KeptFallback = { config: fallback, ownKey: keys.own, afterMs: TAILSCALE_HEAD_START_MS };
      keepForNextStart(machine.id, directConfig, {
        ownKey: false,
        tailscale,
        fallback: kept,
        ...relayFirst(second.candidates, up),
      });
      if (up.route === 'easyConnect') noteReached(machine.id, sshProofScope(machine), up);
      afterSecondRoute(machine, epoch);
    },
  };
}

/** The Easy Connect route of a computer that is set up over Tailscale or SSH; null without its key or an address. */
async function secondRoute(
  machine: MachineConnectionTarget,
  config: SshConfig,
): Promise<{ config: SshConfig; first: SshConfig; candidates: DialCandidate[] } | null> {
  const [routeConfig, candidates] = await Promise.all([
    easyConnectConfig(machine, config),
    easyConnectDialCandidates(machine.id),
  ]);
  const [best] = candidates;
  if (routeConfig === null || best === undefined) return null;
  return { config: routeConfig, first: { ...routeConfig, tailcatToken: best.address }, candidates };
}

/** The relay the next start dials first, while the address that goes first otherwise is held back for having failed. */
function relayFirst(
  candidates: readonly DialCandidate[],
  { candidate }: Up,
): { relayFirst?: { relay: string; until: number } } {
  const until = candidates[0] === undefined ? null : addressHeldUntil(candidates[0].address);
  if (until === null || candidate === null || candidate.address === candidates[0]!.address) return {};
  return { relayFirst: { relay: candidate.relay, until } };
}

/** A computer turned off while it was being dialled is not dialled by the next start either. */
function keepForNextStart(
  machineId: string,
  config: SshConfig,
  options: Parameters<typeof keepEarlyConnect>[2],
): void {
  if (enabledMachines(useMachinesStore.getState()).some(({ id }) => id === machineId)) {
    keepEarlyConnect(machineId, config, options);
  }
}

/** Waits after a connect before asking whether Easy Connect is on there, so the connect's own work goes first. */
const EASY_CONNECT_CHECK_DELAY_MS = 3_000;

function afterSecondRoute(machine: MachineConnectionTarget, epoch: number): void {
  refreshEasyConnectAddressesSoon(machine, { epoch, pairedAddress: null, secondRoute: true });
  // Whether Easy Connect is still on there, so a computer that turned it off is not dialled
  // through it next time (CDXC:RemotePairing 2026-11-13 in machines/routeChoice.ts).
  setTimeout(() => {
    // Paired again or edited meanwhile: the answer would be another computer's.
    if (samePairing(machine.id, epoch)) void checkEasyConnectOn(machine);
  }, EASY_CONNECT_CHECK_DELAY_MS);
}

/** This record reached the computer behind this address: an older record of the same computer stops now. */
function noteReached(machineId: string, provenBy: string | null, up: Up): void {
  if (up.candidate !== null) noteConnectedThrough(machineId, provenBy, up.candidate.address, endConnection);
}

/** When the network last changed under a computer's connection. */
const networkChangedAt = new Map<string, number>();
/** Dials begun this long after a change of network ask again and again. */
const FRESH_REQUESTS_MS = 5_000;
const ASK_AGAIN_MS = 500;

/**
 * `config` that sends a fresh TCP request every `ASK_AGAIN_MS` until one gets through, where the app build can.
 *
 * CDXC:RemoteMachines 2026-12-31 WHY:
 * Tailscale follows the phone to another network only after a second or two. Every request before that is lost, and the
 * system repeats a lost one after 1 s and then, on many phones, only after 3 and 7 s: the way was there again long before
 * the phone asked. The iPhone keeps its own pace over Tailscale, where requests in quick succession stall it.
 */
function withFreshRequests(machine: MachineConnectionTarget, config: SshConfig): SshConfig {
  if (!hasNetFeature('askAgain')) return config;
  const changedAt = networkChangedAt.get(machine.id);
  if (changedAt === undefined || Date.now() - changedAt > FRESH_REQUESTS_MS) return config;
  // Through a tunnel the request goes only to the phone itself.
  if (config.tailcatToken !== undefined) return config;
  if (Platform.OS === 'ios' && reachedOverTailscale(machine)) return config;
  return { ...config, askAgainMs: ASK_AGAIN_MS };
}

/** `config` that also opens the port the chat uses, when it is known and the app build can do both at once. */
function withKnownForward(machineId: string, config: SshConfig): SshConfig {
  const port = hasNetFeature('openForward') ? knownGxserverPort(machineId) : null;
  if (port === null) return config;
  return { ...config, openForwards: [{ port, host: GXSERVER_FORWARD_HOST, channels: READY_CHANNELS }] };
}

function calledOff(): Error {
  return Object.assign(new Error('Another way to the computer was used.'), { code: 'E_CANCELLED' });
}

/** One way to dial: takes a slot, dials there, and says in the log what came of it. */
function entryOf(
  machine: MachineConnectionTarget,
  route: MachineRoute,
  parent: NetSpan,
  way: Pick<Entry, 'gapMs' | 'alone' | 'lane' | 'preferred'> & {
    index: number;
    config: SshConfig;
    candidate: DialCandidate | null;
    slot(cancelled: () => boolean): Promise<string>;
    began?(dial: SlotDial): void;
    /** What a dial that came up has to show before it counts as connected. */
    proven?(dial: SlotDial): Promise<void>;
    /** Its dial ended: `silent` when a way that began later connected before this one had reached the computer. */
    ended?(how: 'connected' | 'failed' | 'silent', elapsedMs: number, error?: unknown): void;
  },
): Entry {
  let over = false;
  let dial: SlotDial | null = null;
  let span: NetSpan | null = null;
  let startedAt = 0;
  const { gapMs, alone, lane, preferred, index, config, candidate } = way;
  /** Ends the dial's record; the steps native timed inside it are read first, before the slot dials again. */
  const endSpan = (outcome: NetOutcome, attrs: NetAttrs = {}): void => {
    const [ending, dialled] = [span, dial];
    if (ending === null) return;
    if (dialled === null || !hasNetFeature('dialReport')) ending.end(outcome, attrs);
    else
      void noteNativeSteps(machine.id, dialled, ending).then(
        (told) => ending.end(outcome, { ...attrs, ...told }),
        () => ending.end(outcome, attrs),
      );
  };
  return {
    route,
    gapMs,
    alone,
    lane,
    preferred,
    run: async () => {
      startedAt = Date.now();
      span = netSpan(machine.id, `dial.${route}`, { index }, parent);
      try {
        const slot = await way.slot(() => over);
        dial = dialInSlot(machine.id, slot, withFreshRequests(machine, withKnownForward(machine.id, config)), span);
        way.began?.(dial);
        if (over) dial.end();
        await dial.up;
        if (over) throw calledOff();
        await way.proven?.(dial);
        if (over) throw calledOff();
      } catch (error) {
        const elapsedMs = Date.now() - startedAt;
        endSpan(codeOf(error) === 'E_TIMEOUT' ? 'timeout' : 'failed', { code: codeOf(error) });
        if (!over) {
          over = true;
          dial?.end();
          logAppEvent(`Connection: ${machine.id} could not connect over ${route} (${codeOf(error)})`);
          way.ended?.('failed', elapsedMs, error);
        }
        throw error;
      }
      endSpan('ok');
      way.ended?.('connected', Date.now() - startedAt);
      logAppEvent(`Connection: ${machine.id} connected over ${route} in ${Date.now() - startedAt}ms`);
      return { dial, route, config, candidate, index };
    },
    callOff: (why) => {
      if (over) return;
      over = true;
      endSpan('cancelled', { why });
      dial?.end();
      if (why !== 'overtaken' || startedAt === 0 || dial?.tunnelUp() === true) return;
      const elapsedMs = Date.now() - startedAt;
      const silent = (reached: boolean): void => void (reached || way.ended?.('silent', elapsedMs));
      if (dial !== null && sideDials()) void tunnelReached(dial.slot).then(silent);
      else silent(false);
    },
  };
}

/** Takes a slot with `take`, waiting while there is none: called-off dials of this computer still hold them. */
async function waitForSlot(take: () => string | null, cancelled: () => boolean): Promise<string> {
  const until = Date.now() + SLOT_WAIT_MS;
  for (;;) {
    if (cancelled()) throw calledOff();
    const slot = take();
    if (slot !== null) return slot;
    if (Date.now() >= until) {
      throw Object.assign(new Error('Earlier connections to the computer have not ended yet.'), { code: 'E_TIMEOUT' });
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** The route a Tailscale or SSH computer was set up with. */
function directEntry(
  machine: MachineConnectionTarget,
  config: SshConfig,
  gapMs: () => number,
  preferred: boolean,
  parent: NetSpan,
  /** Easy Connect is there as well, so a Tailscale connection in doubt has to prove itself first (routeProof.ts). */
  proves: boolean,
): Entry {
  // The slots that have an Easy Connect key are left to that route where there is one.
  const keysSlots = hasEasyConnectRoute(machine) ? [machine.id, spareKeySlot(machine.id)] : [];
  const usable = (slot: string): boolean => sideDials() || (!keysSlots.includes(slot) && !tunnelStands(slot));
  return entryOf(machine, 'tailscale', parent, {
    index: 0,
    config,
    candidate: null,
    gapMs,
    preferred,
    proven: proves ? ({ slot }) => proveTailscale(machine.id, slotId(slot)) : undefined,
    slot: async (cancelled) => {
      const early = earlyConnectWith(machine.id, config);
      return early?.slot ?? waitForSlot(() => takeSlot(machine.id, usable), cancelled);
    },
  });
}

/**
 * How long a dial with the second key runs before the first key, free by then, is tried at the same address as well: longer
 * than a dial that arrives takes, also over a poor link.
 */
const OTHER_KEY_TURN_MS = 5_000;
/** How often in a row the last address of a computer failed too, for how long each one is given (`ADDRESS_TURN_MS`). */
const addressRounds = new Map<string, number>();

/**
 * The computer's Easy Connect addresses, ours first, then the public relays (CDXC:RemotePairing 2026-11-06 in
 * machines/easyConnectAddresses.ts). One that has not answered is joined by the next, with the other key; while no key
 * is free for that, it is called off first.
 */
function tunnelEntries(
  machine: MachineConnectionTarget,
  config: SshConfig,
  candidates: readonly DialCandidate[],
  keys: TunnelKeys,
  firstGapMs: number,
  parent: NetSpan,
  warm: WarmTunnel | null = null,
): Entry[] {
  void dropEarlyConnectOfOtherKey(machine.id, keys.own);
  const keyFree = (): boolean => freeTunnelKey(machine.id, keys) !== null;
  const turnMs = (): number =>
    Math.min(MAX_ADDRESS_TURN_MS, ADDRESS_TURN_MS * 2 ** (addressRounds.get(machine.id) ?? 0));
  if (candidates.length > 1 && sideDials())
    return [racedTunnelEntry(machine, config, candidates, keys, firstGapMs, parent, warm)];
  // The one the app's start dials already goes on, whichever it is.
  const early = candidates.find(
    ({ address }) => earlyConnectWith(machine.id, { ...config, tailcatToken: address }) !== null,
  );
  if (early !== undefined) candidates = [early, ...candidates.filter((candidate) => candidate !== early)];
  const ways: (DialCandidate | null)[] = candidates.length === 0 ? [null] : [...candidates];
  // The first key belongs to the connection in use, so the first address is dialled with the second one. Should the
  // computer no longer take that, the first key gets its turn there too once it is free.
  const otherKey = keys.spare && slotBusy(machine.id) && candidates.length > 0 ? ways.push(candidates[0]!) - 1 : -1;
  const dials: SlotDial[] = [];
  const beganAt: number[] = [];
  let through: string | null = null;
  /** How long the first address had been dialled when this attempt began: since the app started, or not at all. */
  const begun = ways[0] === null ? null : earlyConnectWith(machine.id, { ...config, tailcatToken: ways[0]!.address });
  const headStartUsedMs = begun === null ? 0 : Date.now() - begun.startedAt;
  /** How long the address before `index` is dialled before that one begins. */
  const gapMs = (index: number): number => {
    if (index === 0) return firstGapMs;
    const free = keyFree();
    if (index === otherKey) {
      const since = Date.now() - (beganAt[index - 1] ?? Date.now());
      return free && dials[index - 1]?.tunnelUp() !== true ? OTHER_KEY_TURN_MS : Math.max(OTHER_KEY_TURN_MS, since + 500);
    }
    if (dials[index - 1]?.tunnelUp() === true) return free ? REACHED_ADDRESS_TURN_MS : MAX_ADDRESS_TURN_MS;
    return Math.max(0, (free ? ADDRESS_HEAD_START_MS : turnMs()) - (index === 1 ? headStartUsedMs : 0));
  };
  /** Whether the second key was dialled with, and reached the computer nowhere, when `index` connected with the first. */
  const spareSilent = (index: number): boolean =>
    keys.spare &&
    dials[index]?.slot === machine.id &&
    dials.some((dial) => dial?.slot === spareKeySlot(machine.id) && !dial.tunnelUp());
  return ways.map((candidate, index) => {
    const dialled = candidate === null ? config : { ...config, tailcatToken: candidate.address };
    return entryOf(machine, 'easyConnect', parent, {
      index,
      config: dialled,
      candidate,
      lane: 'easyConnect',
      gapMs: () => gapMs(index),
      began: (dial) => {
        dials[index] = dial;
        beganAt[index] = Date.now();
      },
      alone: () => index !== otherKey && !keyFree(),
      slot: async (cancelled) => {
        const early = earlyConnectWith(machine.id, dialled);
        if (early !== null) {
          noteTunnel(early.slot, keys.own && early.slot === machine.id ? 'own' : 'shared');
          return early.slot;
        }
        const warmed = index === 0 ? (warm?.takeOver() ?? null) : null;
        if (warmed !== null) return warmed;
        // On its way to being free: a moment for it keeps the computer on its own key.
        if (keys.own) await slotEmptied(machine.id, OWN_SLOT_WAIT_MS);
        return waitForSlot(() => takeTunnelSlot(machine.id, keys), cancelled);
      },
      ended: (how, elapsedMs, error) => {
        if (how === 'connected') {
          through = candidate?.address ?? null;
          if (candidate !== null && spareSilent(index)) void checkSpareKey(machine.id, candidate.address, dialled.port);
        }
        // The address is fine: only the key was not answered, or later.
        if (how === 'silent' && candidate !== null && candidate.address === through) return;
        if (how === 'connected') addressRounds.delete(machine.id);
        else if (index === ways.length - 1) addressRounds.set(machine.id, (addressRounds.get(machine.id) ?? 0) + 1);
        if (candidate === null) return;
        if (how === 'connected') {
          noteEasyConnectDial(machine.id, candidate, { ok: true, elapsedMs });
          return;
        }
        const next = ways[index + 1] ?? null;
        const reason = how === 'silent' ? 'no answer before another way connected' : error;
        noteEasyConnectDial(machine.id, candidate, { ok: false, elapsedMs, next, error: reason });
      },
    });
  });
}

/**
 * All of a computer's Easy Connect addresses as one dial, where the app build races them inside one tunnel
 * (`sideDials`): one key is enough, and only the address that answers gets a sign-in.
 */
function racedTunnelEntry(
  machine: MachineConnectionTarget,
  config: SshConfig,
  candidates: readonly DialCandidate[],
  keys: TunnelKeys,
  gapMs: number,
  parent: NetSpan,
  warm: WarmTunnel | null,
): Entry {
  const raced = racedConfig(
    config,
    candidates.map(({ address }) => address),
  );
  // The one the app's start dials already goes on, with the addresses in its order.
  const early = earlyConnectWith(machine.id, raced);
  if (early !== null) {
    const { tailcatToken, tailcatMore = [] } = early.config;
    const at = (candidate: DialCandidate): number => [tailcatToken, ...tailcatMore].indexOf(candidate.address);
    candidates = [...candidates].sort((a, b) => at(a) - at(b));
  }
  let dial: SlotDial | null = null;
  const entry = entryOf(machine, 'easyConnect', parent, {
    index: 0,
    config: raced,
    candidate: null,
    gapMs: () => gapMs,
    began: (began) => (dial = began),
    slot: async (cancelled) => {
      warm?.takeOver();
      if (early !== null) return early.slot;
      return waitForSlot(() => takeTunnelSlot(machine.id, keys), cancelled);
    },
    ended: (how, elapsedMs, error) => {
      if (how === 'connected') return;
      const reason = how === 'silent' ? 'no answer before another way connected' : error;
      candidates.forEach((candidate, index) =>
        noteEasyConnectDial(machine.id, candidate, {
          ok: false,
          elapsedMs,
          next: candidates[index + 1] ?? null,
          error: reason,
        }),
      );
    },
  });
  return {
    ...entry,
    run: async () => {
      const startedAt = Date.now();
      const up = await entry.run();
      const report = await GhostexNative.dialReport?.(slotId(dial!.slot)).catch(() => null);
      const index = report?.tunnelAddress ?? 0;
      const candidate = candidates[index] ?? candidates[0]!;
      const elapsedMs = Date.now() - startedAt;
      const reason = 'no answer before another address';
      candidates.slice(0, index).forEach((silent, at) =>
        noteEasyConnectDial(machine.id, silent, {
          ok: false,
          elapsedMs,
          next: candidates[at + 1] ?? null,
          error: reason,
        }),
      );
      noteEasyConnectDial(machine.id, candidate, { ok: true, elapsedMs });
      return { ...up, index, candidate, config: { ...config, tailcatToken: candidate.address } };
    },
  };
}

/**
 * The failure a caller hears when no way connected: the last one of the route that was tried first. A sign-in the
 * computer refused at one of its addresses counts as refused, whatever the others said.
 */
function failureOf(machineId: string, failure: unknown, entries: readonly Entry[]): unknown {
  if (!(failure instanceof RaceLost)) return failure;
  const failed = failure.errors
    .map((error, index) => ({ error, route: entries[index]!.route }))
    .filter(({ error }) => error !== undefined && !(error instanceof GaveWay));
  const refusal = failed.find(({ error, route }) => route === 'easyConnect' && isSignInRefusal(error));
  if (refusal !== undefined) noteAttemptFailed(machineId, refusal.error);
  const first = failed.filter(({ route }) => route === entries[0]!.route);
  return (first[first.length - 1] ?? failed[failed.length - 1])?.error ?? failure;
}

/**
 * Whether the shared connection still answers, in order of precedence:
 * - `answered`: the echo came back (or, while a heavy transfer is under way, anything came back after `since`: the
 *   probe would only queue behind it; CDXC:RemoteMachines 2026-11-10 in src/remote/linkActivity.ts).
 * - `busy`: another check holds the probe lane (`E_BUSY`); this echo never left, so it says nothing. The echo runs in
 *   its own lane, never behind the command slots: three slow commands used to make every check `busy`, which kept an
 *   iPhone connection whose opens were stuck (src/remote/stallWatch.ts).
 * - `capacity`: the computer refused the echo's channel while the connection is up. A known gxserver forward is asked
 *   for the log only: its answer proves the link alive, and its silence (gxserver down, forwarding off) proves
 *   nothing about SSH. The refusal itself already went to the escape path (`channelPressure.ts`).
 * - `stalled`: the echo went out and got no answer in time, or its channel failed to open only after
 *   `STALL_SUSPECT_MS` (the iPhone's stuck open, not the computer refusing).
 * - `failed`: any other error, a wrong answer, or a channel refused on a connection that is gone or was replaced
 *   while the echo waited (that refusal is the old connection's and is reported against nothing).
 * - `unknown`: the check found nothing by its own deadline (`PROBE_GRACE_MS` past the echo's), or the echo got no
 *   answer while a heavy transfer was under way. It never replaces a connection by itself.
 * It never runs the chat handshake or dials: it asks only what already exists, so it cannot wait on the
 * `ensureConnected` it runs inside.
 */
export type ProbeOutcome = 'answered' | 'busy' | 'capacity' | 'stalled' | 'failed' | 'unknown';

/**
 * How long past the echo's own bound the whole check may take before it answers `unknown`.
 *
 * CDXC:RemoteMachines 2026-11-14 WHY:
 * The check had no deadline of its own: it waited for heavy transfers to end, and on the iPhone the echo's native
 * timeout needs the connection's actor, which a terminal's start can hold for up to 20 s. Exports showed a 5 s check
 * answering after 30 to 50 s. Now the check settles by its deadline whatever native does; `unknown` keeps the
 * connection, and the echo keeps the probe lane until its native call really ends, so a check that follows meanwhile
 * answers `busy` at once.
 */
const PROBE_GRACE_MS = 2_000;

type Ask = (machineId: string, timeoutMs: number) => Promise<ProbeOutcome>;

async function probeConnection(
  machineId: string,
  since: number,
  timeoutMs = PROBE_TIMEOUT_MS,
  ask: Ask = echoProbe,
  /** Asks at once, also behind a large transfer: a new connection is dialled beside this one meanwhile. */
  atOnce = false,
): Promise<ProbeOutcome> {
  const startedAt = Date.now();
  // Set once the deadline answered: a check still waiting for a transfer then sends no echo, so it cannot take the
  // probe lane of a connection that replaced this one meanwhile.
  const expired = { value: false };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'unknown'>((resolve) => {
    timer = setTimeout(() => {
      expired.value = true;
      resolve('unknown');
    }, timeoutMs + PROBE_GRACE_MS);
  });
  const checked = runProbe(machineId, since, timeoutMs, expired, ask, atOnce);
  // What the abandoned check finds later is no longer anyone's answer.
  checked.catch(() => undefined);
  try {
    const outcome = await Promise.race([checked, late]);
    if (outcome === 'unknown') {
      logAppEvent(
        `Connection: ${machineId} check unknown after ${Date.now() - startedAt}ms (${linkTransferring(machineId) ? 'a large transfer is under way' : 'no answer by its deadline'}). ${channelSnapshot(machineId)}`,
      );
    }
    return outcome;
  } finally {
    clearTimeout(timer);
  }
}

async function runProbe(
  machineId: string,
  since: number,
  timeoutMs: number,
  expired: { value: boolean },
  ask: Ask,
  atOnce: boolean,
): Promise<ProbeOutcome> {
  const generation = connectionGeneration(machineId);
  if (!atOnce && (await waitForLinkProgressOrIdle(machineId, since)) === 'progress') return 'answered';
  if (expired.value || connectionGeneration(machineId) !== generation) return 'unknown';
  const outcome = await ask(machineId, timeoutMs);
  // An upload tells JavaScript nothing until it (or its piece) ends, so an echo queued behind one proves nothing stuck.
  return outcome === 'stalled' && linkTransferring(machineId) ? 'unknown' : outcome;
}

/** How often a check asks whether bytes came in (`linkStats`). */
const BYTES_POLL_MS = 250;

/**
 * Whether the link lives, where the app build can tell (`linkPing`): one round trip without a command, or any byte that
 * came in since, so a large answer that holds up the round trip proves it too. It says nothing of whether new channels
 * open: that is the stall watch's question, which keeps its echo.
 */
async function pingProbe(machineId: string, timeoutMs: number): Promise<ProbeOutcome> {
  const startedAt = Date.now();
  let poll: ReturnType<typeof setInterval> | undefined;
  const bytes = new Promise<ProbeOutcome>((resolve) => {
    poll = setInterval(() => {
      const askedAt = Date.now();
      void GhostexNative.linkStats?.(machineId).then(
        (stats) => {
          if (stats !== null && stats.silentMs < askedAt - startedAt) resolve('answered');
        },
        () => undefined,
      );
    }, BYTES_POLL_MS);
  });
  const ping = (GhostexNative.pingConnection?.(machineId, timeoutMs) ?? Promise.reject(new Error('no ping'))).then(
    (): ProbeOutcome => 'answered',
    (error: unknown): ProbeOutcome => (codeOf(error) === 'E_TIMEOUT' ? 'stalled' : 'failed'),
  );
  try {
    const outcome = await Promise.race([ping, bytes]);
    if (outcome === 'answered') noteLinkProgress(machineId);
    return outcome;
  } finally {
    clearInterval(poll);
  }
}

async function echoProbe(machineId: string, timeoutMs: number): Promise<ProbeOutcome> {
  const startedAt = Date.now();
  const generation = connectionGeneration(machineId);
  try {
    // echo is understood by POSIX shells, Windows cmd and PowerShell.
    const probe = await withProbeChannel(machineId, () =>
      // Android builds with the native lane run the check outside the command slots (src/remote/probeLane.ts).
      nativeProbeLane()
        ? GhostexNative.exec(machineId, 'echo __GHOSTEX_CONNECTED__', timeoutMs, 'probe')
        : GhostexNative.exec(machineId, 'echo __GHOSTEX_CONNECTED__', timeoutMs),
    );
    const answered = probe.exitCode === 0 && probe.stdout.includes('__GHOSTEX_CONNECTED__');
    if (answered) noteLinkProgress(machineId);
    return answered ? 'answered' : 'failed';
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === 'E_BUSY') return 'busy';
    if (isChannelRefusal(error) && isSlowOpenFailure(startedAt)) return 'stalled';
    if (isChannelRefusal(error)) {
      // Native isConnected names the computer, not the connection: a replacement that came up while the echo waited
      // answers true, so the generation is compared before and after asking.
      if (connectionGeneration(machineId) !== generation) return 'failed';
      if (!(await GhostexNative.isConnected(machineId).catch(() => false))) return 'failed';
      if (connectionGeneration(machineId) !== generation) return 'failed';
      // The echo's lane is outside the command budget, which reported refusals for it before; the escape path
      // (src/remote/channelPressure.ts) still needs to hear a fast one.
      reportChannelRefused(machineId);
      const http = await askKnownGxserver(machineId);
      logAppEvent(`Connection: ${machineId} refused the check's channel; gxserver over the forward: ${http}`);
      return 'capacity';
    }
    return code === 'E_TIMEOUT' ? 'stalled' : 'failed';
  }
}

/**
 * `GET /api/health` over the gxserver port a handshake already learned, or `no forward` when none did. It may open a
 * local listener for that port (never a new SSH connection or a handshake), and the whole question, the native
 * listener included, is bounded by `PROBE_TIMEOUT_MS`. It only feeds the log.
 */
async function askKnownGxserver(machineId: string): Promise<'answered' | 'no answer' | 'no forward'> {
  const port = knownGxserverPort(machineId);
  if (port === null) return 'no forward';
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<'no answer'>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve('no answer');
    }, PROBE_TIMEOUT_MS);
  });
  const asked = (async (): Promise<'answered'> => {
    const { localPort } = await GhostexNative.startPortForward(machineId, port, GXSERVER_FORWARD_HOST);
    const response = await fetch(`http://127.0.0.1:${localPort}/api/health`, { signal: controller.signal });
    await response.text();
    return 'answered';
  })().catch((): 'no answer' => 'no answer');
  try {
    return await Promise.race([asked, timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

const PROBE_TIMEOUT_MS = 5_000;

/**
 * The stall watch's check (src/remote/stallWatch.ts): the same echo, bounded by `STALL_SUSPECT_MS`. A `failed` check
 * whose connection native now reports closed, with no newer connection since, is `lost`: the iPhone's SSH marks a
 * dead socket without sending a disconnect event, so nothing else would replace it.
 */
export async function checkStalledConnection(machineId: string): Promise<StallCheckOutcome> {
  const generation = connectionGeneration(machineId);
  const deadline = Date.now() + STALL_SUSPECT_MS + PROBE_GRACE_MS;
  const outcome = await probeConnection(machineId, Date.now(), STALL_SUSPECT_MS);
  if (outcome !== 'failed' || connectionGeneration(machineId) !== generation) return outcome;
  // The same deadline covers asking native whether the socket closed: on the iPhone that call waits for the
  // connection's actor, which a terminal's start can hold for 20 s (CDXC:RemoteMachines 2026-11-14 at PROBE_GRACE_MS).
  const connected = await withinDeadline(
    GhostexNative.isConnected(machineId).catch(() => null),
    deadline - Date.now(),
  );
  if (connected === 'late') {
    logAppEvent(`Connection: ${machineId} check unknown: no answer from the phone's SSH by the check's deadline`);
    return 'unknown';
  }
  if (connected !== false || connectionGeneration(machineId) !== generation) return outcome;
  return 'lost';
}

export function reconnectMachine(machine: MachineConnectionTarget, reason = 'Retry'): Promise<void> {
  return ensureConnected(machine, { reset: true, reason });
}
