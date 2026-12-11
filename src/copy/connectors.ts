/**
 * Settings › Connectors on the phone: the Connectors Hub map of a computer's workspace and Connect for its apps, in
 * the words of the computer's Settings > Connectors (apps/desktop/src/app/window/settings_modal/tabs/connectors/ in
 * the Ghostex repo).
 */

import { localized } from '../i18n';

export const ConnectorsCopy = localized({
  computerLabel: 'Computer',
  workspaceLabel: 'Workspace',
  hubSection: 'Connectors Hub',
  hubCaption: 'Connected once in Ghostex for every agent in this workspace.',
  hubEmpty: 'Nothing is connected to the Connectors Hub in this workspace yet.',
  through: (sources: string) => `Through ${sources}`,
  everyAgent: 'Every agent gets it from its own sign-in on the computer.',
  agentsSection: 'Each agent',
  agentsCaption: 'What each agent reaches, and how.',
  agentsEmpty: 'No agent has connectors in this workspace yet.',
  viaHub: (names: string) => `Connectors Hub: ${names}`,
  viaClaudeAi: (names: string) => `claude.ai: ${names}`,
  viaOwn: (names: string) => `Its own settings: ${names}`,
  ownWins: (names: string) => `Uses its claude.ai connector instead of the hub's: ${names}`,
  getsHub: 'Gets the Connectors Hub.',
  nativeOnly: 'Gets the Connectors Hub in Native chats only.',
  noHub: 'Gets nothing from the Connectors Hub.',
  signInsHidden:
    'Claude logins are hidden: Ghostex may not read agent sign-ins. Allow it in Accounts, under What Ghostex reads.',
  twoWaysSection: 'Reached 2 ways',
  twoWaysCaption: 'These reach an agent twice. Keep one way on your computer, in Settings › Connectors › Map.',
  twoWaysLine: (agent: string, ways: string) => `${agent}: ${ways}`,
  wayHub: 'Connectors Hub',
  wayClaudeAi: 'claude.ai',
  wayOwn: 'its own settings',
  connectSection: 'Connect apps',
  connectCaption: 'Connect opens the sign-in in your browser. The app joins the Connectors Hub once you finish.',
  connectRow: 'Not connected. Opens in your browser.',
  connectFoundRow: (agent: string) => `${agent} has it in its own settings. Opens in your browser.`,
  connectOpening: 'Opening…',
  connectFailed: "Couldn't connect",
  composioOut: "Composio isn't signed in",
  composioOutDetail: 'Sign in on your computer, in Settings › Connectors › Sources. Then connect apps here.',
  composioUnreadable: 'Composio needs a new sign-in',
  composioUnreadableDetail:
    'Sign in again on your computer, in Settings › Connectors › Sources. That sign-in finishes on the computer.',
  mainThere: (computer: string) => `Sign-ins live on ${computer}, the main computer for connectors.`,
  mainPaused: 'Connectors are paused',
  readFailed: "Couldn't read connectors",
  tryAgain: 'Try again',
  noComputers: 'Turn on Connectors on a computer, in Settings › Extensions › Experimental, to see it here.',
  rulesNote: 'Ask, Allow and Never rules are on your computer, in Settings › Connectors › Rules.',
});
