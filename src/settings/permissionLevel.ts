/**
 * A computer's permission level, read and set from the phone: Ask for everything, Ask for risky
 * things, Skip permissions (Settings > Permissions on the computer).
 *
 * CDXC:Permissions 2026-12-06 DECISION:
 * The user, on the Permissions design page's phone section (Q720 "Yes, build it on the phone"): the phone
 * has Settings › Permissions with a computer picker at the top and the three levels; lowering is one tap,
 * and Skip permissions shows the responsibility notice and then the phone's Face ID or fingerprint check.
 * Pairing a computer that has no level yet asks for one once. Only a computer whose gxserver lists
 * `permissionLevels` gets any of this; an older one keeps the Autopilot page it had.
 * SEE-ALSO: packages/settings-catalog/src/permission_level.rs in the Ghostex repo (the same reading and
 * presets), server/src/settings_agent_writable.rs there (a paired phone may raise the level).
 */

import { chatMachineLink } from '../chat/rust/machine-link';
import type { MachineConnectionTarget } from '../machines/credentials';
import { hasDeviceToken } from '../machines/deviceToken';
import { machineNameById } from '../machines/store';
import { approverKeyPublic, approverKeySign } from '../security/approverKey';

const CALL_TIMEOUT_MS = 12_000;

/** The gxserver capability that says the computer has permission levels. */
export const PERMISSION_LEVELS_CAPABILITY = 'permissionLevels';

export type PermissionLevel = 'ask-everything' | 'ask-risky' | 'skip-permissions';

/** The levels from strictest, the order the page shows them. */
export const PERMISSION_LEVELS: readonly PermissionLevel[] = ['ask-everything', 'ask-risky', 'skip-permissions'];

const LEVEL_KEY = 'agentPermissionLevel';
const CONFIRMED_KEY = 'agentPermissionLevelConfirmedAt';
const ACCEPT_ALL_KEY = 'agentAcceptAllEnabled';
const NEVER_STOP_KEY = 'nativeNeverStopApprovals';
const NEVER_STOP_CONFIRMED_KEY = 'nativeNeverStopApprovalsConfirmedAt';
const TRUST_KEY = 'trustProjectFoldersAutomatically';
const TRUST_CONFIRMED_KEY = 'trustProjectFoldersConfirmedAt';
const PLAN_EXIT_KEY = 'agentApprovePlanExit';
const DELETE_CHECK_KEY = 'agentCheckDeletesWithSupervisor';

type Settings = Record<string, unknown>;

function parseLevel(raw: unknown): PermissionLevel | null {
  return raw === 'ask-everything' || raw === 'ask-risky' || raw === 'skip-permissions' ? raw : null;
}

function rank(level: PermissionLevel): number {
  return PERMISSION_LEVELS.indexOf(level);
}

function filled(raw: unknown): boolean {
  return typeof raw === 'string' && raw.trim() !== '';
}

function skipConfirmed(settings: Settings): boolean {
  return filled(settings[CONFIRMED_KEY]);
}

/** The level a file from before levels stands for, from its Agent approvals switch. */
function legacyLevel(settings: Settings): PermissionLevel | null {
  const acceptAll = settings[ACCEPT_ALL_KEY];
  if (typeof acceptAll !== 'boolean') return null;
  return acceptAll ? 'skip-permissions' : 'ask-everything';
}

/**
 * The computer's level as it counts (permission_level.rs `computer_level`): Skip permissions without its
 * confirmation is Ask for risky things, and with Agent approvals turned off since it is Ask for everything.
 */
export function computerLevel(settings: Settings): PermissionLevel {
  const saved = parseLevel(settings[LEVEL_KEY]);
  if (saved === null) return legacyLevel(settings) ?? 'ask-risky';
  if (saved !== 'skip-permissions') return saved;
  if (settings[ACCEPT_ALL_KEY] === false) return 'ask-everything';
  return skipConfirmed(settings) ? saved : 'ask-risky';
}

/** Whether the computer has never had a level: no level saved and no Agent approvals choice to read one from. */
export function hasNoLevel(settings: Settings): boolean {
  return parseLevel(settings[LEVEL_KEY]) === null && legacyLevel(settings) === null;
}

/**
 * The switches a level sets (permission_level.rs `preset_patch`).
 *
 * CDXC:Permissions 2026-12-29 WHY: a computer refuses the whole request when a phone added with SSH details writes the
 * time folder trust was confirmed, even an empty one, so that phone could not pick Ask for everything. The time is sent
 * only when the level turns trust on; with the switch off, trust is off whatever time is stored.
 *
 * CDXC:Permissions 2026-12-30 WHY: a computer lets only a phone with a token of its own (it scanned the computer's code)
 * turn folder trust on. A phone added with SSH details has none, and its Ask for risky things, the recommended level on
 * the sheet after pairing, was refused as a whole, so that sheet could not be finished. Such a phone leaves the switch
 * as it is (`setsFolderTrust` false) and the level's card says where it is turned on.
 * SEE-ALSO: `refused_keys_for_caller` in server/src/settings_agent_writable.rs in the Ghostex repo.
 */
export function presetPatch(level: PermissionLevel, confirmedAt: string, setsFolderTrust: boolean): Settings {
  const skip = level === 'skip-permissions';
  const trust = level !== 'ask-everything';
  return {
    [LEVEL_KEY]: level,
    ...(skip ? { [CONFIRMED_KEY]: confirmedAt } : {}),
    [ACCEPT_ALL_KEY]: skip,
    [NEVER_STOP_KEY]: skip,
    [NEVER_STOP_CONFIRMED_KEY]: skip ? confirmedAt : '',
    ...(trust ? {} : { [TRUST_KEY]: false }),
    ...(trust && setsFolderTrust ? { [TRUST_KEY]: true, [TRUST_CONFIRMED_KEY]: confirmedAt } : {}),
    [PLAN_EXIT_KEY]: skip,
    [DELETE_CHECK_KEY]: true,
  };
}

