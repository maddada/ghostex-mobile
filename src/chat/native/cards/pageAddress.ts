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
/** What "Ask for changes" may bring, with a few pictures (`__ghostexHostChange`). */
const MAX_CARRIED_CHARS = 24 * 1024 * 1024;
/** All of them can be sent twice: the page repeats them itself when no answer came. */
const CARRIED_ROUTES = new Map([
  ['GET', /^\/(?:draft|scroll|people)$/u],
  ['POST', /^\/(?:draft|scroll|people|notice|answers|request-changes)$/u],
]);

export type PageAsk = { method: string; path: string; body: string | null };

/** Whether `ask` is one of the page's own routes that the app carries for it: nothing of another page, nor of gxserver. */
export function carriesAsk(pageId: string, { method, path, body }: PageAsk): boolean {
  const at = path.indexOf('?');
  const route = at < 0 ? path : path.slice(0, at);
  const query = at < 0 ? '' : path.slice(at);
  const own = `/visual/${pageId}`;
  if (!route.startsWith(own) || CARRIED_ROUTES.get(method)?.test(route.slice(own.length)) !== true) return false;
  if (!/^(?:\?[\w.~%&=+-]*)?$/u.test(query)) return false;
  return method === 'GET' ? body === null : body === null || body.length <= MAX_CARRIED_CHARS;
}

export class PageAddress {
  /** The phone port the page is open on. */
  private port: number | null = null;
  /** The one its computer is reached on now. */
  private now: number | null = null;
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
    const port = forward.lastingPort ?? forward.localPort;
    this.now = port;
    if (port === this.port) return false;
    this.port = port;
    await this.load(port, () => this.port === port);
    return true;
  }

  closed(): void {
    this.port = null;
    this.now = null;
    this.there = false;
  }
}
