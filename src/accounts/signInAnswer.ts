/**
 * The first line of a Claude, Codex or Grok account's page: whether the user has to do anything about its sign-in on
 * that computer, and until when.
 *
 * CDXC:AgentProviders 2027-01-01 DECISION: User picked "Yes, both" for the phone (Q4167, on "A clearer account page"):
 * the account starts with one line that says if you must do anything and until when.
 * SEE-ALSO: apps/desktop/src/app/window/settings_modal/tabs/accounts/ (the computer's line, in the same words).
 */

import { SignInAnswerCopy } from '../copy';

import type { ManagedAccount } from './client';
import type { LongToken } from './longTokens';

const DAY_MS = 86_400_000;
/** A one-year sign-in this close to its end is no longer something to rely on (gxserver's `REMIND_DAYS`). */
const SOON_MS = 7 * DAY_MS;

export type SignInAnswer = {
  /** `fine`: nothing to do. `act`: the user has to sign in. */
  readonly tone: 'fine' | 'act';
  readonly title: string;
  readonly detail: string;
  /** The sign-in button's label, or null when signing in would change nothing. */
  readonly button: string | null;
};

/**
 * `token` is the account's own one-year sign-in on that computer, null without one or from a computer too old to have
 * them. The answer is null for an account whose row already says it all: paused, not used there, or usage only.
 */
export function signInAnswer(
  account: ManagedAccount,
  token: LongToken | null,
  computer: string,
  nowMs: number,
): SignInAnswer | null {
  if (account.usageOnly || account.disabled || account.signInIgnored || account.status === 'loading') return null;
  const copy = SignInAnswerCopy;
  if (account.needsSignIn && account.syncedFrom !== '') {
    const detail = copy.notYetDetail(account.syncedFrom, computer);
    return { tone: 'act', title: copy.notYet(computer), detail, button: copy.signIn };
  }
  if (account.needsSignIn) {
    return account.signedOut
      ? { tone: 'act', title: copy.signedOut(computer), detail: copy.signedOutDetail, button: copy.signIn }
      : { tone: 'act', title: copy.needed(computer), detail: '', button: copy.signInAgain };
  }
  const running =
    account.longToken ??
    (account.oneYear?.use === 'now' ? { from: '', endsAt: account.oneYear.endsAt, coverSince: '', endedAt: '' } : null);
  if (running !== null && running.coverSince !== '') {
    return { tone: 'fine', title: copy.tookOver, detail: copy.tookOverDetail(running.endedAt), button: copy.signInAgain };
  }
  if (running !== null) {
    const ends = Date.parse(running.endsAt);
    const detail = copy.runsOnOneYear(running.from);
    if (Number.isNaN(ends)) return { tone: 'fine', title: copy.fine, detail, button: null };
    return ends - nowMs > SOON_MS
      ? { tone: 'fine', title: copy.fineUntil(running.endsAt), detail, button: null }
      : { tone: 'act', title: copy.oneYearEnds(ends - nowMs), detail, button: null };
  }
  const ends = Date.parse(account.signInEndsAt);
  const known = !Number.isNaN(ends);
  // One that takes over by itself: '' when its day isn't known, null without one.
  const spareAt =
    account.oneYear?.use === 'atTheEnd'
      ? account.oneYear.endsAt
      : token !== null && token.state === 'ready' && token.nightCover === true
        ? token.endsAt
        : null;
  const spareEnds = Date.parse(spareAt ?? '');
  // It counts when it lasts longer than the sign-in it stands in for.
  const spare =
    spareAt !== null &&
    (Number.isNaN(spareEnds) || (spareEnds - nowMs > SOON_MS && (!known || spareEnds > ends)));
  if (spare) {
    const detail = known && ends > nowMs ? copy.thenOneYear(account.signInEndsAt) : copy.oneYearTakesOver;
    const title = Number.isNaN(spareEnds) ? copy.fine : copy.fineUntil(spareAt);
    return { tone: 'fine', title, detail, button: null };
  }
  if (!known) return { tone: 'fine', title: copy.signedIn(computer), detail: '', button: null };
  if (ends > nowMs && !account.signInEndsSoon) {
    return { tone: 'fine', title: copy.fineUntil(account.signInEndsAt), detail: copy.thenOnceMore, button: null };
  }
  // Without one yet, where the computer can have one.
  const couldHave = token !== null && token.nightCover !== null && token.state !== 'ready';
  return {
    tone: 'act',
    title: ends > nowMs ? copy.ends(computer, ends - nowMs) : copy.ended(computer, account.signInEndsAt),
    detail: couldHave ? copy.onceMoreOrOneYear : copy.onceMore,
    button: copy.signInAgain,
  };
}
