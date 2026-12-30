/**
 * When a computer's connectors start, as its Settings › Connectors shows it: `connectorsStartWhenUsed` (each connector
 * program starts the first time an agent uses it) and `connectorsStartWithEveryChat`, the connectors that start with
 * every chat all the same. The rules are in the Ghostex repo, server/src/connectors/agent/when_used.rs; which
 * connectors run on the computer comes with `/api/readConnectorsMap` (settings/connectors.ts `programs`).
 */

import { chatMachineLink } from '../chat/rust/machine-link';
import type { MachineRecord } from '../machines/store';
import { settingsKnownBy } from './computerVersion';

const CALL_TIMEOUT_MS = 15_000;
/** Ghostex 15.1.0 turned `connectorsStartWhenUsed` on by default (Q3531). */
const DEFAULT_ON_SINCE = '15.1.0';

export type WhenConnectorsStart = {
  whenUsed: boolean;
  /** The connectors that start with every chat while `whenUsed` is on. */
  withEveryChat: string[];
};

type Settings = Record<string, unknown>;

export function parseWhenConnectorsStart(settings: Settings, defaultOn: boolean): WhenConnectorsStart {
  const saved = settings.connectorsStartWhenUsed;
  const names = settings.connectorsStartWithEveryChat;
  return {
    whenUsed: typeof saved === 'boolean' ? saved : defaultOn,
    withEveryChat: Array.isArray(names) ? names.filter((name): name is string => typeof name === 'string') : [],
  };
}

/** The computer's choice, or null when it doesn't answer. */
export async function readWhenConnectorsStart(machine: MachineRecord): Promise<WhenConnectorsStart | null> {
  const answer = await chatMachineLink(machine).rpc('readSharedSettings', {}, CALL_TIMEOUT_MS);
  if (answer.error !== null) return null;
  const settings = (answer.result as { settings?: Settings } | null)?.settings ?? {};
  const defaultOn =
    typeof settings.connectorsStartWhenUsed === 'boolean'
      ? settings.connectorsStartWhenUsed
      : await settingsKnownBy(machine, {}).then((knows) => knows('connectorsStartWhenUsed', DEFAULT_ON_SINCE));
  return parseWhenConnectorsStart(settings, defaultOn);
}

/** Saves what changed; an error message, or null when the computer saved it. */
export async function saveWhenConnectorsStart(
  machine: MachineRecord,
  change: Partial<WhenConnectorsStart>,
): Promise<string | null> {
  const patch: Settings = {};
  if (change.whenUsed !== undefined) patch.connectorsStartWhenUsed = change.whenUsed;
  if (change.withEveryChat !== undefined) patch.connectorsStartWithEveryChat = change.withEveryChat;
  const answer = await chatMachineLink(machine).rpc(
    'dispatchRendererCommand',
    { action: 'updateSettingsPatch', payload: { patch, source: 'mobile:connectors' } },
    CALL_TIMEOUT_MS,
  );
  return answer.error === null ? null : answer.error.message;
}
