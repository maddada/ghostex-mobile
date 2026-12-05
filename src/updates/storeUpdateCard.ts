/**
 * Whether the Sessions screen shows the "Update the Ghostex app" card: a newer app is in the store (or on
 * GitHub) whose code can't reach this install over the air, and the person has not closed the card for
 * that version.
 *
 * CDXC:Updates 2026-12-06 DECISION: the user approved (Q6 `phone_outdated_nudge`) a dismissible card on
 * Sessions for phones whose app is too old for the newest fixes, linking to the App Store or Google
 * Play: 38% of iPhones and 19% of Android phones ran builds that no longer get over-the-air updates. It
 * shows only for a newer app that must be installed (`useUpdateAction`'s `newApp`; a downloaded
 * over-the-air update stays on the Update button alone), and closing it hides it until a newer version
 * comes out. While it shows, the top bar's Update button steps aside so the same action is not shown
 * twice; it comes back once the card is closed (supplements CDXC:Updates 2026-11-12 in UpdateButton.tsx).
 * SEE-ALSO: src/updates/appUpdateStore.ts (`findNewApp`: what counts as a newer app to install).
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect } from 'react';
import { create } from 'zustand';

import { useUpdateAction, type UpdateAction } from './updateNotice';

const DISMISSED_STORAGE_KEY = 'updates.storeCardDismissedVersion.v1';

type StoreCardState = {
  hydrated: boolean;
  /** The app version whose card the person closed ('' = none). */
  dismissedVersion: string;
};

const useStoreCardStore = create<StoreCardState>(() => ({ hydrated: false, dismissedVersion: '' }));

let hydrating = false;

function hydrate(): void {
  if (hydrating) return;
  hydrating = true;
  void AsyncStorage.getItem(DISMISSED_STORAGE_KEY)
    .then((value) => useStoreCardStore.setState({ hydrated: true, dismissedVersion: value ?? '' }))
    .catch(() => useStoreCardStore.setState({ hydrated: true }));
}

/** Close the card for `version`; a newer version shows it again. */
export function dismissStoreUpdateCard(version: string): void {
  useStoreCardStore.setState({ dismissedVersion: version });
  void AsyncStorage.setItem(DISMISSED_STORAGE_KEY, version).catch(() => undefined);
}

/** The newer app the card offers, or null while it should not show. */
export function useStoreUpdateCard(): Extract<UpdateAction, { kind: 'newApp' }> | null {
  useEffect(hydrate, []);
  const action = useUpdateAction();
  const hydrated = useStoreCardStore((state) => state.hydrated);
  const dismissedVersion = useStoreCardStore((state) => state.dismissedVersion);
  if (!hydrated || action === null || action.kind !== 'newApp') return null;
  if (action.source === 'development' || action.version === dismissedVersion) return null;
  return action;
}
