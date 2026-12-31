/**
 * Where an open page is on this phone. A page is loaded from a phone port that leads to its computer, and a new connection
 * can come with another port, while the page only may talk to the address it was loaded from.
 *
 * CDXC:SessionChat 2026-12-31 WHY:
 * The sheet loaded a page anew whenever a connection came with another port. Since the phone dials beside the connection it
 * has (15.2), that is every change of network: somebody reading or answering a page had it reload under them each time.
 * So an open page stays where it is. What it saves and asks by itself goes to its own address, and when that is gone, the
 * app carries it over the connection there is now (`carry`): only the page's own routes, which it may ask anyway. It moves
 * only when it could not go on otherwise: a picture, a link, Refresh, or a page that is not there yet.
 * SEE-ALSO: `PAGE_SCRIPT` in pageSheetScript.ts (the page's side), PageSheet.tsx.
 */

import type { MachineConnectionTarget } from '../../../machines/credentials';
import { currentPageForward, openComputerForward, type ComputerAddress } from '../../../webPreview/machineLinks';
import { LOOPBACK_HOST, localPreviewUrl } from '../../../webPreview/urls';

/** The page itself gives up after 30 s and tries again. */
const CARRY_TIMEOUT_MS = 25_000;
/** A phone port nobody listens at refuses at once; one of a connection that says nothing is not gone. */
const LOOK_MS = 1_000;
/** What "Ask for changes" may bring, with a few pictures (`__ghostexHostChange`). */
const MAX_CARRIED_CHARS = 24 * 1024 * 1024;
/** What may be sent twice, except for one case: `repeatable`. */
const CARRIED_ROUTES = new Map([
  ['GET', /^\/(?:draft|scroll|people)$/u],
  ['POST', /^\/(?:draft|scroll|people|notice|answers|request-changes)$/u],
]);

/** `at`: when the page asked at its own address. */
export type PageAsk = { method: string; path: string; body: string | null; at: number };

/** Whether `ask` is one of the page's own routes that the app carries for it: nothing of another page, nor of gxserver. */
export function carriesAsk(pageId: string, { method, path, body }: Omit<PageAsk, 'at'>): boolean {
  const at = path.indexOf('?');
  const route = at < 0 ? path : path.slice(0, at);
  const query = at < 0 ? '' : path.slice(at);
  const own = `/visual/${pageId}`;
  if (!route.startsWith(own) || CARRIED_ROUTES.get(method)?.test(route.slice(own.length)) !== true) return false;
  if (!/^(?:\?[\w.~%&=+-]*)?$/u.test(query)) return false;
  return method === 'GET' ? body === null : body === null || body.length <= MAX_CARRIED_CHARS;
}

/**
 * Whether `ask` does no harm when it had arrived already and only its answer was lost. A request for a change without a
 * `changeId` (pages of Ghostex 14.0 and 14.1) would reach the agent a second time.
 */
export function repeatable({ path, body }: Pick<PageAsk, 'path' | 'body'>): boolean {
  if (!path.endsWith('/request-changes')) return true;
  try {
    const asked = JSON.parse(body ?? '') as { changeId?: unknown; discard?: unknown; showAgain?: unknown } | null;
    return (typeof asked?.changeId === 'string' && asked.changeId !== '') || asked?.discard === true || asked?.showAgain === true;
  } catch {
    return false;
  }
}

export class PageAddress {
  /** The phone port the page is open on. */
  private port: number | null = null;
  /** The one its computer is reached on now. */
  private now: number | null = null;
  /** Since when nothing listens at the page's address any more, once the app has looked. */
  private goneAt: number | null = null;
  /** It is on screen, so somebody may be reading it. */
  private there = false;
  private moving: Promise<boolean> | null = null;

  constructor(
    private readonly machine: () => MachineConnectionTarget,
    private readonly page: ComputerAddress,
    private readonly pageId: string | null,
    /** Loads the page from another phone port, with what was typed there. */
    private readonly load: (port: number, stillWanted: () => boolean) => Promise<void>,
  ) {}

