/**
 * Saves the connection timings (netlog.ts) and hands each computer its own once that computer is connected and idle.
 *
 * It only ever uses a link that already stands (`passiveRequest`): it dials nothing, opens no forward and repairs
 * nothing, and it waits while anything is being opened or moved, so it cannot slow what it measures. It runs only in
 * the test app (`NETLOG_ON`), and sends only to a computer this phone is paired with that lists `phoneNetLog`. The
 * test app's build has another way for a computer that doesn't (`overSsh.ts`).
 */
import * as Application from 'expo-application';
import { Directory, File, Paths } from 'expo-file-system';
import * as Updates from 'expo-updates';
import { AppState, Platform } from 'react-native';

import { GhostexNative } from '../../modules/ghostex-native/src';
import { chatMachineLink } from '../chat/rust/machine-link';
import { getDeviceApiToken } from '../machines/credentials';
import { enabledMachines, useMachinesStore, type MachineRecord } from '../machines/store';
import { linkProgressAt, linkTransferring } from '../remote/linkActivity';
import { netEvent, netRecords, subscribeNetlog, type NetRecord } from './netlog';
import { NETLOG_ON, PHONE_NET_LOG_CAPABILITY } from './netlogOn';
import { NetlogStore, type NetlogFolder, type NetRun } from './netlogStore';

/** Built into the test app alone: in any other build this value is missing, and the file is left out with its `require`. */
const overSsh =
  process.env.EXPO_PUBLIC_GHOSTEX_NET_TEST === '1' ? (require('./overSsh') as typeof import('./overSsh')) : null;

const SAVE_EVERY_MS = 2_000;
const LOOK_EVERY_MS = 10_000;
/** Nothing came over the link for this long, so nothing is being waited for. */
const QUIET_MS = 2_000;
const SEND_TIMEOUT_MS = 20_000;
/** Over SSH: the pause between two pieces, and the slowest one after which the next waits for another look. */
const PIECE_PAUSE_MS = 500;
const SLOW_PIECE_MS = 1_500;
/** Pieces a computer may refuse in a row before this run stops asking it. A line that dropped is no refusal. */
const MAX_REFUSALS = 3;
/** A step still open after this long was never ended: it holds nothing back. */
const OPEN_STEP_MS = 60_000;

let started = false;
let store: NetlogStore | null = null;
let waiting: NetRecord[] = [];
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let sending = false;
const openSteps = new Map<number, { machineId: string | null; since: number }>();
/** The computer's clock minus the phone's, as measured over the quickest answer so far. */
const clocks = new Map<string, { offsetMs: number; rttMs: number }>();
/** Computers that refused the timings in this run. */
const refused = new Set<string>();
/** Pieces in a row each computer refused over SSH. */
const refusals = new Map<string, number>();

function phoneFolder(): NetlogFolder {
  const folder = new Directory(Paths.document, 'netlog');
  if (!folder.exists) folder.create({ intermediates: true, idempotent: true });
  const file = (name: string): File => new File(folder, name);
  return {
    list: () => folder.list().flatMap((entry) => (entry instanceof File ? [entry.name] : [])),
    read: (name) => file(name).textSync(),
    append: (name, text) => file(name).write(text, { append: true }),
    replace: (name, text) => file(name).write(text),
    remove: (name) => file(name).delete(),
    size: (name) => file(name).size ?? 0,
  };
}

function thisRun(): NetRun {
  const random = Math.floor(Math.random() * 36 ** 6).toString(36);
  const label = process.env.EXPO_PUBLIC_GHOSTEX_NET_TEST_LABEL;
  return {
    id: `${Date.now().toString(36)}-${random}`,
    app: Application.nativeApplicationVersion ?? 'unknown',
    // Which test app this is: they all have the same version (tooling/release-mobile/android-net-test.sh).
    ...(label === undefined ? {} : { label }),
    build: Application.nativeBuildVersion ?? 'unknown',
    runtime: String(Updates.runtimeVersion ?? 'none'),
    update: Updates.updateId ?? 'builtIn',
    os: Platform.OS,
    osVersion: String(Platform.Version),
  };
}

/** Which network the phone is on, from an app whose native side can tell (15.2 and later). */
function noteNetwork(): void {
  const native = GhostexNative as unknown as { networkKind?: () => { kind: string; vpn: boolean } };
  try {
    const network = native.networkKind?.();
    netEvent(null, 'net.kind', { kind: network?.kind ?? 'unknown', vpn: network?.vpn });
  } catch {
    netEvent(null, 'net.kind', { kind: 'unknown' });
  }
}

function save(): void {
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveTimer = null;
  // Kept until the file is there.
  if (store === null) return;
  const records = waiting;
  waiting = [];
  try {
    store.add(records);
  } catch {
    // No room on the phone: these are lost, the connection is not.
  }
}

