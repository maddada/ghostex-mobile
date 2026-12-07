/**
 * "Can't reach <computer>" (docs/2026-09-03/mobile-setup/mobile-09-cant-reach.html):
 * the sanitized reason and when the computer was last reached, then one
 * checklist per transport ordered by likelihood. Steps the phone can verify are
 * ticked live, steps with an in-app fix get a button, rarer SSH errors are an
 * accordion of their own for Tailscale (one row per reason: cause, fix and the
 * fix's button), and the primary action is always Retry.
 */

import { useMemo, useEffect, useRef, useState } from 'react';
import { useAppearance, type Appearance } from '../theme/useAppearance';

import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { SafeAreaView } from 'react-native-safe-area-context';

import { GhostexNative } from '../../modules/ghostex-native/src';
import { AGENT_NOT_INSTALLED_SENTENCE, parseAgentNotInstalled } from '../agents/missingAgent';
import {
  formatLogDateTime,
  logEntryBuild,
  logEntryScrubbedText,
  logEntryText,
  useAppLogStore,
  type AppLogEntry,
} from '../app/appLog';
import { Accordion, type AccordionItem } from '../components/common/Collapsible';
import { useScrollToBarEdges } from '../components/common/verticalBar/VerticalBarArea';
import { SetupButton, StatusDot, useSetupText } from '../components/onboarding/SetupPrimitives';
import SshAccessHelpSheet, { SshOsButtons, type SshOs } from '../components/onboarding/SshAccessHelpSheet';
import { CantReachCopy } from '../copy/machines';
import { FailureCopy } from '../copy';
import { isDemoMachine } from '../demo/identity';
import { computerLabel, labelComputers, scrubLogText, scrubbedLogLines } from '../feedback/logExport';
import { scrubPersonalData } from '../feedback/crashReportScrub';
import { summarizeFailure } from '../inventory/client';
import { useInventoryStore } from '../inventory/store';
import { EASY_CONNECT_LABEL, machineTransportLabel, useMachinesStore, type MachineRecord } from '../machines/store';
import type { RootStackParamList } from '../navigation/types';

import { checklistFor, type ChecklistAction, type ChecklistStep } from './cant-reach/checklists';
import { formatRecency } from './machine-form/dates';
import { PrecheckStep, useTailscalePhoneState } from './machine-form/PrecheckList';
import { useFormStyles } from './machine-form/styles';

type Props = NativeStackScreenProps<RootStackParamList, 'CantReach'>;

/** The app's own failure sentences; a reason that is one of them, or opens with one, keeps it as written. */
const OWN_REASONS: ReadonlySet<string> = new Set(Object.values(FailureCopy));

/**
 * The app's own words that the computer's name must not change. Export's filter leaves a name that is one of its
 * placeholder words ("Host", "App", "user") alone everywhere, so where the app writes such a word itself, Copy
 * diagnostics leaves it alone too and stays the text Export writes. Every other name Export replaces in these words as
 * well, so leaving them out of this step changes nothing for it. Sources: the failure sentences (`FailureCopy`, with
 * the WSL sentence where the app has it), the missing-agent sentence after the agent's name (`missingAgent.ts`,
 * `inventory/client.ts`), the filter's placeholders and the app log's cut mark (`crashReportScrub.ts`, `appLog.ts`),
 * and the fixed parts of the app's log lines that hold such a word (`lifecycle.ts`, `inheritedNative.ts`,
 * `duplicateComputers.ts`, `inventory/store.ts`, `connectionTrace.ts`, `connection.ts`).
 */
const OWN_WORDS = [
  ...Object.values(FailureCopy),
  " isn't installed on this computer. Open Agent CLIs to install it, or pick another agent.",
  '<private key>',
  '<private>',
  '<redacted>',
  '<token>',
  '<email>',
  '<host>',
  '<user>',
  '<app>',
  '<ip>',
  '… (cut)',
  'App: started',
  'App: in front',
  'App: in the background',
  'App: the network changed',
  'App: closing ',
  'App: could not list the terminals left from before the restart (',
  '; hidden now, merged the next time the app opens',
  ": sessions read cut off by the phone's own reconnect; reading again",
  ' (app ',
  '; app ',
];

/** Any of `words` as written, the longest first, in a group, so that splitting text at it keeps them. */
function ownWordsPattern(words: readonly string[]): RegExp {
  return new RegExp(
    `(${words
      .filter((one) => one.length > 0)
      .sort((a, b) => b.length - a.length)
      .map(escapeRegExp)
      .join('|')})`,
    'u',
  );
}

const OWN_WORDS_PATTERN = ownWordsPattern(OWN_WORDS);
/** The app's own words but the filter's placeholders, which a start of a cut word stands right before (cutWords). */
const OWN_SENTENCES_PATTERN = ownWordsPattern(OWN_WORDS.filter((words) => !/^<[a-z ]+>$/u.test(words)));

