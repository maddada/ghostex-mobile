/**
 * Settings › Apps on the phone and its Connect an app, in the words of the desktop's Settings > Devices > Apps and
 * connect window (apps/desktop/src/app/window/connect_app_modal.rs and packages/gx-core/src/outside_apps.rs in the
 * Ghostex repo): the user reads the same before saying yes on either.
 */

import { localized, t } from '../i18n';
import { fill } from '../i18n/fill';
import type { AppLevel } from '../settings/outsideAppsState';

export const OutsideAppsCopy = localized({
  title: 'Apps',
  description: 'Ask Claude, Grok Bot and other apps about your chats, or let them send messages and start chats.',
  noComputer: 'No computer with Apps',
  noComputerDetail: 'Update Ghostex on your computer, then connect other apps here.',
  readFailed: "Couldn't read your apps",
  tryAgain: 'Try again',
  back: 'Apps',
  letIn: 'Let other apps in',
  letInHelp: 'Off closes the address for all of them. On again, they come back by themselves.',
  address: 'Address',
  addressTunnel: "Ghostex's tunnel",
  addressOpening: 'Opening the address…',
  addressNone: 'None yet',
  addressClosed: 'Closed',
  addressGone: 'The address is gone',
  addressGoneDetail: 'With a new one, every app has to be connected again.',
  newAddress: 'Get a new address',
  addressProblem: "Apps can't reach this computer",
  yourApps: 'Your apps',
  connect: 'Connect an app',
  none: 'None yet. Connect Claude, ChatGPT, Grok Bot or another app to ask about your chats from there.',
  loading: 'Looking for your apps…',
  newer: 'Connected by a newer Ghostex. Update Ghostex to change it.',
  failed: "That didn't work",
  notSaved: "Couldn't save it",
  letAppIn: 'Let this app in',
  remove: 'Remove',
  removeHelp: 'It is signed out at once. To use it again, connect it again.',
  save: 'Save',
  itMay: 'It may',
  where: 'Where',
  projectsPicked: 'Projects I pick',
  projectsAll: 'All projects',
  noProjects: 'No projects on this computer yet.',
  onlyLook: 'Only look',
  sendMessages: 'Send messages',
  startChats: 'Start chats',
  pickTitle: 'Use Ghostex in another app',
  anotherApp: 'Another app',
  connectAnother: 'Connect another app',
  theApp: 'the app',
  gettingAddress: 'Getting an address for this computer…',
  runThis: 'Run this in a terminal where it runs:',
  byHand: 'Set it up by hand',
  typeCode: 'Then type the code its sign-in page shows:',
  codeLabel: "Code from the app's sign-in page",
  comesFromTunnel: "The address comes from OpenTunnel, a service Ghostex doesn't run. Only apps you approve get in.",
  comesFromYou: 'The address is yours. Only apps you approve get in.',
  useOwn: 'Use my own address',
  useTunnel: "Use Ghostex's tunnel instead",
  useIt: 'Use it',
  copy: 'Copy',
  copied: 'Copied',
  unusual: "This isn't the app's usual address",
  notices:
    "The app can be told when a chat is done or waits for you, also at a web address it names. The chat's title goes there.",
  allThere: 'All projects, also later ones',
  hadThere: 'What you picked there before',
  notConnected: "It isn't connected right now.",
  visitors: 'Apps of your other computers',
  never: 'It can never say yes for you: merging, permissions, passwords and settings stay with you.',
  deny: "Don't allow",
  approve: 'Approve',
  waiting: 'Waiting for the app to finish signing in…',
  notFinished: "The app didn't finish signing in. Start again there.",
  changeAnyway: 'Change it anyway',
  startAgain: 'Start again',
  done: 'Done',
  cancel: 'Cancel',
});

/** What an app may do at each level, as the desktop says it before a yes. */
const MAY: Record<AppLevel, string> = {
  look: 'See your projects and chats, read their latest messages and your Inbox. What it reads leaves this computer.',
  send: 'Also send messages to your chats and answer their questions. It can ask your chats to do things, also to read files and tell it what is in them. A chat can also reach other projects. Chats that skip permissions, or that Autopilot answers for, take a message only after your yes; chats on Auto take it right away.',
  start:
    'Also send messages to your chats, answer their questions and start new chats, which ask you before they do something. It can ask your chats to do things, also to read files and tell it what is in them. A chat can also reach other projects. Chats that skip permissions, or that Autopilot answers for, take a message only after your yes; chats on Auto take it right away.',
};
export const whatItMay = (level: AppLevel): string => t(MAY[level]);

const TO_ASK: Record<AppLevel, string> = {
  look: 'Ask it what is running in Ghostex, or what waits for you.',
  send: 'Ask it what is running in Ghostex, or to send a message to one of your chats.',
  start: 'Ask it what is running in Ghostex, or to start a chat in one of your projects.',
};
export const whatToAsk = (level: AppLevel): string => t(TO_ASK[level]);

const IN_ROW: Record<AppLevel, string> = {
  look: 'Only look',
  send: 'Look and send messages',
  start: 'Look, send messages and start chats',
};
export const mayInRow = (level: AppLevel): string => t(IN_ROW[level]);

