/**
 * How the user last looked at the Library: thumbnails or details, the grouping and the order.
 *
 * CDXC:Library 2026-12-30 DECISION:
 * User: "Default to grouping by day sorted most recent to least recent thumbnails view please / but we remember what the user picked".
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';

import type { LibraryGroup, LibrarySort } from './api';

const STORAGE_KEY = 'library.v1';

export const LIBRARY_GROUPS: readonly LibraryGroup[] = ['day', 'project', 'kind', 'none'];
export const LIBRARY_SORTS: readonly LibrarySort[] = ['newest', 'oldest', 'name', 'size'];

type Picks = { details: boolean; group: LibraryGroup; sort: LibrarySort };

const DEFAULTS: Picks = { details: false, group: 'day', sort: 'newest' };

/** `ready` once the saved picks are read. */
export const useLibraryPicks = create<Picks & { ready: boolean }>()(() => ({ ...DEFAULTS, ready: false }));

export async function loadLibraryPicks(): Promise<void> {
  if (useLibraryPicks.getState().ready) return;
  let saved: Partial<Record<keyof Picks, unknown>> = {};
  try {
    const parsed: unknown = JSON.parse((await AsyncStorage.getItem(STORAGE_KEY)) ?? '{}');
    if (typeof parsed === 'object' && parsed !== null) saved = parsed;
  } catch {
    // Unreadable picks are the usual ones.
  }
  useLibraryPicks.setState({
    ready: true,
    details: saved.details === true,
    group: LIBRARY_GROUPS.find((group) => group === saved.group) ?? DEFAULTS.group,
    sort: LIBRARY_SORTS.find((sort) => sort === saved.sort) ?? DEFAULTS.sort,
  });
}

export function pickLibrary(change: Partial<Picks>): void {
  useLibraryPicks.setState(change);
  const { details, group, sort } = useLibraryPicks.getState();
  void AsyncStorage.setItem(STORAGE_KEY, JSON.stringify({ details, group, sort })).catch(() => undefined);
}
