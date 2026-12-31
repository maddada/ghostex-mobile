/**
 * The phone's waiting feedback reports (outbox.ts holds the rules): kept in this app's private files, sent while
 * Ghostex is open, listed in Send Bug / Feedback.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { uuid } from 'expo';
import { Directory, File, Paths } from 'expo-file-system';
import { AppState, Linking } from 'react-native';
import { create } from 'zustand';

import { showToast } from '../components/common/toastStore';
import { FeedbackCopy } from '../copy';
import { postFeedback, type FeedbackRequest } from './feedbackRelay';
import { type CancelOutcome, createOutbox, mayBePosted, type SendOutcome, type WaitingReport } from './outbox';

const LIST_KEY = 'feedback.waiting.v1';
const FOLDER = 'feedback-waiting';

/** Every report that waits, waited or was refused. */
export const useWaitingReports = create<{ reports: WaitingReport[] }>(() => ({ reports: [] }));

function requestFolder(): Directory {
  const folder = new Directory(Paths.document, FOLDER);
  folder.create({ idempotent: true, intermediates: true });
  return folder;
}

const requestFile = (id: string): File => new File(requestFolder(), `${id}.json`);

const outbox = createOutbox({
  readList: async () => {
    const stored = await AsyncStorage.getItem(LIST_KEY);
    return stored === null ? [] : (JSON.parse(stored) as WaitingReport[]);
  },
  writeList: async (reports) =>
    reports.length === 0 ? AsyncStorage.removeItem(LIST_KEY) : AsyncStorage.setItem(LIST_KEY, JSON.stringify(reports)),
  writeRequest: async (id, request) => {
    const file = requestFile(id);
    file.create({ overwrite: true });
    await file.write(JSON.stringify(request));
  },
  readRequest: async (id) => JSON.parse(await requestFile(id).text()) as FeedbackRequest,
  removeRequest: async (id) => {
    const file = requestFile(id);
    if (file.exists) file.delete();
  },
  requestIds: async () =>
    requestFolder()
      .list()
      .flatMap((entry) => (entry instanceof File ? [entry.name.replace(/\.json$/, '')] : [])),
  post: postFeedback,
  // The system's own random numbers, on Android and iOS; it throws rather than fall back to guessable ones.
  newId: () => `gxfs_${uuid.v4().replaceAll('-', '')}`,
  now: Date.now,
  random: Math.random,
  onChange: (reports) => useWaitingReports.setState({ reports }),
});

/** Sends a reviewed report, or keeps it and answers that it waits. Throws what the user can read. */
export async function sendFeedback(
  request: FeedbackRequest,
): Promise<Extract<SendOutcome, { kind: 'sent' | 'waiting' }>> {
  try {
    const outcome = await outbox.send(request);
    if (outcome.kind === 'refused') throw new Error(outcome.message);
    if (outcome.kind === 'notKept') {
      const next = outcome.mayBePosted ? FeedbackCopy.mayBePosted : FeedbackCopy.notKept;
      throw new Error(`${outcome.message} ${next}`);
    }
    return outcome;
  } finally {
    void planNextSweep();
  }
}

export const cancelWaitingReport = (id: string): Promise<CancelOutcome> => outbox.cancel(id);

export const dismissSentReport = (id: string): Promise<void> => outbox.dismiss(id);

/** When and why a report waits, for its row and right after Send. */
export function waitingLine(report: WaitingReport): string {
  if (mayBePosted(report)) return FeedbackCopy.waitsUnsure;
  if (report.state.is !== 'waiting' || report.state.roomAt === null) return FeedbackCopy.waitsForService;
  const at = new Date(report.state.roomAt);
  const clock = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const when = at.toDateString() === new Date().toDateString() ? clock : FeedbackCopy.tomorrowAt(clock);
  if (report.state.hold === 'day') return FeedbackCopy.waitsForDay(when);
  return report.state.hold === 'ownDay' ? FeedbackCopy.waitsForOwnDay(when) : FeedbackCopy.waitsForMinute(when);
}

/** Why a report is not sent any more. */
export function refusedLine(state: Extract<WaitingReport['state'], { is: 'refused' }>): string {
  if (state.mayBePosted) return `${FeedbackCopy.notSentAnyMore} ${FeedbackCopy.mayBePosted}`;
  return state.why.kind === 'said' ? state.why.text : FeedbackCopy.unreadable;
}

let timer: ReturnType<typeof setTimeout> | null = null;

async function planNextSweep(): Promise<void> {
  const due = await outbox.nextDue().catch(() => null);
  if (timer !== null) clearTimeout(timer);
  timer = null;
  if (due === null || AppState.currentState !== 'active') return;
  // A timer of a day or more is unreliable on a phone; coming back to the front plans it anew anyway.
  const wait = Math.min(Math.max(due - Date.now(), 1_000), 60 * 60 * 1000);
  timer = setTimeout(() => void sendWaitingReports(), wait);
}

/** Sends what is due and tells the person, with the link. Runs at start, back in front and at the next due time. */
export async function sendWaitingReports(): Promise<void> {
  const through = await outbox.sweep().catch(() => []);
  for (const report of through) {
    const { state } = report;
    if (state.is === 'sent') {
      showToast(FeedbackCopy.waitedAndSent(state.issue.issueNumber), {
        action: { label: FeedbackCopy.openIssue, onPress: () => void Linking.openURL(state.issue.issueUrl) },
      });
    } else if (state.is === 'refused') {
      showToast(FeedbackCopy.waitedAndRefused, { error: true });
    }
  }
  await planNextSweep();
}

/** Reads the list for the screen. */
export async function loadWaitingReports(): Promise<void> {
  const reports = await outbox.list().catch(() => []);
  useWaitingReports.setState({ reports });
}