function heard(record: NetRecord): void {
  if (record.span !== null) {
    if (record.kind === 'start') openSteps.set(record.span, { machineId: record.machineId, since: record.mono });
    else openSteps.delete(record.span);
  }
  waiting.push(record);
  saveTimer ??= setTimeout(save, SAVE_EVERY_MS);
}

/** Whether nothing is being opened or moved on `machineId`'s link. */
function idle(machineId: string): boolean {
  if (AppState.currentState !== 'active' || linkTransferring(machineId)) return false;
  if (Date.now() - linkProgressAt(machineId) < QUIET_MS) return false;
  const now = globalThis.performance.now();
  for (const [span, step] of openSteps) {
    if (now - step.since > OPEN_STEP_MS) openSteps.delete(span);
    else if (step.machineId === null || step.machineId === machineId) return false;
  }
  return true;
}

/** One hand-in: the newest record of the run the computer now has, or null when it did not get through. */
async function handIn(machine: MachineRecord, run: NetRun, records: readonly unknown[]): Promise<number | null> {
  const sentAt = Date.now();
  const params = { version: 1, run, clock: clocks.get(machine.id) ?? {}, records };
  const sent = await chatMachineLink(machine).passiveRequest('phoneNetLog', params, SEND_TIMEOUT_MS);
  if (sent.kind !== 'answered') return null;
  if (sent.answer.error !== null) {
    refused.add(machine.id);
    return null;
  }
  const result = sent.answer.result as { lastSeq?: unknown; serverNow?: unknown } | null;
  if (typeof result?.lastSeq !== 'number' || typeof result.serverNow !== 'number') return null;
  const rttMs = Date.now() - sentAt;
  const known = clocks.get(machine.id);
  if (known === undefined || rttMs <= known.rttMs) {
    clocks.set(machine.id, { offsetMs: Math.round(result.serverNow - sentAt - rttMs / 2), rttMs });
  }
  return result.lastSeq;
}

async function sendTo(machine: MachineRecord): Promise<void> {
  const listed = chatMachineLink(machine).capabilities();
  if (refused.has(machine.id) || listed === null) return;
  if (!listed.includes(PHONE_NET_LOG_CAPABILITY)) return appendTo(machine);
  if ((await getDeviceApiToken(machine.id)) === null) return;
  while (store !== null && idle(machine.id)) {
    const batch = store.next(machine.id);
    if (batch === null) return;
    // An empty hand-in first: its answer lines the two clocks up.
    if (!clocks.has(machine.id) && (await handIn(machine, batch.run, [])) === null) return;
    const lastSeq = await handIn(machine, batch.run, batch.records);
    if (lastSeq === null || lastSeq < batch.records[batch.records.length - 1]!.seq) return;
    store.confirm(machine.id, batch.run.id, batch.upTo);
  }
}

/** The same for a computer whose Ghostex takes no timings yet. One piece at a time, and only while nothing else runs. */
async function appendTo(machine: MachineRecord): Promise<void> {
  if (overSsh === null) return;
  while (store !== null && (refusals.get(machine.id) ?? 0) < MAX_REFUSALS) {
    if (!(await overSsh.hasFreeSlot(machine.id)) || !idle(machine.id)) return;
    const batch = store.next(machine.id, overSsh.PIECE_BYTES);
    if (batch === null) return;
    const since = Date.now();
    // Without an answer it throws, and the piece goes again at a later look.
    const taken = await overSsh.appendOverSsh(machine.id, machine.deviceId ?? 'ssh', batch);
    refusals.set(machine.id, taken ? 0 : (refusals.get(machine.id) ?? 0) + 1);
    if (!taken) return;
    store.confirm(machine.id, batch.run.id, batch.upTo);
    if (Date.now() - since > SLOW_PIECE_MS) return;
    await new Promise((resolve) => setTimeout(resolve, PIECE_PAUSE_MS));
  }
}

async function look(): Promise<void> {
  if (sending || store === null || AppState.currentState !== 'active') return;
  sending = true;
  try {
    for (const machine of enabledMachines(useMachinesStore.getState())) {
      if (idle(machine.id)) await sendTo(machine).catch(() => undefined);
    }
  } finally {
    sending = false;
  }
}

/** Called once the app has drawn; what was timed before is taken from memory. */
export function initNetlogSending(): void {
  if (!NETLOG_ON || started) return;
  started = true;
  for (const record of netRecords()) heard(record);
  subscribeNetlog(heard);
  noteNetwork();
  // The first write waits its turn behind the start.
  setTimeout(() => {
    try {
      store = new NetlogStore(phoneFolder(), thisRun());
    } catch {
      return;
    }
    save();
    setInterval(() => void look(), LOOK_EVERY_MS);
  }, SAVE_EVERY_MS);
  AppState.addEventListener('change', (next) => {
    if (next === 'inactive') return;
    netEvent(null, next === 'active' ? 'app.front' : 'app.back');
    // The phone may end the app while it is away.
    if (next === 'active') noteNetwork();
    else save();
  });
  GhostexNative.addListener('onNetworkChanged', noteNetwork);
}