function folderTrustOn(settings: Settings): boolean {
  return settings[TRUST_KEY] === true && filled(settings[TRUST_CONFIRMED_KEY]);
}

/**
 * Whether the switches still match the level (`preset_matching`); false shows Custom, as on the computer. For a phone
 * that can't set folder trust, Ask for risky things matches without it: picking the level again would change nothing.
 */
export function matchesPreset(settings: Settings, setsFolderTrust: boolean): boolean {
  const level = computerLevel(settings);
  const preset = presetPatch(level, 'x', setsFolderTrust || level !== 'ask-risky');
  const neverStopOn = settings[NEVER_STOP_KEY] === true && filled(settings[NEVER_STOP_CONFIRMED_KEY]);
  const trustOn = folderTrustOn(settings);
  return Object.entries(preset).every(([key, want]) => {
    switch (key) {
      case LEVEL_KEY:
      case CONFIRMED_KEY:
      case NEVER_STOP_CONFIRMED_KEY:
      case TRUST_CONFIRMED_KEY:
        return true;
      case NEVER_STOP_KEY:
        return neverStopOn === (want === true);
      case TRUST_KEY:
        return trustOn === (want === true);
      default:
        return (settings[key] === true) === (want === true);
    }
  });
}

export type LevelReading =
  | {
      kind: 'values';
      serverId?: string;
      level: PermissionLevel;
      custom: boolean;
      noLevel: boolean;
      /** This phone can turn folder trust on there: it has a token of its own (`presetPatch`). */
      setsFolderTrust: boolean;
      /** Folder trust is off there and this phone can't turn it on: Ask for risky things says so. */
      folderTrustStaysOff: boolean;
    }
  | { kind: 'unsupported'; message: string }
  | { kind: 'failed'; message: string };

/** Reads the computer's level, or says why it can't. */
export async function readPermissionLevel(machine: MachineConnectionTarget): Promise<LevelReading> {
  const computer = machineNameById(machine.id);
  const link = chatMachineLink(machine);
  const route = await link.routeOrRepair();
  if (route === 'legacy') {
    return {
      kind: 'unsupported',
      message: `Update Ghostex on ${computer} to set its permission level from the phone.`,
    };
  }
  if (route !== 'socket') {
    return { kind: 'failed', message: `Couldn't reach Ghostex on ${computer}. Try again in a moment.` };
  }
  const caps = link.capabilities();
  if (caps === null || !caps.includes(PERMISSION_LEVELS_CAPABILITY)) {
    return {
      kind: 'unsupported',
      message: `Update Ghostex on ${computer} to set its permission level from the phone.`,
    };
  }
  const answer = await link.rpc('readSharedSettings', {}, CALL_TIMEOUT_MS);
  if (answer.error !== null) return { kind: 'failed', message: answer.error.message };
  const serverId = (answer.result as { serverId?: unknown } | null)?.serverId;
  const raw = (answer.result as { settings?: unknown } | null | undefined)?.settings;
  const settings = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Settings) : {};
  const setsFolderTrust = await hasDeviceToken(machine.id);
  return {
    kind: 'values',
    ...(typeof serverId === 'string' && serverId ? { serverId } : {}),
    level: computerLevel(settings),
    custom: !matchesPreset(settings, setsFolderTrust),
    noLevel: hasNoLevel(settings),
    setsFolderTrust,
    folderTrustStaysOff: !setsFolderTrust && !folderTrustOn(settings),
  };
}

/** Whether moving from `from` to `to` asks for more trust (Skip permissions needs the notice and Face ID). */
export function raises(from: PermissionLevel, to: PermissionLevel): boolean {
  return rank(to) > rank(from);
}

/**
 * Sets the computer's level. Skip permissions asks for Face ID or the fingerprint here first, through the
 * approver key's own prompt, as "Never stop for approvals" does (security/approvals.ts `setNeverStop`); the
 * caller has already shown the notice. `setsFolderTrust` is the reading's answer the choices were drawn from: a phone
 * that got its own token since then still leaves folder trust as its card said. `stillWanted` is asked after that
 * prompt, before anything is sent. Returns an error message, or null when saved.
 */
export async function savePermissionLevel(
  machine: MachineConnectionTarget,
  level: PermissionLevel,
  reason: string,
  setsFolderTrust: boolean,
  expectedServerId?: string,
  stillWanted?: () => boolean,
): Promise<string | null> {
  if (level === 'skip-permissions') {
    // The key is made on first use; a phone that never approved anything has none yet.
    await approverKeyPublic();
    await approverKeySign(`ghostex-skip-permissions\n${Date.now()}`, reason);
  }
  if (stillWanted?.() === false) return 'Nothing was changed: the request ended meanwhile.';
  const link = chatMachineLink(machine);
  await link.route();
  const trusts = setsFolderTrust && (await hasDeviceToken(machine.id));
  const answer = await link.rpc(
    'dispatchRendererCommand',
    {
      action: 'updateSettingsPatch',
      payload: {
        ...(expectedServerId ? { expectedServerId } : {}),
        patch: presetPatch(level, new Date().toISOString(), trusts),
        source: 'mobile:permissionLevel',
      },
    },
    CALL_TIMEOUT_MS,
  );
  return answer.error === null ? null : answer.error.message;
}