/**
 * What stands right before a number that is a port: an address (`<ip>:2200`, `<private>.lan:2200`, `<redacted>:2200`,
 * `[::1]:2200`, `localhost:2200`, `127.0.0.1:2200`, `0.0.0.0:2200`), a setting (`port=2200`, `"port":2200`,
 * `ssh_port=2200`, `SSH_PORT=2200`, `remotePort=2200`, `Port: 2200`), "port number" or ssh's `-p`.
 */
const PORT_LEAD = [
  String.raw`<(?:private|host|ip|redacted)>[\w.%-]*\]?:`,
  String.raw`\[[^\]\s]*\]:`,
  String.raw`(?<![\w.-])(?:localhost|127\.0\.0\.1|0\.0\.0\.0):`,
  String.raw`(?<![A-Za-z0-9])(?:[A-Za-z0-9]+_)?(?:port|Port|PORT)"?[ \t]*[:=]?[ \t]*(?:number[ \t]+)?"?`,
  String.raw`(?<=[a-z])Port"?[ \t]*[:=]?[ \t]*"?`,
  String.raw`(?<![\w-])-[pP][ \t]*`,
].join('|');

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/**
 * Patterns for data that Export scrubs, used to expand overlapping partial matches in hideRecord:
 * when a computer's private word is part of an email, home path or IP, the whole pattern is replaced
 * first, so Export's filter does not leave behind the parts the word did not cover.
 */
const EMAIL_OVERLAP_PATTERN =
  /(?<![\p{L}\p{N}])[\p{L}\p{N}._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![\p{L}\p{N}])/gu;
