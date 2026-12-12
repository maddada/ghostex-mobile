/**
 * Settings › Connectors on the phone: the Connectors Hub map of a computer's workspace and Connect for its apps, in
 * the words of the computer's Settings > Connectors (apps/desktop/src/app/window/settings_modal/tabs/connectors/ in
 * the Ghostex repo).
 */

import { localized } from '../i18n';

export const ConnectorsCopy = localized({
  computerLabel: 'Computer',
  workspaceLabel: 'Workspace',
  view: 'View',
  byApp: 'By app',
  byAccount: 'By account',
  account: 'Agent account',
  all: (count: number) => (count === 1 ? 'All accounts' : `All ${count} accounts`),
  specific: 'Specific accounts',
  available: 'Available',
  unavailable: 'No access',
  twice: 'Loads twice',
  shared: 'Shared',
  native: 'Native chats only',
  own: 'Agent settings',
  claude: 'Connected in Claude',
  sharedVia: (names: string) => `Shared through ${names}`,
  appEmpty: 'No apps yet. Choose Add app to see how to connect one.',
  noAccounts: 'No accounts are visible in this workspace.',
  ownWins: 'Claude uses its own connection for those logins. Ghostex skips the shared copy.',
  twiceHint: 'Check both connections on your computer before removing one.',
  ready: 'Already connected for all listed accounts.',
  connectSection: 'Add app',
  pickApp: 'App',
  connectHere: 'Connect through Composio',
  connectOther: 'Use Composio instead',
  onComputer: 'On your computer, open Settings › Connectors › By app › Add app.',
  alternative: 'This shares a connection with this workspace. Sign in using your phone’s browser.',
  fromAgent: 'After connecting, check for a duplicate in the agent’s settings on your computer.',
  more: 'Show setup options',
  less: 'Hide setup options',
  signInsHidden: 'Claude accounts are hidden because Ghostex cannot read agent sign-ins.',
  connectOpening: 'Opening…',
  connectFailed: "Couldn't connect",
  composioOutDetail: 'Sign in on your computer, in Settings › Connectors › Sign-ins. Then connect apps here.',
  composioUnreadableDetail:
    'Sign in again on your computer, in Settings › Connectors › Sign-ins. That sign-in finishes on the computer.',
  mainThere: (computer: string) => `Sign-ins live on ${computer}, the main computer for connectors.`,
  mainPaused: 'Connectors are paused',
  readFailed: "Couldn't read connectors",
  tryAgain: 'Try again',
  noComputers: 'Turn on Connectors on a computer, in Settings › Extensions › Experimental, to see it here.',
  rulesNote: 'Ask, Allow and Never rules are on your computer, in Settings › Connectors › Rules.',
});
