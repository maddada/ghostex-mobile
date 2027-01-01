/**
 * How many rows the check of Settings › Devices ended with under its map the last time, and which of them have a second
 * line. A first opening keeps that room while it checks, so nothing under it moves when the answers come. Only the
 * shape is kept on this phone, never what the rows said.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

import { readStartupKey } from '../../app/startupStorage';

export const CHECK_ROWS_STORAGE_KEY = 'settings.devices.checkRows.v1';
/** More rows than this are never kept free. */
const MAX_ROWS = 6;

/** One entry per row: whether it has a second line. */
export type CheckRows = readonly boolean[];

let known: CheckRows | null = null;
let reading = false;

/** Reads the last rows once per run, at the app's start: Devices needs them in its first frame. */
export function loadCheckRows(): void {
  if (reading) return;
  reading = true;
  void readStartupKey(CHECK_ROWS_STORAGE_KEY)
    .then((raw) => {
      known ??= parseCheckRows(raw);
    })
    .catch(() => undefined);
}

export function parseCheckRows(raw: string | null): CheckRows | null {
  try {
    const rows: unknown = raw === null ? null : JSON.parse(raw);
    if (!Array.isArray(rows) || !rows.every((row) => typeof row === 'boolean')) return null;
    return rows.slice(0, MAX_ROWS);
  } catch {
    return null;
  }
}

/** The rows to keep free for `computers` computers: as the last time, else one once there are two to compare. */
export function rowsToCome(computers: number): CheckRows {
  return known ?? (computers > 1 ? [false] : []);
}

export function rememberCheckRows(rows: CheckRows): void {
  if (JSON.stringify(rows) === JSON.stringify(known)) return;
  known = rows;
  void AsyncStorage.setItem(CHECK_ROWS_STORAGE_KEY, JSON.stringify(rows)).catch(() => undefined);
}