const HOME_PATH_OVERLAP_PATTERN = /\/(?:Users|home)\/[^/\s:'"`)]+\//gu;
const IP_OVERLAP_PATTERN = /\b(?:\d{1,3}\.){3}\d{1,3}\b/gu;

/** Expands overlapping patterns: when a private word is part of an email, home path or IP, the whole is replaced. */
function expandOverlaps(text: string, words: readonly string[]): string {
  let result = text;
  // An email whose local part holds a private word becomes <email>, unless its domain holds one too, also inside a
  // longer word; that email is left to the whole-word replacement in hideRecord (see below).
  result = result.replace(EMAIL_OVERLAP_PATTERN, (email) => {
    const atIndex = email.indexOf('@');
    if (atIndex < 0) return email;
    const localPart = email.slice(0, atIndex).toLowerCase();
    const domain = email.slice(atIndex + 1).toLowerCase();
    let localHasPrivate = false;
    let domainHasPrivate = false;
    for (const word of words) {
      if (word.length >= 3) {
        const wordLower = word.toLowerCase();
        if (localPart.includes(wordLower)) localHasPrivate = true;
        if (domain.includes(wordLower)) domainHasPrivate = true;
      }
    }
    // The whole email becomes <email> when its local part holds a private word and its domain none. With a private word
    // in the domain, also one standing inside a longer word ("lab" in gitlab.com, "alice" in alicecorp.com), it is left
    // to hideRecord, which replaces only whole words: such a word stays, and so does the rest of the email around it.
    return localHasPrivate && !domainHasPrivate ? '<email>' : email;
  });
  // Home paths containing a private word become ~
  result = result.replace(HOME_PATH_OVERLAP_PATTERN, (path) => {
    const pathLower = path.toLowerCase();
    for (const word of words) {
      if (word.length >= 3 && pathLower.includes(word.toLowerCase())) return '~/';
    }
    return path;
  });
  // IPs containing a private word become <ip>
  result = result.replace(IP_OVERLAP_PATTERN, (ip) => {
    for (const word of words) {
      if (word.length >= 3 && ip.includes(word)) return '<ip>';
    }
    return ip;
  });
  return result;
}

/** The shown computer's words, replaced in text before Export's filter runs and in text it filtered; see hideRecord. */
type Hider = {
  raw: (text: string) => string;
  filtered: (filtered: string) => string;
};

/** Any of `words` where it stands as a whole word, in any case, the longest first. */
function wholeWords(words: readonly string[]): RegExp {
  const alternatives = [...new Set(words)]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join('|');
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives})(?![\\p{L}\\p{N}])`, 'giu');
}

/** An ASCII letter or digit: between two of them no pattern of Export's filter starts or ends (its `\b`). */
const ASCII_LETTER_OR_DIGIT = /^[A-Za-z0-9]$/u;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const NOT_ASCII = /[^\x00-\x7F]/u;
/** The placeholders of Export's filter and a home folder's `~`, in any case. */
const MARKS = /<[a-z ]+>|~/giu;
/** No letter or digit, in any case, right before lastIndex or right after it. */
const NO_LETTER_BEFORE = /(?<![\p{L}\p{N}])/iuy;
const NO_LETTER_AFTER = /(?![\p{L}\p{N}])/iuy;

function testAt(pattern: RegExp, text: string, at: number): boolean {
  pattern.lastIndex = at;
  return pattern.test(text);
}

const isHighSurrogate = (unit: number): boolean => unit >= 0xd800 && unit <= 0xdbff;
const isLowSurrogate = (unit: number): boolean => unit >= 0xdc00 && unit <= 0xdfff;
/** Whether `at` is inside a surrogate pair of `text`, where a comparison of whole characters neither starts nor stops. */
const insidePair = (text: string, at: number): boolean =>
  isHighSurrogate(text.charCodeAt(at - 1)) && isLowSurrogate(text.charCodeAt(at));

/** Whether Export's filter can cut `word` at `at`: inside it, between two characters not both ASCII letters or digits. */
function isCut(word: string, at: number): boolean {
  return (
    at > 0 &&
    at < word.length &&
    !(ASCII_LETTER_OR_DIGIT.test(word.charAt(at - 1)) && ASCII_LETTER_OR_DIGIT.test(word.charAt(at)))
  );
}

/**
 * The character that comparing in any case (a pattern's `iu`) takes `char`, one character, as: a character of the same
 * length that matches it, the same for every character of that length that matches it. Most characters get it from
 * their upper case in lower case. One whose upper case is not a character that matches it ("ß", "ı", "ΐ") can match a
 * character that came before with another key ("ΐ" is written with two code points that match each other) and then
 * takes that key. `keys` keeps the keys given, by character.
 */
function caseKey(char: string, keys: Map<string, string>): string {
  let key = keys.get(char);
  if (key !== undefined) return key;
  const same = new RegExp(`^${escapeRegExp(char)}$`, 'iu');
  const matches = (one: string): boolean => one.length === char.length && same.test(one);
  key = char.toUpperCase().toLowerCase();
  if (!matches(key)) {
    key = matches(char.toLowerCase()) ? char.toLowerCase() : char;
    for (const [one, oneKey] of keys) {
      if (matches(one)) {
        key = oneKey;
        break;
      }
    }
  }
  keys.set(char, key);
  return key;
}

/** `text` with each character as caseKey gives it, each where it stands in `text`. */
function caseKeys(text: string, keys: Map<string, string>): string {
  if (!NOT_ASCII.test(text)) return text.toLowerCase();
  let out = '';
  for (const char of text) out += caseKey(char, keys);
  return out;
}

/** A word of the shown computer as cutWords compares text with its pieces. */
type CutWord = {
  word: string;
  /** The word in lower case, each character as caseKey gives it. */
  key: string;
  /** key's position for each position of the word (inside a surrogate pair, one past its first half's). */
  keyAt: number[];
  /** The word's position for each position of key between two of the word's characters. */
  wordAt: Map<number, number>;
  /** For each position of the word, where the first letter or digit that starts there or later ends. */
  letterEnd: number[];
  /** The lengths in key of the word's starts, the longest first. */
  starts: number[];
  /** Where in key the word's ends start, the longest first. */
  ends: number[];
};

function cutWord(word: string, keys: Map<string, string>): CutWord {
  let key = '';
  const keyAt: number[] = [];
  const wordAt = new Map<number, number>();
  const letterEnd: number[] = [];
  let at = 0;
  for (const char of word) {
    keyAt[at] = key.length;
    wordAt.set(key.length, at);
    letterEnd[at] = LETTER_OR_DIGIT.test(char) ? at + char.length : Infinity;
    if (char.length === 2) {
      keyAt[at + 1] = key.length + 1;
      letterEnd[at + 1] = Infinity;
    }
    for (const lower of char.toLowerCase()) key += caseKey(lower, keys);
    at += char.length;
  }
  keyAt[at] = key.length;
  wordAt.set(key.length, at);
  letterEnd[at] = Infinity;
  for (let back = at - 1; back >= 0; back -= 1) letterEnd[back] = Math.min(letterEnd[back], letterEnd[back + 1]);
  const starts: number[] = [];
  const ends: number[] = [];
  for (let cut = word.length - 1; cut > 0; cut -= 1) {
    if (isCut(word, cut) && letterEnd[0] <= cut) starts.push(keyAt[cut]);
  }
  for (let cut = 1; cut < word.length; cut += 1) {
    if (isCut(word, cut) && letterEnd[cut] <= word.length) ends.push(keyAt[cut]);
  }
  return { word, key, keyAt, wordAt, letterEnd, starts, ends };
}

/**
 * Whether `piece` (text's characters as caseKey gives them) is a piece of `w` that runs between two of its cuts
 * (isCut), or from its start (`fromStart`) or to its end (`toEnd`), and holds a letter or digit. A cut inside a
 * surrogate pair leaves the word's own half of it at the piece's edge, which text holds only on its own.
 */
function isPiece(w: CutWord, piece: string, fromStart: boolean, toEnd: boolean): boolean {
  const lead = !fromStart && isLowSurrogate(piece.charCodeAt(0)) ? 1 : 0;
  const trail = !toEnd && isHighSurrogate(piece.charCodeAt(piece.length - 1)) ? 1 : 0;
  const core = piece.slice(lead, piece.length - trail);
  const last = w.key.length - core.length;
  if (core.length === 0 || last < 0) return false;
  const next = (after: number): number => (fromStart || toEnd ? -1 : w.key.indexOf(core, after + 1));
  for (let at = fromStart ? 0 : toEnd ? last : w.key.indexOf(core); at !== -1; at = next(at)) {
    const from = w.wordAt.get(at);
    const to = w.wordAt.get(at + core.length);
    if (from === undefined || to === undefined || !w.key.startsWith(core, at)) continue;
    const start = from - lead;
    const end = to + trail;
    if (lead === 1 && !(insidePair(w.word, start) && w.word.charAt(start) === piece.charAt(0))) continue;
    if (trail === 1 && !(insidePair(w.word, end) && w.word.charAt(to) === piece.charAt(piece.length - 1))) continue;
    if (
      (fromStart ? start === 0 : isCut(w.word, start)) &&
      (toEnd ? end === w.word.length : isCut(w.word, end)) &&
      w.letterEnd[start] <= end
    ) {
      return true;
    }
  }
  return false;
}

/** `text` with each run cutWords describes replaced by `<private>`; `longest` is the longest key of `cut`. */
function hideCut(text: string, cut: readonly CutWord[], longest: number, keys: Map<string, string>): string {
  const marks = [...text.matchAll(MARKS)].map((mark) => ({ start: mark.index, end: mark.index + mark[0].length }));
  if (marks.length === 0) return text;
  const key = caseKeys(text, keys);
  // For each position a start of a word stands at, right before a mark and not after a letter or digit, the last
  // such mark.
  const startTo = new Map<number, number>();
  marks.forEach((mark, index) => {
    for (const w of cut) {
      for (const length of w.starts) {
        const at = mark.start - length;
        if (at < 0 || key.charCodeAt(at) !== w.key.charCodeAt(0) || insidePair(text, at)) continue;
        if (testAt(NO_LETTER_BEFORE, text, at) && isPiece(w, key.slice(at, mark.start), true, false)) {
          startTo.set(at, index);
        }
      }
    }
  });
  /** The last mark after the one at `index` that a middle of a word joins it to; -1 where none does. */
  const middleTo = (index: number): number => {
    const from = marks[index].end;
    let next = index + 1;
    while (next < marks.length && marks[next].start - from <= longest) next += 1;
    for (next -= 1; next > index; next -= 1) {
      const piece = key.slice(from, marks[next].start);
      if (cut.some((w) => isPiece(w, piece, false, false))) return next;
    }
    return -1;
  };
  /** Where the longest end of a word right after `from` stops, not before a letter or digit; -1 where none does. */
  const endAfter = (from: number): number => {
    let found = -1;
    for (const w of cut) {
      for (const at of w.ends) {
        const to = from + w.key.length - at;
        if (to <= found || to > text.length || key.charCodeAt(to - 1) !== w.key.charCodeAt(w.key.length - 1)) continue;
        if (
          !insidePair(text, to) &&
          testAt(NO_LETTER_AFTER, text, to) &&
          isPiece(w, key.slice(from, to), false, true)
        ) {
          found = to;
        }
      }
    }
    return found;
  };
  /** Where a run stops that goes on from the mark at `index` through each middle and mark, then an end if one follows. */
  const runEnd = (index: number): number => {
    let last = index;
    for (let next = middleTo(last); next !== -1; next = middleTo(last)) last = next;
    const end = endAfter(marks[last].end);
    return end === -1 ? marks[last].end : end;
  };
  const markAt = new Map(marks.map((mark, index) => [mark.start, index]));
  const match = (at: number): number => {
    const start = startTo.get(at);
    if (start !== undefined) return runEnd(start);
    const index = markAt.get(at);
    if (index === undefined) return -1;
    return middleTo(index) !== -1 ? runEnd(index) : endAfter(marks[index].end);
  };
  let out = '';
  let copied = 0;
  for (const at of [...new Set([...startTo.keys(), ...markAt.keys()])].sort((a, b) => a - b)) {
    if (at < copied) continue;
    const end = match(at);
    if (end === -1) continue;
    out += `${text.slice(copied, at)}<private>`;
    copied = end;
  }
  return out + text.slice(copied);
}

/**
 * What Export's filter left of a word of `words` where its patterns took parts of the word, with the placeholders or
 * home folder's `~` it wrote there: a start of the word right before a placeholder (`Office <ip>` for "Office 192",
 * `jü<email>` for "jürgen"), never after a letter or digit; a middle of the word between two placeholders, as many as
 * follow each other (`<redacted> Mac <ip>` for "Studio Mac 10.0.0.1" in `key=Studio Mac 10.0.0.1`); and an end of the
 * word right after a placeholder (`<redacted> Mac` for "Studio Mac" in `key=Studio Mac`), never before a letter or
 * digit; each run with at least one such piece, replaced by `<private>` from the left, the longest piece first. A
 * start, a middle or an end is cut where a pattern of Export's filter can start or stop, between two characters that
 * are not both ASCII letters or digits, and holds a letter or digit. In any case; null where no word has such a piece.
 * The pieces are compared where text holds a placeholder, not through one pattern of all of them: their number grows
 * with the square of a word's length, and such a pattern for a long name (a host name of many labels) is too large
 * for some engines and slow for others.
 */
function cutWords(words: readonly string[]): ((text: string) => string) | null {
  const keys = new Map<string, string>();
  const cut = [...new Set(words)]
    .map((word) => cutWord(word, keys))
    .filter((w) => w.starts.length > 0 || w.ends.length > 0);
  if (cut.length === 0) return null;
  const longest = Math.max(...cut.map((w) => w.key.length));
  return (text) => hideCut(text, cut, longest, keys);
}

/**
 * The shown computer's name, user, address and the name it reports for itself (`computerName`). `raw` replaces them
 * before Export's filter runs, so that none of Export's patterns (an address, an email, a `user@`) can cut a piece out
 * of them first: in any case and wherever they stand as a whole word, also a host saved with a dot at its end where it
 * is written without one, never inside the app's own words. Each becomes the placeholder Export's patterns give it on
 * its own (`<ip>`, `<host>`, `<email>`, `<redacted>`), or `<private>`. `filtered` replaces them in text that went
 * through Export's filter, also where the filter cut a word and left a form of its own with any readable character
 * (`Büro-PC <ip>` for the name `Büro-PC 192.168.178.20`, `PC <ip>` for `PC 192.168.178.20`), but not a form in which
 * the filter only named the computer's id the way the heading does (`tailcat-computer 7f3a` for an Easy Connect
 * address), which stays as Export writes it; and where the filter's placeholders took parts of a word (cutWords),
 * what they left of the word and the placeholders become `<private>`, outside the app's own sentences.
 */
function hideRecord(machine: MachineRecord): Hider {
  // The demo computer holds nothing personal, and its words are part of its id, which Export names "computer demo".
  const words = isDemoMachine(machine)
    ? []
    : [machine.name, machine.host, machine.host.replace(/\.+$/u, ''), machine.username]
        .concat(machine.computerName ?? [])
        .map((word) => word.trim())
        .filter((word) => word.length >= 3);
  if (words.length === 0) {
    const same = (text: string): string => text;
    return { raw: same, filtered: same };
  }
  const placeholders = new Map<string, string>();
  const forms = new Map<string, string>();
  for (const word of words) {
    const alone = scrubPersonalData(word);
    const placeholder = /^<[a-z ]+>$/u.test(alone) ? alone : '<private>';
    const form = scrubLogText(word);
    placeholders.set(word.toLowerCase(), placeholder);
    if (form === word || form.replace(PLACEHOLDERS, '').trim().length === 0 || form === labelComputers(word)) continue;
    forms.set(form.toLowerCase(), placeholder);
  }
  const pattern = wholeWords(words);
  // The whole email, home path or address holding a word first, then the words, but not inside the app's own words.
  const raw = (text: string): string =>
    expandOverlaps(text, words)
      .split(OWN_WORDS_PATTERN)
      .map((part, index) =>
        index % 2 === 1 ? part : part.replace(pattern, (found) => placeholders.get(found.toLowerCase()) ?? '<private>'),
      )
      .join('');
  const formPattern = forms.size === 0 ? null : wholeWords([...forms.keys()]);
  const cut = cutWords(words);
  const filtered = (text: string): string => {
    const formed =
      formPattern === null ? text : text.replace(formPattern, (found) => forms.get(found.toLowerCase()) ?? '<private>');
    const hidden = raw(formed);
    if (cut === null) return hidden;
    return hidden
      .split(OWN_SENTENCES_PATTERN)
      .map((part, index) => (index % 2 === 1 ? part : cut(part)))
      .join('');
  };
  return { raw, filtered };
}

/** The shown computer's port, replaced in text that went through Export's filter wherever it stands as a port. */
function hidePort(machine: MachineRecord): (filtered: string) => string {
  if (isDemoMachine(machine)) return (filtered) => filtered;
  const port = new RegExp(`(${PORT_LEAD})${machine.port}(?![0-9])`, 'gu');
  return (filtered) => filtered.replace(port, '$1<private>');
}

/**
 * The filter's marks for a secret (a private key, a token, a `name=value` credential or a long key, a URL's login), and
 * a home folder's `~`: the filter's rule for home folders takes the rest of a path into `~`, also a secret's mark in it
 * (`/home/<token>`), so a line with `~` may have held a secret.
 */
const SECRET_MARK = /<private key>|<token>|<redacted>|:\/\/<user>@|~/u;
/** The placeholders the filter and the shown computer's words leave. */
const PLACEHOLDERS = /<[a-z ]+>/gu;

/**
 * `filter` over `text` with the shown computer's words replaced. Where the filter's text holds a secret's mark, or a
 * home folder's `~` that may have taken one (SECRET_MARK), the words are replaced in the filter's text, also in the
 * forms the filter cut them into (hideRecord's `filtered`): a word replaced first could hide a secret from the filter,
 * as a computer named like a word of a secret's shape ("key" in `api_key=…`, "Bearer", "Private Key" in a key's first
 * line, "ssh" in `ssh://user:password@`), a word inside a token (`Bearer abcdef12-alice-secret`) or a computer named
 * "Home" before a path holding a token (`/home/sk-…`) would, so such text shows nothing of a secret that the filter's
 * text does not. The same holds where the filter's rules without its step for the saved computers' names write such a
 * mark over `text` (scrubPersonalData without terms, after the computers' ids are labelled as the filter labels them):
 * that step also replaces a saved name written like a mark (a computer named "<token>"), and the mark with it. Other
 * text has the words replaced first, so that none of the filter's patterns can cut a piece out of them. `exported` is
 * Export's text for the same log entry, where there is one: where it is not the filter over `text` (a private key
 * whose lines were logged as entries of their own, which the filter replaces across them), it is kept, with the words
 * replaced in it.
 */
