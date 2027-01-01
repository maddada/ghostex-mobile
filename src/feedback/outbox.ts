/**
 * The reports this phone still has to send: each one is written down before it goes to the relay, and one that can't
 * go out now waits and is sent by itself while Ghostex is open. The storage and the relay come in from outside
 * (feedbackOutbox.ts), so the rules are tested here.
 *
 * CDXC:Feedback 2026-12-31 DECISION: as on the computer (CDXC:Feedback 2026-12-31 in server/src/feedback/outbox.rs):
 * a report is never lost and never posted twice, the person reads once when it goes out, can cancel it, and gets the
 * link afterwards. The phone sends to the relay itself, so it keeps its own list. A phone app may not run in the
 * background, so a report goes out the next time Ghostex is open, and the sentence says so. What is kept, all in the
 * app's private files: text and pictures until the report is sent, cancelled or (when refused) its text was taken; the
 * title and link of one that waited, 14 days.
 */

import type { FeedbackRequest, FiledIssue, RelayHold } from './feedbackRelay';
import { RelayFailure } from './feedbackRelay';

/** An earlier try may have posted the report. */
export type Unsure = {
  /** How many tries ended without a clear answer. */
  tries: number;
  /** When the last try that may have posted it ended. */
  lastAt: number;
};

export type WaitingReport = {
  /** The relay's `submissionId`. Whoever has it gets the issue's follow-up token, so it is never shown or logged. */
  id: string;
  title: string;
  createdAt: number;
  state:
    /** A try is running since `at`, or was when the app was closed. */
    | { is: 'sending'; at: number; unsure: Unsure | null }
    /** `roomAt` is when there is room again, null when that isn't known. */
    | { is: 'waiting'; nextTry: number; hold: RelayHold; roomAt: number | null; unsure: Unsure | null }
    | { is: 'sent'; at: number; issue: FiledIssue }
    /** It won't be sent any more. Stays until the person takes its text. */
    | { is: 'refused'; why: RefusedBecause; mayBePosted: boolean };
};

export type RefusedBecause =
  | { kind: 'said'; text: string }
  /** No clear answer after several tries, or the relay may not know the id any more. */
  | { kind: 'gaveUp' }
  /** Its text can't be read on this phone any more. */
  | { kind: 'unreadable' };

export type OutboxStorage = {
  readList: () => Promise<WaitingReport[]>;
  writeList: (reports: WaitingReport[]) => Promise<void>;
  /** The request with its pictures, apart from the list because it can be large. */
  writeRequest: (id: string, request: FeedbackRequest) => Promise<void>;
  readRequest: (id: string) => Promise<FeedbackRequest>;
  removeRequest: (id: string) => Promise<void>;
  /** The ids of all requests kept. */
  requestIds: () => Promise<string[]>;
};

export type OutboxDeps = OutboxStorage & {
  post: (request: FeedbackRequest, submissionId: string, retry: boolean) => Promise<FiledIssue>;
  newId: () => string;
  now: () => number;
  random: () => number;
  onChange: (reports: WaitingReport[]) => void;
};

export type SendOutcome =
  | { kind: 'sent'; issue: FiledIssue }
  | { kind: 'waiting'; report: WaitingReport }
  | { kind: 'refused'; message: string }
  /** The phone could not write it down, so it was tried once and does not wait. */
  | { kind: 'notKept'; message: string; mayBePosted: boolean };

export type CancelOutcome =
  | { kind: 'cancelled'; request: FeedbackRequest | null; mayBePosted: boolean }
  /** A try runs right now. */
  | { kind: 'busy' }
  /** Too late: it is on GitHub. It stays in the list. */
  | { kind: 'sent'; issue: FiledIssue }
  /** Not in the list any more, so nobody knows here whether it was sent. */
  | { kind: 'gone' };

const DAY_MS = 24 * 60 * 60 * 1000;
const SENT_KEPT_MS = 14 * DAY_MS;
/** Longer than the relay goes on with a try whose sender is gone. Doubles with every unclear try. */
const UNSURE_RETRY_MS = 4 * 60 * 1000;
const MOST_UNSURE_TRIES = 5;
/** The relay does not remember an id for ever, and would post the report again. */
const UNSURE_SENT_FOR_MS = 25 * DAY_MS;
/** Everybody's places are free again at the same moment, so the waiting reports don't all come then. */
const DAY_SPREAD_MS = 10 * 60 * 1000;
const STORAGE_RETRY_MS = 5 * 60 * 1000;

export type Outbox = ReturnType<typeof createOutbox>;

