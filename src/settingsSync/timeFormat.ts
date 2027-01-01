/**
 * Settings › General › Time format (`timeFormat`, `always/setting/timeFormat` in
 * `packages/gx-core/src/settings_sync/settings_keys.rs`): "12h" (the default) or "24h", the same on every computer and
 * this phone. src/time/clock.ts reads it and writes every time by it.
 */

import { TIME_FORMAT_SYNC_KEY, useHour24, type TimeFormat } from '../time/clock';
import { editSyncedEntries } from './settingsSync';

export function useTimeFormat(): TimeFormat {
  return useHour24() ? '24h' : '12h';
}

export async function setTimeFormat(format: TimeFormat): Promise<void> {
  await editSyncedEntries([[TIME_FORMAT_SYNC_KEY, format]]);
}
