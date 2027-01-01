/**
 * Settings › Agent Permissions and the level sheet after pairing: the same three levels, group names and notice as the
 * computer's Settings > Agent Permissions (apps/desktop/src/app/window/settings_modal/tabs/permissions/level.rs in the
 * Ghostex repo) and its onboarding step.
 */

import { localized } from '../i18n';
import { fill } from '../i18n/fill';
import type { PermissionLevel } from '../settings/permissionLevel';

export const PermissionsCopy = localized({
  title: 'Agent Permissions',
  pageDetail: 'How agents ask before acting on each computer',
  computerLabel: 'Computer',
  levelSection: 'How much agents may do',
  levelCaption: (computer: string) => `How every agent on ${computer} asks before acting.`,
  recommended: 'Recommended',
  custom: 'Custom',
  customNote: (computer: string) =>
    `Some switches on ${computer} no longer match this level. Pick a level to set them all again.`,
  footer:
    'Pairing and Collab approvals always ask. Delete checks, folder trust and exceptions are on the computer, in Settings › Agent Permissions.',
  folderTrustOff: (computer: string) =>
    fill(
      "Also asks before trusting a new folder. To change that, use the Ghostex app on {computer} or connect this phone with that computer's code.",
      { computer },
    ),
  noComputers: 'Pair a computer to set how its agents ask.',
  saving: 'Saving…',
  failed: 'Level not changed',
  savedTitle: 'Permission level set',
  levels: {
    'ask-everything': {
      label: 'Ask for everything',
      asks: 'Asks before edits, file copies, commands, trusting a new folder and leaving plan mode',
    },
    'ask-risky': {
      label: 'Ask for risky things',
      runs: 'Reads, edits, builds and tests in your project',
      asks: 'Asks before risky commands, deletes, files outside your project and leaving plan mode',
    },
    'skip-permissions': {
      label: 'Skip permissions',
      runs: 'Edits, copies files, runs commands, trusts folders and leaves plan mode without asking',
      checked: 'In Native chats, the supervisor model checks deletes first',
      asks: 'Pairing, sharing and secrets still ask',
    },
  } satisfies Record<PermissionLevel, { label: string; runs?: string; checked?: string; asks: string }>,
  notice: {
    title: 'Turn on Skip permissions?',
    body: 'Agents will edit and copy files, trust your project folders, leave plan mode, and run commands without asking you first.',
    responsibilityLabel: 'Your responsibility',
    responsibility: 'Back up your data and run agents in a sandbox or Cloud Box when working with untrusted code.',
    checkedLabel: 'Still checked',
    checked:
      "Delete commands go to the supervisor model first. Removing your home, system, or project folder is always blocked. This doesn't cover Terminal-based chats.",
    asksLabel: 'Still asks you',
    asks: 'Pairing a phone or computer, Easy Connect, Collab shares, private secret cards, and an agent changing which model threads use, turning on a feature or waking a computer.',
    presence: (ios: boolean) => `Turning this on asks for ${ios ? 'Face ID' : 'your fingerprint'} first.`,
    cancel: 'Cancel',
    confirm: 'Use Skip permissions',
    reason: 'Turn on Skip permissions',
  },
  agentChanges: {
    title: 'What agents did',
    intro: 'What agents changed in Ghostex on this computer.',
    empty: 'Nothing yet. When an agent changes a setting, a feature, a model or a project, it shows here.',
    by: (who: string) => `By ${who}`,
    undoneBy: (who: string) => `Undone by ${who}`,
    undo: 'Undo',
    undoing: 'Undoing…',
    more: (count: number) => `Show ${count} more`,
    fewer: 'Show fewer',
    failed: 'Not undone',
  },
  allowedFolders: {
    title: 'Allowed folders',
    row: 'Folders outside the project where Autopilot may change and delete files.',
    intro: (computer: string) =>
      `Autopilot may change and delete files in these folders on ${computer}, as if they were inside the project.`,
    empty: 'No folders yet. Add one, and Autopilot may clean it up.',
    add: 'Add folder',
    entry: 'New folder',
    placeholder: '~/Library/Caches/my-build-tool',
    remove: (folder: string) => `Remove ${folder}`,
    footer: (computer: string) =>
      `Type a folder's path on ${computer}; ~ is its home folder. Keys, logins and settings files stay protected inside these folders. Agents aren't allowed to add a folder.`,
    refused: "Your home folder and the top folder of the disk can't be allowed. Pick a folder inside them.",
    failed: 'Folders not changed',
  },
  sheet: {
    title: (computer: string) => `How should agents on ${computer} ask?`,
    body: 'Pick a level. You can change it anytime in Settings › Computer › Agent Permissions.',
    continue: 'Continue',
  },
});
