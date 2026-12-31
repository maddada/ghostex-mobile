/**
 * App foreground/background lifecycle: when the app returns to the
 * foreground, re-establish machine connections and reattach any terminal
 * agent tabs whose native entries died while backgrounded, so the user should never
 * have to tap "Reconnect" after simply reopening the app.
 *
 * The same lifecycle runs the app's one mobile-summary poll (`src/inventory/summaryRefresh.ts`):
 * in the foreground with a machine selected, on every screen.
 *
 * Foreground/background is also what flips attach tabs between the zmx
 * visible and hidden client states; that policy lives in
 * `src/terminal/zmxDisplay.ts`, which watches AppState itself.
 */

import { hydrateAppLog, logAppEvent, setStoredLogScrubber } from './appLog';
import { runStartupStorageCleanup } from './storageCleanup';
import { hydrateProjectIcons } from '../inventory/projectIcons';
import { flushCachedInventories } from '../inventory/cacheStorage';
import { AppState, type AppStateStatus } from 'react-native';

import { Platform } from 'react-native';
import { GhostexNative } from '../../modules/ghostex-native/src';
import { INVENTORY_POLL_INTERVAL_MS, useInventoryStore } from '../inventory/store';
import { startSummaryRefresh } from '../inventory/summaryRefresh';
import { selectedMachine, useMachinesStore } from '../machines/store';
import { startConnectionHealth } from '../machines/connectionHealth';
import { recoverConnections } from './autoReconnect';
import { networkChangesHeard, reportsNetworkAtStart, START_REPORT_MS } from './networkChanges';
import { formatDuration, noteAppState } from './foregroundClock';
import { sendWaitingReports } from '../feedback/feedbackOutbox';
import { hasNetFeature } from '../remote/netFeatures';
import { newMoment } from '../netlog/moments';
import { netEvent } from '../netlog/netlog';
import { appBuildLine, scrubLogText } from '../feedback/logExport';

let installed = false;

/** Back in front after `awayMs` in the background (null when unknown). */
export function handleAppBecameActive(awayMs: number | null = null): void {
  newMoment();
  netEvent(null, 'app.resume', { awayMs });
  recoverConnections('back in front', undefined, awayMs);
}

export function initAppLifecycle(): void {
  if (installed) return;
  installed = true;
  setStoredLogScrubber((text) => scrubLogText(text));
  void hydrateProjectIcons();
  void hydrateAppLog().then(() => logAppEvent('App: started', appBuildLine()));
  // Defer cache and AsyncStorage sweeps so startup rendering and connections finish first.
  setTimeout(() => {
    void runStartupStorageCleanup().catch(() => undefined);
    void sendWaitingReports();
  }, 5_000);
  let last: AppStateStatus = AppState.currentState as AppStateStatus;
  AppState.addEventListener('change', (next) => {
    const cameFromBackground = last === 'background' || last === 'inactive';
    const away = noteAppState(next);
    if (next !== last && (next === 'active' || next === 'background'))
      logAppEvent(
        next === 'active'
          ? `App: in front${away === null ? '' : ` after ${formatDuration(away)} in the background`}`
          : 'App: in the background',
      );
    last = next;
    if (next === 'background') flushCachedInventories();
    if (next === 'active' && cameFromBackground) {
      handleAppBecameActive(away);
      void sendWaitingReports();
    }
  });
  if (networkChangesHeard(Platform.OS, GhostexNative)) {
    let starting = reportsNetworkAtStart(Platform.OS, hasNetFeature('networkKind'));
    setTimeout(() => {
      starting = false;
    }, START_REPORT_MS);
    GhostexNative.addListener('onNetworkChanged', () => {
      const atStart = starting;
      starting = false;
      if (atStart) {
        const inventories = useInventoryStore.getState().inventoriesByMachineId;
        const failed = Object.keys(inventories).filter((id) => inventories[id]?.lastError != null);
        // The phone may have started without a network: a computer that already failed is dialled again.
        if (failed.length > 0) recoverConnections('the network came up', failed);
        return;
      }
      logAppEvent('App: the network changed');
      newMoment();
      netEvent(null, 'net.changed');
      recoverConnections('the network changed', undefined, null, true);
    });
  }
  // Runs for the app's lifetime, like the listeners above. The handle type is whatever the platform's timer
  // returns (React Native's `setInterval` is overloaded, so it is named here rather than inferred).
  startSummaryRefresh<ReturnType<typeof setInterval>>({
    appState: {
      get: () => AppState.currentState ?? 'unknown',
      subscribe: (listener) => {
        const subscription = AppState.addEventListener('change', listener);
        return () => subscription.remove();
      },
    },
    machineSelected: {
      get: () => selectedMachine(useMachinesStore.getState()) !== null,
      subscribe: (listener) => useMachinesStore.subscribe(listener),
    },
    refreshAll: () => void useInventoryStore.getState().refreshAll(),
    setPolling: (polling) => useInventoryStore.getState().setPolling(polling),
    intervalMs: INVENTORY_POLL_INTERVAL_MS,
    timers: {
      setInterval: (run, ms) => setInterval(run, ms),
      clearInterval: (handle) => clearInterval(handle),
    },
  });
  startConnectionHealth();
}
