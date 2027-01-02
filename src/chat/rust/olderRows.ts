/**
 * A chat opens with its last rows, and the older ones of its window follow in small pages (gx-chat-core
 * `session/older_rows.rs`): by themselves once the first stand on the screen, over a slow line only when the reader goes
 * up or something needs them.
 *
 * CDXC:SessionChat 2027-01-02 WHY: all 300 rows were asked for at once, and none showed before all were there and worked
 * in. A long chat is 2.6 MB: 4.2 s on a real phone, 2.4 s of it the phone's own work. Its last 40 rows are 0.35 MB.
 */

/** So many rows a chat opens with. */
export const LAST_ROWS = 40;
/** So long the first rows have for themselves: the list mounts them before there is more to work in. */
const FIRST_ROWS_MS = 150;
/** An answer's text is about this many times larger than what travels (`lineSpeed.ts`). */
const PACKED = 4;
/** Under 800 kbit/s the rest of a long chat would be on the line for seconds, and nobody may want it. */
const SLOW_BYTES_A_MS = 100;
/** A smaller answer says more about the computer than about the line. */
const LEAST_BYTES = 7_000;
/** What an answer may take beside that. */
const OWN_WORK_MS = 300;
/** What a computer sends before it hears that the first of it arrived, twice as much after every further round trip. */
const FIRST_FLIGHT_BYTES = 14_600;

/**
 * What a read of a chat cost: the size of its text, how long that took to come in, and how long its first piece took,
 * which no round trip of this line can be longer than.
 */
export type ReadCost = { bytes: number; ms: number; firstMs?: number };

/**
 * Whether the line that brought an answer is slow; undefined where the answer doesn't tell. Over a long way a fast line
 * stands still between the first pieces too, so what is slow only with those round trips proves nothing.
 */
export function cameSlowly({ bytes, ms, firstMs = 0 }: ReadCost): boolean | undefined {
  const packed = bytes / PACKED;
  if (packed < LEAST_BYTES) return undefined;
  const slow = (tookMs: number): boolean => tookMs > OWN_WORK_MS && packed < tookMs * SLOW_BYTES_A_MS;
  const flights = Math.ceil(Math.log2(packed / FIRST_FLIGHT_BYTES + 1));
  if (slow(ms - Math.max(0, flights - 1) * firstMs)) return true;
  return slow(ms) ? undefined : false;
}

/** What came after the first rows, for the timings. */
export type CameLater = { rows: number; bytes: number; pages: number };

/** When a chat's older rows are asked for, and what they were. */
export class OlderRows {
  /** Whether rows are still to come; undefined until the chat core says so. */
  private owed: boolean | undefined;
  private slow: boolean | undefined;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private later: CameLater = { rows: 0, bytes: 0, pages: 0 };

  constructor(
    /** Has the chat core ask for them. */
    private readonly ask: () => void,
    /** They are in, or there were none. */
    private readonly complete: (later: CameLater) => void,
    /** Whether the line is known to be slow, for a chat whose first rows don't tell. */
    private readonly knownSlow: () => boolean,
  ) {}

  /** A read of the chat's last rows is in. */
  opened(cost: ReadCost | undefined): void {
    if (cost !== undefined) this.slow = cameSlowly(cost) ?? this.slow;
  }

  /** A page of them is in. */
  page(rows: number, cost: ReadCost | undefined): void {
    if (this.owed === false) return;
    this.later = {
      rows: this.later.rows + rows,
      bytes: this.later.bytes + (cost?.bytes ?? 0),
      pages: this.later.pages + 1,
    };
  }

  /** The chat shows what its computer said, and this is whether older rows are to come. */
  shown(owed: boolean): void {
    if (owed === this.owed) return;
    this.owed = owed;
    if (owed) this.askSoon();
    else {
      this.stop();
      this.complete(this.later);
      this.later = { rows: 0, bytes: 0, pages: 0 };
    }
  }

  /** The connection is back: what was given up meanwhile is asked for again. */
  again(): void {
    if (this.owed === true) this.askSoon();
  }

  stop(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private askSoon(): void {
    if (this.timer !== null || (this.slow ?? this.knownSlow())) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.ask();
    }, FIRST_ROWS_MS);
  }
}
