/**
 * Why an account shows no usage, or old usage, in the app's language. The computer sends the finished English sentence,
 * with an age, a name or a number already in it, so the sentence itself is no key to look up: `SENTENCES` holds the
 * ones it writes, `{name}` standing for what it filled in. One that is not listed shows as it came.
 * SEE-ALSO: packages/i18n/src/sent.rs of the computer's app (the same sentences and the same way to find them).
 */
import { fill } from './fill';
import { t } from './index';

const SENTENCES = [
  'Usage could not be read yet. Ghostex keeps trying.',
  'Usage could not be read. Ghostex keeps trying.',
  'Usage could not be refreshed. Showing the last reading; Ghostex keeps trying.',
  "Usage can't be read until this login renews its access, the next time it is used. Ghostex keeps trying.",
  'This login uses an API key, so it has no subscription usage limits.',
  'The saved login could not be read from the Keychain. Unlock it and refresh.',
  "Usage comes from {computer}, which hasn't sent any yet.",
  "A long-lasting token can't read its own usage.",
  'Sign in again to refresh account usage.',
  'Sign in again to read usage.',
  'Usage requests are temporarily limited. Ghostex will try again.',
  'Usage could not be refreshed. Ghostex will try again.',
  'The usage service returned an invalid response.',
  "Ghostex isn't allowed to read your Claude and Codex sign-ins. Allow it in Settings > Accounts.",
  "The saved login's folder can't be found. Reconnect this account.",
  "The saved login can't be read. Reconnect this account.",
  "This account's login identity changed. Reconnect it.",
  'Codex reported no usage limits for this account.',
  'Usage is from {age} ago. Refreshing has failed since then; Ghostex keeps trying.',
  'Usage is from {age} ago. This login renews its access the next time it is used; Ghostex keeps trying.',
  "Usage is from {age} ago. {computer} sends it, and hasn't sent a newer one.",
  "Usage is from {age} ago. A long-lasting token can't read its own usage.",
  'Usage is from {age} ago, read on {computer}. It updates when a chat uses this account or {computer} is on.',
  'Usage is from {age} ago. It updates when a chat uses this account.',
  "Ghostex doesn't read this account's usage while it's hidden from the sidebar.",
  "The hub can't be reached ({error}). Check that it is running and its address is right.",
  'The hub refused the management key.',
  "The hub's management API refused Ghostex. It answers this computer only when remote management is allowed in the hub's config, or when the hub runs here.",
  "The hub's management API refused Ghostex ({error}). It answers this computer only when remote management is allowed in the hub's config, or when the hub runs here.",
  'The hub returned not found (HTTP 404): {error}.',
  "The hub's management API is turned off or this hub is older than v8. Set a secret-key under management in its config.",
  "The hub's management API answered with an error (HTTP {status}).",
  "The hub's management API answered with an error (HTTP {status}): {error}.",
  "{provider} refused this account's login. Sign it in again on the hub.",
  '{provider} is limiting usage reads. Ghostex tries again in 30 minutes.',
  "The hub couldn't read this account's usage.",
  '{provider} usage is unavailable right now (HTTP {status}). Ghostex tries again later.',
  '{provider} usage is unavailable right now (HTTP {status}). Ghostex tries again shortly.',
  '{provider} could not be reached ({error}).',
  'This Cursor account has no active plan.',
  "Cursor didn't report this plan's usage.",
  'This GitHub account has no Copilot plan.',
  "Copilot didn't report a limit for this plan.",
  "Ghostex couldn't read Grok Build's sign-in on this computer.",
  "Grok Build's sign-in file on this computer can't be read.",
  "This Grok Build sign-in is a team's, which has no personal usage limit.",
  "Grok Build didn't report this plan's usage.",
  "Ghostex couldn't update the Grok Build account.",
  "The Antigravity CLI isn't installed on this computer. Install it, then try again.",
  'The Antigravity CLI stopped as soon as it started. Ghostex tries again later; Details shows what it said.',
  'The Antigravity CLI stopped as soon as it started. Check that it works in a terminal, then try again.',
  "The Antigravity CLI couldn't start. Check that it works in a terminal, then try again.",
  "The Antigravity CLI didn't answer in time. Try again in a moment.",
  "Ghostex couldn't prepare the folder it reads Antigravity usage in.",
  'Antigravity usage works only on Linux, macOS and Windows computers.',
  "Ghostex couldn't save the Antigravity account details. Refresh usage to try again.",
  'Ghostex couldn’t read usage with the saved Antigravity login. Try signing in with a system keyring (Secret Service).',
  'This computer has Antigravity CLI {version}, and Ghostex needs {wanted} or newer. Update Antigravity to {wanted} or newer (Settings > Updates), then try again.',
  "Ghostex couldn't read which Antigravity CLI version this computer has, and it needs {wanted} or newer. Update Antigravity to {wanted} or newer (Settings > Updates), then try again.",
  'Could not read your accounts. Try refreshing.',
  'Install {tool} in Settings > Accounts first.',
  'Could not start {tool}.',
  '{tool} did not finish reading your accounts. Try refreshing.',
  '{tool} could not read your accounts. Try refreshing, or update it in Settings > Accounts.',
  "{tool} sent an answer Ghostex can't read. Update it in Settings > Accounts.",
  'Update {tool}; its account interface is unsupported.',
  'This account needs to sign in again. Reconnect it.',
  'No saved login was found for this account. Reconnect it.',
  'The saved login belongs to a different account. Reconnect this account.',
  'A session on this account reported that its one-year sign-in no longer works. Approve it again on {computer}.',
  "This account's sign-in ended, and its one-year one no longer works. Sign in again.",
  'Reset expiry details are unavailable.',
  'A session on this account reported that its login expired. Reconnect it to use it again.',
  'The usage reading arrived incomplete.',
  "Grok Build isn't signed in on this computer. Sign it in from Settings > Accounts.",
  "Grok Build's sign-in on this computer has expired. Open Grok Build so it renews it, then Refresh.",
  'Its sign-in stopped working. Sign in again.',
  'Ghostex no longer reads Gemini usage. Add Antigravity instead: its usage comes from the Antigravity CLI on this computer.',
  'Ghostex no longer reads Gemini usage, so it deleted your Gemini sign-in. Add Antigravity in Settings > Accounts to see its usage.',
  'The Antigravity CLI on this computer is signed out. Sign in to Antigravity, then try again.',
  "Ghostex couldn't read Antigravity usage. Try again in a moment.",
  "The hub can't use this account. Sign it in again on the hub.",
];