export const connectNamed = (name: string): string => fill('Connect {name}', { name });
export const openNamed = (name: string): string => fill('Open {name}', { name });
export const copyAddressAndOpen = (name: string): string => fill('Copy address and open {name}', { name });
export const copyMessageAndOpen = (name: string): string => fill('Copy message and open {name}', { name });
export const letItUse = (name: string): string => fill('Let {name} use Ghostex on this computer?', { name });
export const isConnected = (name: string): string => fill('{name} is connected', { name });
export const signsInFrom = (host: string): string =>
  fill('That name is what the app calls itself. It signs in from {host}.', { host });
/** What Face ID, the fingerprint or the screen lock says before a yes. */
export const confirmReason = (): string => t('Let another app use Ghostex');
export const unusualHost = (name: string, host: string): string =>
  fill('{name} normally signs in from its own site, not from {host}. Approve only if you know why.', { name, host });
export const proxyHas = (port: number): string =>
  fill('Your proxy has to send this address to 127.0.0.1:{port} on this computer and keep the Host header.', { port });
export const theseCanAgain = (names: string): string =>
  fill("Apps couldn't reach Ghostex until now. With this window open, these can again: {names}.", { names });
export const projectCount = (count: number): string =>
  count === 1 ? t('1 project') : fill('{n} projects', { n: count });
export const onComputer = (name: string): string => fill('On {name}', { name });
export const alsoOn = (name: string): string => fill('also on {name}', { name });
export const overComputer = (name: string): string => fill('Over {name}', { name });
export const signedOut = (): string => t('Signed out, connect it again');

export function usedAgo(now: number, at: number): string {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  if (minutes === 0) return t('Used just now');
  if (minutes < 60) return fill('Used {n} min ago', { n: minutes });
  if (minutes < 1440) return fill('Used {n} h ago', { n: Math.floor(minutes / 60) });
  return fill('Used {n} d ago', { n: Math.floor(minutes / 1440) });
}

/** The computer's own sentences (server/src/outside_apps), in the phone's language where the phone has them. */
const SENT = [
  "Ghostex couldn't get an address for this computer. Check that it is online, then try again.",
  "The tunnel's service no longer knows this computer's address. A new address works, but every app has to be connected again.",
  'This computer has no internet connection. It comes back by itself.',
  "Ghostex can't reach the sharing service right now. It comes back by itself.",
  'Connecting. This takes a few seconds.',
  'Open the Ghostex app on this computer, or pair a phone, first.',
  'This took too long, or another window opened. Start again.',
  'That was wrong too often. Start again.',
  "That code isn't right. 1 try left.",
  "That code isn't right. {left} tries left.",
  'Pick a project first.',
  'This computer asks for Touch ID, Face ID or the password before a yes.',
  "This app isn't connected any more.",
  "{name} can't be reached right now.",
  'Update Ghostex on {name} to use it here.',
  'Agent access is off between this computer and {name}.',
  "That computer isn't connected any more.",
  "{count} apps are connected, and that is the most. Remove one you don't use, then go on here.",
  'Apps come in by your own address. Change that one instead.',
  'Something went wrong. Try again.',
  'A newer Ghostex connected this app. Update Ghostex to change it, or remove it.',
  "It is closed now, but that couldn't be saved ({reason}). It would open again when Ghostex restarts. Free some space, then do it again.",
  "Couldn't save it: {reason}",
  '1 connected app uses the address you have now. With another one, connect them again.',
  '{count} connected apps use the address you have now. With another one, connect them again.',
  "This isn't a web address.",
  'The address must start with https.',
  'Leave the name and password out of the address.',
  'Use the address without a path, such as https://ghostex.example.com.',
  "Apps in the cloud can't reach this address. Use one that works from anywhere.",
  'Send this message to any of your Grok Bots.',
  'Shared with all your Grok Bots.',
  'In Claude, open Customize, then Connectors.',
  'Choose Add custom connector and paste the address.',
  "Claude's Free plan allows one custom connector.",
  'Open chatgpt.com/plugins on the web, then + and Add custom MCP server.',
  'Paste the address and choose OAuth.',
  'Create it as a plugin, then install it.',
  'Open poke.com/integrations/new.',
  'Paste the address and add the integration.',
  'Send this message to Muse.',
  'In Instinct, open Settings, then MCP connections, if your account has it.',
  'Open the Control UI, then + and Plugins, and choose Add MCP server.',
  'Paste the address, and choose Streamable HTTP and OAuth.',
  'Select Sign in for it under Settings, then MCP.',
  'Add ghostex under mcp_servers in ~/.hermes/config.yaml, with the address and auth: oauth.',
  'Run hermes mcp login ghostex.',
  'On another computer, paste the final address back when it asks.',
  'Add a remote MCP server with this address and OAuth.',
] as const;

const templates = SENT.filter((sentence) => sentence.includes('{')).map((sentence) => {
  const names = [...sentence.matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
  const escaped = sentence.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\w+\}/g, '(.+)');
  return { sentence, names, matches: new RegExp(`^${escaped}$`, 's') };
});

export function fromComputer(sentence: string): string {
  for (const template of templates) {
    const found = template.matches.exec(sentence);
    if (found !== null) {
      return fill(template.sentence, Object.fromEntries(template.names.map((name, index) => [name, found[index + 1]])));
    }
  }
  return t(sentence);
}
