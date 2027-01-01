/** What is folded in and out in Gx Air's list, kept on this phone; and whether Gx Air is the look that shows. */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';

import { foldAll } from '../inbox/foldAll';
import { useSettingsStore } from '../settings/store';

const STORAGE_KEY = 'gxAir.folds';

type AirFolds = {
  /** The projects that are folded out (`AirProject.key`). */
  open: readonly string[];
  archivedOpen: boolean;
  /** The groups that are folded (`AirGroup.key`). */
  folded: readonly string[];
  /** Those that were open when all were folded, which the next press opens again. */
  openBefore: readonly string[];
  hydrate: () => Promise<void>;
  foldProject: (key: string) => void;
  foldArchived: () => void;
  foldGroup: (key: string) => void;
  /** Folds every group, or opens those again that were open (../inbox/foldAll.ts). */
  foldAllGroups: (keys: readonly string[]) => void;
};

export const useAirFolds = create<AirFolds>()((set, get) => {
  const save = (next: Partial<Pick<AirFolds, 'open' | 'archivedOpen' | 'folded' | 'openBefore'>>): void => {
    set(next);
    const { open, archivedOpen, folded, openBefore } = get();
    const saved = JSON.stringify({ open, archivedOpen, folded, openBefore });
    void AsyncStorage.setItem(STORAGE_KEY, saved).catch(() => undefined);
  };
  const flipped = (keys: readonly string[], key: string): string[] =>
    keys.includes(key) ? keys.filter((entry) => entry !== key) : [...keys, key];
  return {
    open: [],
    archivedOpen: false,
    folded: [],
    openBefore: [],
    hydrate: async () => {
      try {
        const saved = JSON.parse((await AsyncStorage.getItem(STORAGE_KEY)) ?? '{}') as Record<string, unknown>;
        const keys = (value: unknown): string[] =>
          Array.isArray(value) ? value.filter((key): key is string => typeof key === 'string') : [];
        set({
          open: keys(saved.open),
          archivedOpen: saved.archivedOpen === true,
          folded: keys(saved.folded),
          openBefore: keys(saved.openBefore),
        });
      } catch {
        // Nothing saved: every project is folded, and every group open.
      }
    },
    foldProject: (key) => save({ open: flipped(get().open, key) }),
    foldArchived: () => save({ archivedOpen: !get().archivedOpen }),
    foldGroup: (key) => save({ folded: flipped(get().folded, key) }),
    foldAllGroups: (keys) => {
      const { folded, openBefore } = get();
      const sections = keys.map((key) => ({ key, open: !folded.includes(key) }));
      const { flip, previous } = foldAll(sections, openBefore);
      save({ folded: flip.reduce<readonly string[]>(flipped, folded), openBefore: previous });
    },
  };
});

/** Gx Air shows, not Gx Max: turned on in Settings > General, and switched to. */
export function useGxAirShown(): boolean {
  return useSettingsStore((state) => state.settings.gxAirEnabled && state.settings.gxAirShown);
}