/** What the computer writes behind another sentence: whether the login of an account that needs to sign in could be restored. */
const ADDED = [
  'Ghostex found no copy of this login on this computer to restore.',
  'Ghostex found only the saved copy of this login, and it is signed out too.',
  'Ghostex restored the newer copy of this login it found, and that one is signed out too.',
  'A newer copy of this login is in use by a running Claude; Ghostex restores it once that Claude stops.',
];

/** An age as the computer writes it (3 hours, 1 day, under a minute), short enough to fit every sentence. */
function ageWords(age: string): string {
  const [count = '', unit = ''] = age.split(' ');
  if (count === 'under') return fill('{count}m', { count: '<1' });
  if (/^minutes?$/u.test(unit)) return fill('{count}m', { count });
  if (/^hours?$/u.test(unit)) return fill('{count}h', { count });
  if (/^days?$/u.test(unit)) return fill('{count}d', { count });
  return age;
}

/** What stands in `text` at each `{name}` of `sentence`, or null when it is another sentence. */
function filledIn(sentence: string, text: string): Record<string, string> | null {
  const names: string[] = [];
  const pattern = sentence
    .split(/(\{\w+\})/u)
    .map((part) => {
      const name = /^\{(\w+)\}$/u.exec(part)?.[1];
      if (name === undefined) return part.replace(/[$()*+.?[\\\]^{|}]/gu, '\\$&');
      if (names.includes(name)) return `\\k<${name}>`;
      names.push(name);
      return `(?<${name}>.+?)`;
    })
    .join('');
  return new RegExp(`^${pattern}$`, 'su').exec(text)?.groups ?? null;
}

export function usageReason(text: string): string {
  const added = ADDED.find((sentence) => text.endsWith(sentence));
  if (added !== undefined) {
    const first = text.slice(0, -added.length).trimEnd();
    return first.length === 0 ? t(added) : `${usageReason(first)} ${t(added)}`;
  }
  const own = t(text);
  if (own !== text) return own;
  // The longest one that fits: a short sentence also fits what a longer one says.
  let found: { sentence: string; values: Record<string, string> } | null = null;
  for (const sentence of SENTENCES) {
    if (t(sentence) === sentence || sentence.length <= (found?.sentence.length ?? 0)) continue;
    const values = filledIn(sentence, text);
    if (values !== null) found = { sentence, values };
  }
  if (found === null) return text;
  const { age } = found.values;
  return fill(found.sentence, age === undefined ? found.values : { ...found.values, age: ageWords(age) });
}
