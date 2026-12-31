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

type OpenTrace = { startedAt: number; seen: Set<SessionOpenStage>; answer: NetSpan; painted: NetSpan; live: NetSpan };

const traces = new Map<string, OpenTrace>();

/** Starts a trace for `sessionKey` (`${machineId}:${sessionId}`), replacing an older one. */
export function markSessionOpenTap(sessionKey: string): void {
  const machineId = sessionKey.slice(0, sessionKey.indexOf(':'));
  const left = traces.get(sessionKey);
  left?.answer.end('cancelled');
  left?.painted.end('cancelled');
  left?.live.end('cancelled');
  netEvent(machineId, 'chat.open');
  traces.set(sessionKey, {
    startedAt: Date.now(),
    seen: new Set(),
    answer: netSpan(machineId, 'core.answer'),
    painted: netSpan(machineId, 'chat.painted'),
    live: netSpan(machineId, 'chat.live'),
  });
  if (__DEV__) console.info(`[session-open] ${sessionKey} tap`);
}

export function markSessionOpen(sessionKey: string, stage: SessionOpenStage): void {
  const trace = traces.get(sessionKey);
  if (trace === undefined || trace.seen.has(stage)) return;
  trace.seen.add(stage);
  if (stage === 'mounted') netEvent(sessionKey.slice(0, sessionKey.indexOf(':')), 'chat.mounted');
  if (stage === 'coreAnswer') trace.answer.end('ok');
  // The rows are on screen with the frame after this one.
  if (stage === 'cachedPaint' || stage === 'livePaint') requestAnimationFrame(() => trace.painted.end('ok'));
  if (stage === 'livePaint') requestAnimationFrame(() => trace.live.end('ok'));
  if (__DEV__) console.info(`[session-open] ${sessionKey} ${stage} +${Date.now() - trace.startedAt}ms`);
}