function hideThenFilter(text: string, hider: Hider, filter: (text: string) => string, exported?: string): string {
  const plain = filter(text);
  if (exported !== undefined && exported !== plain) return hider.filtered(exported);
  const secret = SECRET_MARK.test(plain) || SECRET_MARK.test(scrubPersonalData(labelComputers(text)));
  return secret ? hider.filtered(plain) : filter(hider.raw(text));
}

/**
 * An app log entry's text as Copy diagnostics hands it out, or null where the shown computer's name, user, address and
 * the name it reports for itself aren't in it, so the line stays exactly the one Export writes (`exported`, the text
 * of Export's line for the entry). Export filters the copy kept when the entry was logged; when that copy is today's
 * filter over the entry's own text, the record is replaced in that text first and it goes through the same two passes,
 * so the entry's repeat count, added after it, is not taken for a word of the computer. When the kept copy differs (a
 * computer renamed since, an entry from an earlier run), the record is replaced in the kept copy, as Export filters it
 * with its repeat count, so the old name stays replaced.
 */
function copiedLogText(entry: AppLogEntry, hider: Hider, exported: string): string | null {
  const kept = logEntryScrubbedText(entry);
  if (kept === logEntryText(entry, scrubLogText(entry.message))) {
    if (hider.raw(entry.message) === entry.message) return null;
    const filter = (text: string): string => scrubLogText(logEntryText(entry, scrubLogText(text)));
    return hideThenFilter(entry.message, hider, filter, exported);
  }
  return hider.raw(kept) === kept ? null : hideThenFilter(kept, hider, scrubLogText, exported);
}

