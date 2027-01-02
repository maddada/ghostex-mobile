/**
 * Session-open timing marks: how long a tap on a session row takes to reach the screen, the
 * cached transcript, the first live chat read and the attached terminal.
 *
 * The phone has no diagnostic log areas like the desktop's Debugging page, so the marks print
 * only in development builds (`__DEV__`, Metro and `adb logcat -s ReactNativeJS`), one line per
 * stage: `[session-open] <machineId>:<sessionId> cachedPaint +84ms`. Each stage prints once per
 * tap; a stage reached without a tap in front of it (a reopened tab, a chat that was already
 * mounted) prints nothing.
 */

import { netEvent, netSpan, type NetSpan } from '../netlog/netlog';

export type SessionOpenStage = 'navigate' | 'mounted' | 'bootRead' | 'coreAnswer' | 'cachedPaint' | 'livePaint' | 'terminalOpen';

type OpenTrace = {
  startedAt: number;
  seen: Set<SessionOpenStage>;
  answer: NetSpan;
  answered: NetSpan;
  painted: NetSpan;
  live: NetSpan;
  older: NetSpan;
};

const traces = new Map<string, OpenTrace>();

/** Starts a trace for `sessionKey` (`${machineId}:${sessionId}`), replacing an older one. */
export function markSessionOpenTap(sessionKey: string): void {
  const machineId = sessionKey.slice(0, sessionKey.indexOf(':'));
  const left = traces.get(sessionKey);
  left?.answer.end('cancelled');
  left?.answered.end('cancelled');
  left?.painted.end('cancelled');
  left?.live.end('cancelled');
  left?.older.end('cancelled');
  netEvent(machineId, 'chat.open');
  traces.set(sessionKey, {
    startedAt: Date.now(),
    seen: new Set(),
    answer: netSpan(machineId, 'core.answer'),
    answered: netSpan(machineId, 'chat.answer'),
    painted: netSpan(machineId, 'chat.painted'),
    live: netSpan(machineId, 'chat.live'),
    older: netSpan(machineId, 'chat.olderRows'),
  });
  if (__DEV__) console.info(`[session-open] ${sessionKey} tap`);
}

/**
 * The first answer of the computer itself is in the app, not worked in yet: up to here it is the computer and the line,
 * from here on the phone. `core.answer` before it is the phone's own chat core, which answers the start.
 */
export function markSessionAnswer(sessionKey: string, kind: 'read' | 'stream', bytes?: number): void {
  traces.get(sessionKey)?.answered.end('ok', { kind, bytes });
}

/** The rows above the last ones a chat opened with are in too, and what they were: nothing for one that was whole. */
export function markOlderRows(sessionKey: string, later: { rows: number; bytes: number; pages: number }): void {
  traces.get(sessionKey)?.older.end('ok', later);
}

export function markSessionOpen(sessionKey: string, stage: SessionOpenStage): void {
  const trace = traces.get(sessionKey);
  if (trace === undefined || trace.seen.has(stage)) return;
  trace.seen.add(stage);
  if (stage === 'mounted') netEvent(sessionKey.slice(0, sessionKey.indexOf(':')), 'chat.mounted');
  if (stage === 'coreAnswer') trace.answer.end('ok');
  // The rows are on screen with the frame after this one.
  if (stage === 'cachedPaint' || stage === 'livePaint') requestAnimationFrame(() => trace.painted.end('ok'));
  if (stage === 'livePaint') {
    // A chat that ran already has its answer since before the tap.
    trace.answered.end('ok', { kind: 'before' });
    requestAnimationFrame(() => trace.live.end('ok'));
  }
  if (__DEV__) console.info(`[session-open] ${sessionKey} ${stage} +${Date.now() - trace.startedAt}ms`);
}
