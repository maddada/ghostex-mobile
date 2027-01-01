/**
 * Whether the first frame of a chat that opens is still coming in.
 *
 * CDXC:SessionChat 2027-01-01 WHY: a chat opens with one row read, and its transcript comes as the first frame of the
 * socket. When that isn't there after 2.5 s, the core reads all rows itself (`LIGHT_SEED_GRACE_MS` in gx-chat-core). On a
 * slow line the frame was only still on its way: at 400 kbit/s a long chat came twice in 32 of 32 openings, and a message
 * written then waited behind both. So that read is held while the connection keeps bringing in bytes, and goes out once
 * nothing comes any more. Holding it delays no look at a dead connection: that starts when the read would have gone out.
 *
 * Only builds with `linkStats` know how much came in, and only of the SSH connection. For a socket beside it, and in an
 * older build, the read goes out as before.
 */

import { GhostexNative } from '../../../modules/ghostex-native/src';
import { chatMachineLink } from './machine-link';
import { SILENT_MS } from './silentLook';
import { connectionGeneration } from '../../remote/channelBudget';
import type { MachineConnectionTarget } from '../../machines/credentials';

/** The core reads all rows 2.5 s after the one at the earliest, if its answer named a place in the chat. */
const LOOK_AFTER_MS = 800;
const LOOK_MS = 250;
/** Nothing of it came for so long: it isn't coming. */
const STILL_MS = 1_500;
/**
 * The same for a read that is held already, of a chat the computer follows. At 200 kbit/s the line stood still for more
 * than 1.5 s in 3 of 8 lab runs, as for a lost packet, and the chat came twice. A line that is dead is noticed before
 * (`silentLook.ts`), and the read goes out with the connection that takes its place.
 */
const STILL_HELD_MS = 3_000;
/** Less than this in that time is the connection's own checks, not rows. */
const ROWS_BYTES = 1_024;
/** By then the look at the connection that the read would have begun took place (`silentLook.ts`). */
const LOOK_DONE_MS = SILENT_MS + 50;
/** The longest it is waited for: other answers on the connection bring bytes too. */
const MOST_MS = 20_000;
/** The same where the computer said that nothing follows the chat yet: a sleeping one never gets a frame. */
const MOST_UNFOLLOWED_MS = 4_000;
/** The core didn't read all rows by then, so it won't. */
const UNASKED_MS = 10_000;

export class FirstFrame {
  private expected = false;
  private here = false;
  private unfollowed = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private beganAt = 0;
  /** How much had come in when it last grew by rows, and when that was seen; null while nothing is known. */
  private grown: { bytes: number; at: number } | null = null;
  private asking = false;
  private held: { since: number; connection: number; settle: () => void; callOffLook: () => void } | null = null;

  constructor(private readonly machine: MachineConnectionTarget) {}

  /** The core read one row: the frame is to bring the others. */
  expect(): void {
    this.expected = true;
    if (this.here || this.timer !== null || GhostexNative.linkStats === undefined) return;
    this.beganAt = Date.now();
    this.look(LOOK_AFTER_MS);
  }

  /** Whether it is still to come. */
  owed(): boolean {
    return this.expected && !this.here;
  }

  /** The answer to that read. */
  answered(result: unknown): void {
    this.unfollowed = (result as { epoch?: unknown } | null)?.epoch === 0;
  }

  /** The frame is here, and the core has it. */
  came(): void {
    this.here = true;
    this.end();
  }

  /** The chat or its core ends: whoever waits is not told. */
  stop(): void {
    this.held?.callOffLook();
    this.held = null;
    this.end();
  }

  /**
   * For the read of all rows: null when it isn't held, nor is a second one beside it. Otherwise resolves once the frame is
   * here (`owed`), or nothing of it comes any more.
   */
  hold(): Promise<void> | null {
    if (this.timer === null || this.held !== null || !this.coming()) return null;
    const since = Date.now();
    const link = chatMachineLink(this.machine);
    const callOffLook = link.suspectUnlessAnswered('a chat request got no answer');
    return new Promise((resolve) => {
      this.held = {
        since,
        connection: connectionGeneration(this.machine.id),
        callOffLook,
        settle: () => {
          // With nothing coming any more the look is still due when it always was. Those after it are the read's own.
          if (this.here) callOffLook();
          else setTimeout(callOffLook, Math.max(0, since + LOOK_DONE_MS - Date.now()));
          resolve();
        },
      };
    });
  }

  private coming(stillMs = STILL_MS): boolean {
    if (this.grown === null || !chatMachineLink(this.machine).socketOverSsh()) return false;
    return Date.now() - this.grown.at < stillMs;
  }

  /** Whether the read that is held waits on. */
  private holdsOn({ since, connection }: { since: number; connection: number }): boolean {
    if (connection !== connectionGeneration(this.machine.id)) return false;
    const [stillMs, mostMs] = this.unfollowed ? [STILL_MS, MOST_UNFOLLOWED_MS] : [STILL_HELD_MS, MOST_MS];
    return this.coming(stillMs) && Date.now() - since < mostMs;
  }

  private look(afterMs: number): void {
    this.timer = setTimeout(() => {
      void this.measure();
      const now = Date.now();
      const { held } = this;
      if (held === null && now - this.beganAt > UNASKED_MS) return this.end();
      if (held !== null && !this.holdsOn(held)) return this.end();
      this.look(LOOK_MS);
    }, afterMs);
  }

  /** One question at a time. One that gets no answer makes the line stand still, which lets the read go. */
  private async measure(): Promise<void> {
    if (this.asking) return;
    this.asking = true;
    const bytes = (await GhostexNative.linkStats?.(this.machine.id).catch(() => null))?.bytesIn;
    this.asking = false;
    if (typeof bytes !== 'number') this.grown = null;
    // Fewer than before: another connection took its place.
    else if (this.grown === null || bytes < this.grown.bytes || bytes - this.grown.bytes >= ROWS_BYTES) {
      this.grown = { bytes, at: Date.now() };
    }
  }

  private end(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    const { held } = this;
    this.held = null;
    held?.settle();
  }
}