function unsureOf({ state }: WaitingReport): Unsure | null {
  if (state.is === 'waiting') return state.unsure;
  // The app was closed during a try: nobody knows how it ended.
  return state.is === 'sending' ? { tries: (state.unsure?.tries ?? 0) + 1, lastAt: state.at } : null;
}

export function mayBePosted(report: WaitingReport): boolean {
  return report.state.is === 'refused' ? report.state.mayBePosted : unsureOf(report) !== null;
}

export function createOutbox(deps: OutboxDeps) {
  let reports: WaitingReport[] | null = null;
  let writing: Promise<void> = Promise.resolve();
  let tidied = false;
  let sweeping = false;
  /** The reports a send, a try or a cancel works on; nothing else touches them meanwhile. */
  const running = new Set<string>();

  const load = async (): Promise<WaitingReport[]> => {
    const stored = reports ?? (await deps.readList());
    // Another call may have loaded it meanwhile.
    reports ??= stored;
    return reports;
  };

  const find = (id: string): WaitingReport | undefined => reports?.find((report) => report.id === id);

  /** Changes the list at once and writes it down; one write after the other, each with the newest list. */
  const change = (edit: (current: WaitingReport[]) => WaitingReport[]): Promise<void> => {
    reports = edit(reports ?? []);
    deps.onChange(reports);
    writing = writing.catch(() => undefined).then(() => deps.writeList(reports ?? []));
    return writing;
  };

  /** Never brings back a report that was taken out. */
  const setState = (id: string, state: WaitingReport['state']): Promise<void> =>
    change((current) => current.map((report) => (report.id === id ? { ...report, state } : report)));

  const takeOut = (id: string): Promise<void> => change((current) => current.filter((report) => report.id !== id));

  /** After this a storage error changes nothing any more: the answer is known. */
  const forget = async (id: string): Promise<void> => {
    await takeOut(id).catch(() => undefined);
    await deps.removeRequest(id).catch(() => undefined);
  };

  /** One try, and what it means for the report. */
  const attempt = async (
    id: string,
    request: FeedbackRequest,
    unsure: Unsure | null,
    says: (message: string) => void = () => undefined,
  ): Promise<WaitingReport['state']> => {
    try {
      const issue = await deps.post(request, id, unsure !== null);
      return { is: 'sent', at: deps.now(), issue };
    } catch (error) {
      says(error instanceof Error ? error.message : String(error));
      const again = error instanceof RelayFailure ? error.again : ({ kind: 'unsure' } as const);
      const now = deps.now();
      if (again.kind === 'after') {
        const roomAt = now + again.seconds * 1000;
        const spread = again.hold === 'day' || again.hold === 'ownDay' ? deps.random() * DAY_SPREAD_MS : 1000;
        return {
          is: 'waiting',
          nextTry: roomAt + spread,
          hold: again.hold,
          roomAt: again.hold === 'service' ? null : roomAt,
          unsure,
        };
      }
      if (again.kind === 'never' && unsure === null) {
        const text = error instanceof Error ? error.message : String(error);
        return { is: 'refused', why: { kind: 'said', text }, mayBePosted: false };
      }
      // A refusal now says nothing about the try before it.
      const tries = (unsure?.tries ?? 0) + 1;
      if (tries >= MOST_UNSURE_TRIES) return { is: 'refused', why: { kind: 'gaveUp' }, mayBePosted: true };
      const lastAt = again.kind === 'never' && unsure !== null ? unsure.lastAt : now;
      const nextTry = now + UNSURE_RETRY_MS * 2 ** (tries - 1);
      return { is: 'waiting', nextTry, hold: 'service', roomAt: null, unsure: { tries, lastAt } };
    }
  };

  /** Pictures and texts of reports that are in no list: the app was closed between writing the two. */
  const tidy = async (): Promise<void> => {
    if (tidied) return;
    tidied = true;
    for (const id of await deps.requestIds().catch(() => [])) {
      if (find(id) === undefined && !running.has(id)) await deps.removeRequest(id).catch(() => undefined);
    }
  };

  /** One turn of the sweep for one report; answers it when it is through, one way or the other. */
  const work = async (report: WaitingReport): Promise<WaitingReport | null> => {
    const { id, state } = report;
    if (state.is === 'sent' && deps.now() - state.at > SENT_KEPT_MS) await forget(id);
    if (state.is === 'sent' || state.is === 'refused') return null;
    if (state.is === 'waiting' && state.nextTry > deps.now()) return null;

    const unsure = unsureOf(report);
    const finish = async (next: WaitingReport['state']): Promise<WaitingReport | null> => {
      await setState(id, next).catch(() => undefined);
      if (next.is === 'sent') await deps.removeRequest(id).catch(() => undefined);
      return next.is === 'sent' || next.is === 'refused' ? { ...report, state: next } : null;
    };
    if (unsure !== null && (unsure.tries >= MOST_UNSURE_TRIES || deps.now() - unsure.lastAt > UNSURE_SENT_FOR_MS)) {
      return finish({ is: 'refused', why: { kind: 'gaveUp' }, mayBePosted: true });
    }
    const request = await deps.readRequest(id).catch(() => null);
    if (request === null) return finish({ is: 'refused', why: { kind: 'unreadable' }, mayBePosted: unsure !== null });
    try {
      // Not written down, not sent: closing the app now would otherwise look like no try at all.
      await setState(id, { is: 'sending', at: deps.now(), unsure });
    } catch {
      const nextTry = deps.now() + STORAGE_RETRY_MS;
      await setState(id, { is: 'waiting', nextTry, hold: 'service', roomAt: null, unsure }).catch(() => undefined);
      return null;
    }
    return finish(await attempt(id, request, unsure));
  };

  return {
    list: load,

    /** Sends a report the person just confirmed, or keeps it. */
    async send(request: FeedbackRequest): Promise<SendOutcome> {
      const id = deps.newId();
      const at = deps.now();
      const report: WaitingReport = {
        id,
        title: request.title,
        createdAt: at,
        state: { is: 'sending', at, unsure: null },
      };
      running.add(id);
      try {
        let kept = true;
        try {
          await load();
          await deps.writeRequest(id, request);
          await change((current) => [...current, report]);
        } catch {
          kept = false;
          if (find(id) !== undefined) await takeOut(id).catch(() => undefined);
          await deps.removeRequest(id).catch(() => undefined);
        }
        let failure = '';
        const state = await attempt(id, request, null, (message) => {
          failure = message;
        });
        if (state.is === 'waiting' && kept) {
          await setState(id, state).catch(() => undefined);
          return { kind: 'waiting', report: { ...report, state } };
        }
        // The answer is on the screen, and after a refusal the text still is.
        if (kept) await forget(id);
        if (state.is === 'sent') return { kind: 'sent', issue: state.issue };
        if (state.is === 'refused') return { kind: 'refused', message: failure };
        return { kind: 'notKept', message: failure, mayBePosted: state.is === 'waiting' && state.unsure !== null };
      } finally {
        running.delete(id);
      }
    },

    /** Sends what is due, one report after the other, and answers those that are through. */
    async sweep(): Promise<WaitingReport[]> {
      if (sweeping) return [];
      sweeping = true;
      const through: WaitingReport[] = [];
      try {
        const ids = (await load()).map((report) => report.id);
        await tidy();
        for (const id of ids) {
          // As it is now: it may have been cancelled or sent while an earlier one was posted.
          const report = find(id);
          if (report === undefined || running.has(id)) continue;
          running.add(id);
          try {
            const done = await work(report);
            if (done !== null) through.push(done);
          } finally {
            running.delete(id);
          }
        }
      } finally {
        sweeping = false;
      }
      return through;
    },

    /** Takes a report out, so it is not sent any more, and answers its text. Throws when the phone's storage fails. */
    async cancel(id: string): Promise<CancelOutcome> {
      await load();
      if (running.has(id)) return { kind: 'busy' };
      const report = find(id);
      if (report === undefined) return { kind: 'gone' };
      if (report.state.is === 'sent') return { kind: 'sent', issue: report.state.issue };
      running.add(id);
      try {
        const request = await deps.readRequest(id).catch(() => null);
        // First what is sent: without it nothing can go out, whatever becomes of the list.
        await deps.removeRequest(id);
        await takeOut(id).catch(() => undefined);
        return { kind: 'cancelled', request, mayBePosted: mayBePosted(report) };
      } finally {
        running.delete(id);
      }
    },

    /** Clears a sent report from the list once its link was opened. */
    async dismiss(id: string): Promise<void> {
      await load();
      if (find(id)?.state.is === 'sent') await forget(id);
    },

    /** When the next report is due, or null when none waits. */
    async nextDue(): Promise<number | null> {
      const due = (await load()).flatMap(({ id, state }) => {
        if (running.has(id)) return [];
        return state.is === 'waiting' ? [state.nextTry] : state.is === 'sending' ? [deps.now()] : [];
      });
      return due.length === 0 ? null : Math.min(...due);
    },
  };
}