/**
 * A reason as Copy diagnostics may hand it out: what the app wrote itself stays as written, so a computer saved under
 * a word the app's sentence uses cannot blank it; everything else (the raw detail under the app's sentence, the agent
 * name the computer sent) goes through `filter`.
 */
function copiedReason(reason: string, filter: (text: string) => string): string {
  const [first = '', ...detail] = reason.split('\n');
  if (OWN_REASONS.has(first)) return detail.length === 0 ? first : `${first}\n${filter(detail.join('\n'))}`;
  // The missing-agent sentence is the app's around the agent's name: the same name through the app's own wording
  // gives the reason back exactly.
  const agentName = parseAgentNotInstalled(reason)?.agentName;
  if (agentName !== undefined && summarizeFailure(`${agentName}${AGENT_NOT_INSTALLED_SENTENCE}`, false) === reason) {
    return `${filter(agentName)}${reason.slice(agentName.length)}`;
  }
  return filter(reason);
}

export default function CantReachScreen({ navigation, route }: Props) {
  const appearance = useAppearance();
  const styles = useMemo(() => createStyles(appearance), [appearance]);
  const setupText = useSetupText();
  const formStyles = useFormStyles();
  const { machineId } = route.params;
  const machine = useMachinesStore((state) => state.machines.find((entry) => entry.id === machineId) ?? null);
  const inventory = useInventoryStore((state) => state.inventoriesByMachineId[machineId]);
  const refreshMachineFresh = useInventoryStore((state) => state.refreshMachineFresh);
  const logEntries = useAppLogStore((state) => state.entries);
  const tailscalePhone = useTailscalePhoneState();
  const [retrying, setRetrying] = useState(false);
  const [helpOs, setHelpOs] = useState<SshOs | null>(null);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [hostKeyReset, setHostKeyReset] = useState<'idle' | 'resetting' | 'done'>('idle');
  // The page reaches under the iPhone Duo's side bar, its content keeps clear of it.
  const edges = useScrollToBarEdges(formStyles.scroll);

  useEffect(
    () => () => {
      if (copiedTimer.current !== null) clearTimeout(copiedTimer.current);
    },
    [],
  );

  if (machine === null) {
    return <SafeAreaView style={formStyles.page} edges={['bottom']} />;
  }

  const name = machine.name.length > 0 ? machine.name : machine.username;
  const lastError = inventory?.lastError ?? null;
  const reasonCode = inventory?.lastErrorCode ?? 'unknown';
  const easyConnect = machine.transport === 'tailcat';
  const steps = checklistFor(machine);
  const lastReached =
    machine.lastConnectedAt === null
      ? CantReachCopy.neverReached
      : CantReachCopy.lastReached(formatRecency(machine.lastConnectedAt));

  const retry = async (): Promise<void> => {
    if (retrying) return;
    setRetrying(true);
    try {
      await refreshMachineFresh(machine);
    } finally {
      setRetrying(false);
    }
    const after = useInventoryStore.getState().inventoriesByMachineId[machine.id];
    if (after !== undefined && after.lastError === null && after.summary !== null) {
      navigation.goBack();
    }
  };

  const runAction = (action: ChecklistAction): void => {
    if (action === 'scanNewCode') navigation.navigate('ScanCode', { rePairMachineId: machine.id });
    else navigation.navigate('MachineForm', { machineId: machine.id });
  };

  const copyDiagnostics = (): void => {
    // Copied diagnostics can end up anywhere, so they pass the Logs' Export filter, with this computer's name, user,
    // address and the name it reports for itself replaced and its port after it. The words are replaced before the
    // filter, but in the filter's text where it replaces a secret or writes a home folder's ~ (hideThenFilter), and a
    // log entry whose text Export's filter changed together with other entries keeps Export's text, with the words
    // replaced in it. The saved label shows the computer's name, user, address or port, so the heading names it the way
    // Export's lines do ("computer 7f3a").
    const hider = hideRecord(machine);
    const hidePortOf = hidePort(machine);
    const filter = (text: string): string => hidePortOf(hideThenFilter(text, hider, scrubLogText));
    const tailscaleError = tailscalePhone.kind === 'error' ? ` (${filter(tailscalePhone.reason)})` : '';
    const header = [
      `Ghostex diagnostics · ${computerLabel(machine.id)}${easyConnect ? ` · ${EASY_CONNECT_LABEL}` : ''}`,
      `Transport: ${machineTransportLabel(machine)}`,
      `Reason: ${lastError === null ? '(none recorded)' : copiedReason(lastError, filter)} [${reasonCode}]`,
      `Last reached: ${machine.lastConnectedAt ?? 'never'}`,
      `Tailscale on phone: ${tailscalePhone.kind}${tailscaleError}`,
      '',
    ].join('\n');
    // Export's line is "<time> <text><build>": only the entry's text is the computer's; the time and the app's build
    // keep their digits and words ("Ghostex 11.6.0") whatever the computer is called.
    const log = scrubbedLogLines(logEntries).map((line, index) => {
      const entry = logEntries[index];
      if (entry === undefined) return hidePortOf(line);
      const start = formatLogDateTime(entry.at).length + 1;
      const end = line.length - logEntryBuild(entry).length;
      const exported = line.slice(start, end);
      const text = copiedLogText(entry, hider, exported) ?? exported;
      return `${line.slice(0, start)}${hidePortOf(text)}${line.slice(end)}`;
    });
    void Clipboard.setStringAsync(header + log.join('\n')).then(() => {
      setCopied(true);
      if (copiedTimer.current !== null) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 2000);
    });
  };

  // The same identity the machine form's Advanced → Host key → Reset clears.
  const resetHostKey = (): void => {
    if (hostKeyReset === 'resetting') return;
    setHostKeyReset('resetting');
    void GhostexNative.resetHostKey(machine.host, machine.port).then(
      () => setHostKeyReset('done'),
      () => setHostKeyReset('idle'),
    );
  };

  const otherReasons = CantReachCopy.tailscale.otherReasons;
  // The row for the error that actually happened is titled in the error colour.
  const currentReason = (code: string): string | undefined => (reasonCode === code ? appearance.danger : undefined);
  const otherReasonItems: readonly AccordionItem[] = [
    {
      id: 'sshRefused',
      title: otherReasons.sshRefused.title,
      titleColor: currentReason('sshRefused'),
      body: (
        <>
          <Text style={styles.reasonText}>
            {otherReasons.sshRefused.cause} {otherReasons.sshRefused.fix}
          </Text>
          <SshOsButtons current={helpOs} onSelect={setHelpOs} />
        </>
      ),
    },
    {
      id: 'authFailed',
      title: otherReasons.wrongPassword.title,
      titleColor: currentReason('authFailed'),
      body: (
        <>
          <Text style={styles.reasonText}>
            {otherReasons.wrongPassword.cause} {otherReasons.wrongPassword.fix}
          </Text>
          <View style={styles.reasonAction}>
            <SetupButton
              small
              label={otherReasons.wrongPassword.button}
              onPress={() => navigation.navigate('MachineForm', { machineId: machine.id, focus: 'password' })}
            />
          </View>
        </>
      ),
    },
    {
      id: 'hostKeyChanged',
      title: otherReasons.hostKeyChanged.title,
      titleColor: currentReason('hostKeyChanged'),
      body: (
        <>
          <Text style={styles.reasonText}>
            {otherReasons.hostKeyChanged.cause} {otherReasons.hostKeyChanged.fix}
          </Text>
          {hostKeyReset === 'done' ? (
            <Text style={[setupText.small, styles.reasonDone]}>{otherReasons.hostKeyChanged.done}</Text>
          ) : (
            <View style={styles.reasonAction}>
              <SetupButton
                small
                label={otherReasons.hostKeyChanged.button}
                busy={hostKeyReset === 'resetting'}
                onPress={resetHostKey}
              />
            </View>
          )}
        </>
      ),
    },
  ];
  const currentReasonItem = otherReasonItems.find((item) => item.id === reasonCode);

  const stepState = (step: ChecklistStep): { done: boolean; detail: string } => {
    if (step.verify === 'tailscaleOnPhone') {
      const copy = CantReachCopy.tailscale.tailscaleOnPhone;
      return {
        done: tailscalePhone.kind === 'connected',
        detail:
          tailscalePhone.kind === 'checking'
            ? copy.detailChecking
            : tailscalePhone.kind === 'connected'
              ? copy.detailOn
              : tailscalePhone.kind === 'error'
                ? copy.detailError(tailscalePhone.reason)
                : copy.detailOff,
      };
    }
    return { done: false, detail: step.detail };
  };

  return (
    <SafeAreaView style={formStyles.page} edges={['bottom']}>
      <ScrollView style={edges.scroll} contentContainerStyle={[formStyles.scroll, edges.content]}>
        <View style={styles.hero}>
          <View style={styles.eyebrow}>
            <StatusDot color={appearance.danger} />
            <Text style={setupText.eyebrow}>{CantReachCopy.eyebrow}</Text>
          </View>
          <Text style={setupText.titleLg}>{CantReachCopy.title(name)}</Text>
        </View>

        <View style={formStyles.errorCallout}>
          <Text style={formStyles.errorCalloutText}>
            {lastError !== null ? `${lastError} ` : ''}
            <Text style={setupText.dim}>{lastReached}</Text>
          </Text>
        </View>

        <Text style={formStyles.sectionLabel}>{CantReachCopy.checklistLabel}</Text>
        <View style={styles.steps}>
          {steps.map((step, index) => {
            const { done, detail } = stepState(step);
            return (
              <PrecheckStep key={step.id} number={index + 1} done={done} title={step.title} detail={detail}>
                {step.action !== undefined ? (
                  <View style={styles.stepAction}>
                    <SetupButton small label={step.action.label} onPress={() => runAction(step.action!.kind)} />
                  </View>
                ) : null}
              </PrecheckStep>
            );
          })}
        </View>

        {easyConnect ? null : (
          <View style={styles.otherReasons}>
            <Text style={styles.otherTitle}>{otherReasons.title}</Text>
            <Accordion items={otherReasonItems} initiallyOpenId={currentReasonItem?.id ?? null} />
          </View>
        )}

        <Text style={[setupText.small, setupText.dim]}>
          {CantReachCopy.stillStuck}
          <Pressable accessibilityRole="button" onPress={copyDiagnostics}>
            <Text style={[setupText.small, setupText.accent]}>
              {copied ? CantReachCopy.diagnosticsCopied : CantReachCopy.copyDiagnostics}
            </Text>
          </Pressable>
        </Text>
      </ScrollView>

      <View style={formStyles.footer}>
        <SetupButton variant="primary" large busy={retrying} label={CantReachCopy.retry} onPress={() => void retry()} />
      </View>

      <SshAccessHelpSheet os={helpOs} onClose={() => setHelpOs(null)} />
    </SafeAreaView>
  );
}

const createStyles = (appearance: Appearance) => StyleSheet.create({
  hero: {
    gap: 8,
  },
  eyebrow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  steps: {
    gap: 14,
  },
  stepAction: {
    marginTop: 8,
    flexDirection: 'row',
  },
  otherReasons: {
    gap: 10,
  },
  otherTitle: {
    color: appearance.muted,
    fontSize: 12.5,
    fontWeight: '600',
  },
  reasonText: {
    color: appearance.muted,
    fontSize: 13,
    lineHeight: 19,
  },
  reasonAction: {
    flexDirection: 'row',
  },
  reasonDone: {
    color: appearance.connected,
  },
});
