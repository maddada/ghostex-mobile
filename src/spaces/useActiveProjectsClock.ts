/**
 * The clock Active projects is read at (./activeProjects.ts): it moves when a session's hours run out, so a
 * project leaves the list then, with no new summary needed (gx-core `active_projects_until_ms` on the desktop).
 */

import { NavigationContext } from '@react-navigation/native';
import { useContext, useEffect, useMemo, useState } from 'react';

import type { GhostexSession } from '../contract/mobileSummary';
import { nextActiveExpiryMs } from './activeProjects';

export function useActiveProjectsClock(sessions: readonly GhostexSession[], on: boolean): number {
  const navigation = useContext(NavigationContext);
  const [focused, setFocused] = useState(() => navigation?.isFocused() ?? true);
  const [tick, setTick] = useState(Date.now);
  useEffect(() => {
    if (navigation === undefined) return undefined;
    setFocused(navigation.isFocused());
    const onFocus = navigation.addListener('focus', () => {
      setFocused(true);
      setTick(Date.now());
    });
    const onBlur = navigation.addListener('blur', () => setFocused(false));
    return () => {
      onFocus();
      onBlur();
    };
  }, [navigation]);
  const nowMs = useMemo(() => Date.now(), [sessions, tick]);
  useEffect(() => {
    if (!on || !focused) return;
    const next = nextActiveExpiryMs(sessions, nowMs);
    if (next === null) return;
    const timeout = setTimeout(() => setTick(Date.now()), Math.min(Math.max(0, next - Date.now()) + 50, 2_147_483_647));
    return () => clearTimeout(timeout);
  }, [sessions, nowMs, on, focused]);
  return nowMs;
}
