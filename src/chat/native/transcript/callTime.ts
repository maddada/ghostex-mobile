/**
 * How long a tool call has run, counted up while it runs (desktop `live_time` in `native_chat/tool_card.rs`): the core
 * writes the time of a finished call, and for one still running only when it started.
 */

import { useEffect, useState } from 'react';

import { useChatShown } from '../chatShown';
import { useRowOnScreen } from './rowsOnScreen';

/** "0.1s", "14.3s", "2m 5s", "1h 4m" (gx-chat-core `tool_duration_label`): the time on a card's header. */
export function durationLabel(ms: number): string {
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 3600) {
    const rest = seconds % 60;
    return rest > 0 ? `${Math.floor(seconds / 60)}m ${rest}s` : `${Math.floor(seconds / 60)}m`;
  }
  const minutes = Math.floor((seconds % 3600) / 60);
  return minutes > 0 ? `${Math.floor(seconds / 3600)}h ${minutes}m` : `${Math.floor(seconds / 3600)}h`;
}

/** "30ms", "1.2s", "41s", "1m 4s" (gx-chat-core `tool_time_label`): the time on a call's own row. */
export function callLabel(ms: number): string {
  if (ms < 1000) return `${Math.max(1, ms)}ms`;
  if (ms >= 10_000 && ms < 60_000) return `${Math.round(ms / 1000)}s`;
  return durationLabel(ms);
}

/** What a call started at `startedAt` shows at `now`: whole seconds, and nothing in the first one. */
export function runningTime(startedAt: number, now: number, label: (ms: number) => string): string {
  const ran = Math.floor(Math.max(0, now - startedAt) / 1000) * 1000;
  return ran < 1000 ? '' : label(ran);
}

/** The finished `time`, or while there is none the time since `startedAt`, one step a second where someone sees it. */
export function useCallTime(time: string, startedAt: number | null, label: (ms: number) => string): string {
  const seen = [useChatShown(), useRowOnScreen()].every(Boolean);
  const start = time.length > 0 ? null : startedAt;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (start === null || !seen) return undefined;
    let timer: ReturnType<typeof setTimeout>;
    const step = () => {
      const at = Date.now();
      setNow(at);
      timer = setTimeout(step, Math.max(50, 1000 - (Math.max(0, at - start) % 1000)));
    };
    step();
    return () => clearTimeout(timer);
  }, [start, seen]);
  return start === null ? time : runningTime(start, now, label);
}
