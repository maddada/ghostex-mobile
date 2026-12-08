/**
 * The mark that shows "Ghostex in one minute" once (`GhostexTourSheet`): set when the first
 * computer is added to a phone that had none (the machines store's `addMachine`), taken when the
 * sheet shows.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

const PENDING_STORAGE_KEY = 'ghostex.tourPending.v1';

/** The first computer was just added: show the tour once. */
export function queueGhostexTour(): void {
  void AsyncStorage.setItem(PENDING_STORAGE_KEY, 'true').catch(() => {});
}

/**
 * Whether the tour waits to be shown; clears the mark, so it shows once even if the app closes
 * while it is open. Unreadable storage reads as no.
 */
export async function takeGhostexTourPending(): Promise<boolean> {
  try {
    if ((await AsyncStorage.getItem(PENDING_STORAGE_KEY)) !== 'true') return false;
    await AsyncStorage.removeItem(PENDING_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}