  opened(port: number): void {
    this.port = port;
    this.now = port;
    this.goneAt = null;
    this.there = false;
  }

  /** The page came up, or did not. */
  loaded(there: boolean): void {
    this.there = there;
  }

  is(host: string, port: number): boolean {
    return host === LOOPBACK_HOST && port === this.port;
  }

  /** Whether the page's own address is not the one its computer is reached on now. */
  left(): boolean {
    return this.port !== null && this.now !== null && this.now !== this.port;
  }

  /** `url`, at the address the computer is reached on now when it is one of the page's own. */
  reach(url: string): string {
    const own = `://${LOOPBACK_HOST}:${this.port}/`;
    return this.left() ? url.replace(own, `://${LOOPBACK_HOST}:${this.now}/`) : url;
  }

  /**
   * The computer is connected again. The page's forward is opened (nothing else may have yet), on the port it had where the
   * phone gives it back. An open page stays; one that is not there yet is loaded from the new address.
   */
  async connected(): Promise<void> {
    // The phone may give the port back.
    this.goneAt = null;
    const { localPort, lastingPort } = await openComputerForward(this.machine(), this.page);
    if (this.port === null) return;
    this.now = lastingPort ?? localPort;
    if (!this.there) await this.move();
  }

  /** Asks for the page what got no answer at its own address; null when there is no other way now, or it is not its own. */
  async carry(ask: PageAsk): Promise<{ status: number; body: string } | null> {
    if (this.pageId === null || !carriesAsk(this.pageId, ask)) return null;
    // Never dials: a page asks by itself every few seconds, also with the computer away.
    const forward = await currentPageForward(this.machine(), this.page);
    if (forward === null || forward.localPort === this.port) return null;
    this.now = forward.lastingPort ?? forward.localPort;
    // Asked after the address was gone, it cannot have arrived there.
    const cannotHaveArrived = this.left() && this.goneAt !== null && ask.at > this.goneAt;
    if (this.goneAt === null) void this.look();
    if (!cannotHaveArrived && !repeatable(ask)) return null;
    const late = new AbortController();
    const timer = setTimeout(() => late.abort(), CARRY_TIMEOUT_MS);
    try {
      const url = localPreviewUrl(this.page.scheme, forward.localPort, ask.path);
      const response = await fetch(url, {
        method: ask.method,
        signal: late.signal,
        ...(ask.body === null ? {} : { body: ask.body }),
      });
      return { status: response.status, body: await response.text() };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Notes when nothing listens at the page's address any more. */
  private async look(): Promise<void> {
    const { port } = this;
    if (port === null) return;
    const late = new AbortController();
    const timer = setTimeout(() => late.abort(), LOOK_MS);
    const gone = await fetch(localPreviewUrl(this.page.scheme, port, '/api/health'), { signal: late.signal }).then(
      () => false,
      () => !late.signal.aborted,
    );
    clearTimeout(timer);
    if (gone && this.port === port && this.left()) this.goneAt = Date.now();
  }

  /** The page cannot go on at its address: loads it from the one its computer is reached on. False when that is the same. */
  move(): Promise<boolean> {
    this.moving ??= this.moveNow()
      .catch(() => false)
      .finally(() => {
        this.moving = null;
      });
    return this.moving;
  }

  private async moveNow(): Promise<boolean> {
    const forward = await currentPageForward(this.machine(), this.page);
    if (forward === null || this.port === null) return false;
    // One of the ways there still is the page's own.
    if (forward.localPort === this.port || forward.lastingPort === this.port) {
      this.now = this.port;
      return false;
    }
    const port = forward.lastingPort ?? forward.localPort;
    this.now = port;
    this.port = port;
    this.goneAt = null;
    await this.load(port, () => this.port === port);
    return true;
  }

  closed(): void {
    this.port = null;
    this.now = null;
    this.there = false;
  }
}
