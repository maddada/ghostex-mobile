/**
 * Whether the reader is away from the newest message, which shows the "Scroll to bottom" button.
 *
 * CDXC:SessionChat 2027-01-01 WHY: a new message pushes the list up by its own height before the list glides back to its
 * end. Filmed, the button flashed for a third of a second at every message sent. A list that leaves its end without a
 * finger only counts as away when it is still there after the glide.
 */

/** Longer than the list's own glide to its end. */
export const GLIDE_MS = 600;
/** After the finger left: a flick carries the list on. */
const FLICK_MS = 500;

export class AwayFromBottom {
  private away = false;
  private offset = 0;
  private finger = false;
  private releasedAt = -Infinity;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly edge: number,
    private readonly tell: (away: boolean) => void,
  ) {}

  /** The list stands `offset` above its end now. */
  scrolled(offset: number): void {
    this.offset = offset;
    if (offset <= this.edge) this.say(false);
    else if (this.finger || Date.now() - this.releasedAt < FLICK_MS) this.say(true);
    else if (!this.away) this.timer ??= setTimeout(() => this.say(this.offset > this.edge), GLIDE_MS);
  }

  /** The list was put to this place on purpose. */
  placed(offset: number): void {
    this.offset = offset;
    this.say(offset > this.edge);
  }

  held(finger: boolean): void {
    this.finger = finger;
    if (!finger) this.releasedAt = Date.now();
  }

  stop(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private say(away: boolean): void {
    this.stop();
    if (away === this.away) return;
    this.away = away;
    this.tell(away);
  }
}
