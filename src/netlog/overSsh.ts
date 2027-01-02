/**
 * The way in for a computer whose Ghostex keeps no phone's timings yet: the same records, appended over the SSH
 * connection that already stands to `~/.local/share/ghostex-net-test/<run>.jsonl` there, where `ghostex phone-log`
 * reads them.
 *
 * CDXC:RemoteMachines 2026-12-31 WHY: the first real numbers come from computers that run a released Ghostex. Only the
 * test app's build has this file in it at all: netlogSending.ts asks for it behind a build value that
 * tooling/release-mobile/android-net-test.sh alone sets, and the app's id must also be the test app's.
 */
import { GhostexNative } from '../../modules/ghostex-native/src';
import { shellQuote } from '../commands/ghostexCli';
import { commandsInFlight, commandsWaiting, withCommandChannel } from '../remote/channelBudget';
import { cachedRemoteEnvironment } from '../remote/commands';
import { afterMarker } from '../remote/loginText';
import { base64Bytes } from '../remote/pieceUpload';
import type { Batch } from './netlogStore';

/** Small enough that a chat opened meanwhile hardly waits: about 1.3 s of a line that sends 100 kbit/s. */
export const PIECE_BYTES = 12 * 1024;
const COMMAND_MS = 20_000;
const MARKER = '__GHOSTEX_NET_TEST__';
const RUN = /^[a-z0-9-]{1,40}$/u;

/**
 * Runs under `sh`, whatever the login shell is: one line without backslashes or single quotes, so fish and csh pass it
 * on (linuxUpload.ts). `$1` is the run, `$2` the piece's name, `$3` its length; the piece comes as base64 on the input.
 *
 * It only ever adds to its own files: at 32 MB together it takes no more, and nothing in the person's home is removed or
 * replaced. A piece's name is the last thing in its line, so a line cut short does not hold it and the piece is taken
 * again. Each piece starts a line of its own, or it would be lost with a cut one before it.
 */
const APPEND = [
  'umask 077',
  'd=${HOME:?}/.local/share/ghostex-net-test; f=$d/$1.jsonl',
  '[ ! -L "$d" ] && [ ! -L "$f" ] && mkdir -p "$d" && chmod 700 "$d" || exit 73',
  'if echo QQ== | base64 --decode >/dev/null 2>&1; then u=--decode; else u=-d; fi',
  'b=$(cat)',
  '[ "$(($(printf %s "$b" | base64 "$u" | wc -c)))" = "$3" ] || exit 77',
  'if ! grep -qsF "$2" "$f"; then ' +
    '[ "$(($(cat "$d"/*.jsonl 2>/dev/null | wc -c)))" -lt 33554432 ] || exit 75; ' +
    '{ echo && printf %s "$b" | base64 "$u"; } >> "$f" && chmod 600 "$f" || exit 74; fi',
  `echo "${MARKER}$2"`,
].join('; ');

export type AppendCommand = { command: string; input: string; piece: string };

/** `batch` as one command; null when its run's id is not one this app makes, since it goes into the command. */
export function appendCommand(device: string, batch: Batch): AppendCommand | null {
  if (!RUN.test(batch.run.id)) return null;
  const piece = `b${batch.records[0]?.seq ?? 0}-${batch.upTo}.end`;
  const { run, records } = batch;
  const line = JSON.stringify({ v: 1, at: Date.now(), device, run, records, piece });
  const bytes = new TextEncoder().encode(`${line}\n`);
  return {
    command: `sh -c ${shellQuote(APPEND)} sh ${run.id} ${piece} ${bytes.length}`,
    input: base64Bytes(bytes),
    piece,
  };
}

/** Whether a command of ours takes nobody's place on `machineId`'s connection now. It dials and asks nothing. */
export async function hasFreeSlot(machineId: string): Promise<boolean> {
  // Windows is left out, and a computer not known yet is not asked for this.
  if (cachedRemoteEnvironment(machineId)?.kind !== 'posix') return false;
  if (!(await GhostexNative.isConnected(machineId).catch(() => false))) return false;
  return commandsInFlight(machineId) === 0 && commandsWaiting(machineId) === 0;
}

/**
 * True once the computer said it has the whole batch, false when it did not take it; a command that got no answer
 * throws. It is not counted as a sign of life on the link (`noteLinkAnswer`), which would change what is being timed.
 */
export async function appendOverSsh(machineId: string, device: string, batch: Batch): Promise<boolean> {
  const append = appendCommand(device, batch);
  if (append === null) return false;
  const answer = await withCommandChannel(machineId, 0, () =>
    GhostexNative.execWithInput(machineId, append.command, append.input, COMMAND_MS),
  );
  return answer.exitCode === 0 && afterMarker(answer.stdout, MARKER, /^b\d+-\d+\.end$/u) === append.piece;
}
