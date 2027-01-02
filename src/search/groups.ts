/**
 * The search's rows: every kind of thing matched against the typed words, grouped under a heading each, best match
 * first within its group.
 *
 * CDXC:Sessions 2026-12-25 DECISION:
 * User: "yo i like something about t3code which is that their cmd + k searches everything. can we please implement something like this? I hate how ours is split between different things ... it even searches in messages so u can jump to thread easily". They picked one list with a heading per kind, names first and messages in a group of their own. On the phone too: Chats, In messages, Projects, Inbox and Live pages, Settings, Files, GBots and automations, Saved prompts; four chats, five messages and three of the rest, each heading saying how many more there are. For a search this replaces the 2026-11-27 choice of one list, best match first.
 *
 * CDXC:Sessions 2026-12-29 DECISION:
 * User's picks on "Search for 15.1: find your Live pages": Live pages get a group of their own right under Chats, five rows with a small picture and a play sign for videos, and a chip "Pages" that lists them all; the search also finds snoozed and answered Inbox items, the coordinators' work items by number and title (a tap opens the chat that did the work) and Spaces by name. The other groups stay as they were.
 * SEE-ALSO: packages/gx-core/src/quick_access/search_rows.rs in the main repo (the desktop's groups; of its commands only Send Bug / Feedback is on the phone, and its best match is not).
 */

import { HOME_LABEL } from '../contract/chief';
import { gbotColorHex, gbotsOnIn } from '../contract/gbots';
import { isHiddenProject } from '../contract/gbotsFilter';
import type { GhostexMobileSummary, GhostexRecentProject } from '../contract/mobileSummary';
import { sessionAgentName } from '../contract/mobileSummary/agentIcons';
import { LivePagesCopy } from '../copy/livePages';
import { SearchCopy } from '../copy/search';
import { baseName } from '../docs/paths';
import type { InboxItem, InboxList } from '../inbox/list';
import type { SettingsSearchResult } from '../screens/settings/search/settingsSearchIndex';
import type { ProjectFileHit } from '../sessions/projectFileSearch';
import { chatFindQuery } from '../sessions/sessionSearch';
import { spaceRowItems } from '../spaces/spaceFilter';
import { resolveWorkspaceId } from '../workspaces/workspaceFilter';
import { asksForFeedback, FEEDBACK_SEARCH_TEXT, feedbackTitle } from './feedbackCommand';
import type { SearchKind } from './kinds';
import { closedProjectsOf, type SavedPromptName } from './lists';
import { fold, Matcher, NEARLY, type Name } from './match';
import type { ComputerMessages, MessageHit } from './messages';
import type { ComputerPages } from './pages';
import {
  chatId,
  closedSessionOf,
  openChats,
  type ChatRef,
  type ClosedChat,
  type ComputerNames,
  type OpenChat,
} from './names';
import { detailOf, type ChatFind, type ChatTarget, type SearchRow, type SearchTarget } from './rows';
import type { ComputerAnswer } from './useComputerSearch';

export type GroupKey =
  | 'commands'
  | 'chats'
  | 'pages'
  | 'messages'
  | 'projects'
  | 'spaces'
  | 'inbox'
  | 'work'
  | 'settings'
  | 'files'
  | 'bots'
  | 'prompts';

/** A group before its rows are cut to what it shows (order.ts). */
export type SearchGroup = {
  exactIds?: ReadonlySet<string>;
  key: GroupKey;
  heading: string;
  kind: SearchKind | null;
  cap: number;
  total: number;
  /** Whether an answer for the words typed now is in it, so its rows keep their places from here on. */
  settled: boolean;
  /** Best first; a row is made only when it shows. */
  found: { key: string; row: () => SearchRow }[];
};

/** One computer, as the search reads it. */
export type SearchComputer = {
  machineId: string;
  /** Its name in a row, '' while there is only one. */
  label: string;
  summary: GhostexMobileSummary;
  names: ComputerNames | undefined;
  prompts: readonly SavedPromptName[];
  closedProjects: readonly GhostexRecentProject[] | undefined;
  messages: ComputerAnswer<ComputerMessages> | undefined;
  /** Its Live pages; the answer inside is null from an older Ghostex, whose pages are found by title. */
  pages: ComputerAnswer<ComputerPages> | undefined;
  files: ComputerAnswer<readonly ProjectFileHit[]> | undefined;
};

export type SearchInput = {
  showShortIds: boolean;
  kind: SearchKind;
  query: string;
  computers: readonly SearchComputer[];
  inbox: InboxList;
  settings: readonly SettingsSearchResult[];
  /** Orders the files of every computer (sessions/projectFileSearch.ts). */
  rankFiles: (hits: readonly ProjectFileHit[], query: string) => ProjectFileHit[];
  /** The groups whose "more" opened in place. */
  opened: ReadonlySet<GroupKey>;
};

/** Rows a group keeps ready: more than any screen shows, so one letter never makes thousands. */
const ROWS_READY = 200;
/** An open chat before a closed one of the same name, an open project before a closed one. */
const OPEN_FIRST = 0.05;

type Found = { score: number; at: number; key: string; row: () => SearchRow };

const CAPS: Record<GroupKey, number> = {
  commands: 1,
  chats: 4,
  pages: 5,
  messages: 5,
  projects: 3,
  spaces: 3,
  inbox: 3,
  work: 3,
  settings: 3,
  files: 3,
  bots: 3,
  prompts: 3,
};
const KIND_OF: Record<GroupKey, SearchKind | null> = {
  commands: null,
  chats: 'chats',
  pages: 'pages',
  messages: 'chats',
  projects: 'projects',
  spaces: null,
  inbox: 'inbox',
  work: 'inbox',
  settings: 'settings',
  files: 'files',
  bots: null,
  prompts: 'prompts',
};

function group(input: SearchInput, key: GroupKey, found: Found[], settled = true): SearchGroup {
  const all = input.kind === 'all';
  found.sort((left, right) => right.score - left.score || right.at - left.at);
  return {
    key,
    heading: SearchCopy.groups[key],
    kind: all ? KIND_OF[key] : null,
    cap: all && !input.opened.has(key) ? CAPS[key] : ROWS_READY,
    // Its own kind lists all it can show, so there is nowhere further to go.
    total: all && !input.opened.has(key) ? found.length : Math.min(found.length, ROWS_READY),
    settled,
    found: found.slice(0, ROWS_READY),
  };
}

function row(
  matcher: Matcher,
  key: string,
  title: string,
  detail: readonly string[],
  target: SearchTarget,
  at = 0,
): SearchRow {
  return { key, title, titleHits: matcher.marks(title), detail: detailOf(detail), at, line: null, target };
}

/** A chat found by its name or its messages. */
type Chat = { computer: SearchComputer } & ({ open: OpenChat } | { closed: ClosedChat });

function chatKey(chat: Chat): string {
  const { computer } = chat;
  return 'open' in chat
    ? `open:${computer.machineId}:${chat.open.session.sessionId}`
    : `closed:${computer.machineId}:${chat.closed.closed.projectId}:${chat.closed.closed.sessionId}`;
}

function chatRow(matcher: Matcher, key: string, chat: Chat, find: ChatFind | null): SearchRow {
  const { computer } = chat;
  const name = 'open' in chat ? chat.open : chat.closed;
  const state = 'open' in chat ? '' : chat.closed.closed.externalSession ? SearchCopy.outside : SearchCopy.closed;
  return row(
    matcher,
    key,
    name.title.text,
    [name.project.text, computer.label, state],
    {
      kind: 'chat',
      machineId: computer.machineId,
      chat: 'open' in chat ? { open: chat.open.session } : { closed: chat.closed.closed },
      find,
      tags: computer.summary.customSessionTags,
    },
    name.at,
  );
}

function agentOf(chat: Chat): string {
  if ('open' in chat) return sessionAgentName(chat.open.session) || SearchCopy.agent;
  const { agentName, agentIcon } = chat.closed.closed;
  return sessionAgentName({ agent: agentIcon, agentName, agentIcon }) || SearchCopy.agent;
}

/** The closed chats of a computer: the names the phone holds, or what an older one found for these words. */
function closedOf(computer: SearchComputer): readonly ClosedChat[] {
  return computer.messages?.value?.closed ?? computer.names?.chats ?? [];
}

function chatGroups(input: SearchInput, matcher: Matcher): SearchGroup[] {
  const named: Found[] = [];
  const said: Found[] = [];
  const add = (chat: Chat, score: number): void => {
    const key = chatKey(chat);
    const at = 'open' in chat ? chat.open.at : chat.closed.at;
    named.push({ score, at, key, row: () => chatRow(matcher, key, chat, null) });
  };
  const isOpen = new Map<SearchComputer, ReadonlySet<string>>();
  for (const computer of input.computers) {
    const open = openChats(computer.summary);
    isOpen.set(computer, new Set(open.map((chat) => chat.id)));
    for (const chat of open) {
      if (chat.unlisted) continue;
      const score = matcher.score(chat.title.folded, chat.project.folded);
      if (score !== null) add({ computer, open: chat }, score + OPEN_FIRST);
      else if (matcher.nearly(chat.title.folded)) add({ computer, open: chat }, NEARLY);
    }
  }
  const eachClosed = (visit: (chat: Chat & { closed: ClosedChat }) => void): void => {
    for (const computer of input.computers) {
      for (const closed of closedOf(computer)) {
        const id = chatId(closed.closed.projectId, closed.closed.sessionId);
        if (!closed.unlisted && isOpen.get(computer)?.has(id) !== true) visit({ computer, closed });
      }
    }
  };
  eachClosed((chat) => {
    const score = matcher.score(chat.closed.title.folded, chat.closed.project.folded);
    if (score !== null) add(chat, score);
  });
  // A word typed wrong is worth a slower look only when nothing has it as typed.
  if (named.every((found) => found.score < 1)) {
    eachClosed((chat) => {
      const { title, project } = chat.closed;
      if (matcher.nearly(title.folded) && matcher.score(title.folded, project.folded) === null) add(chat, NEARLY);
    });
  }
  const chats = group(input, 'chats', named);
  // A chat listed by its name is not listed again for its words.
  const listed = new Set(
    named
      .filter((found) => found.score >= 1)
      .slice(0, ROWS_READY)
      .map((found) => found.key),
  );
  // Rank after name matching: an ID must not suppress a typo match or a genuine message jump.
  const queries = input.showShortIds ? Matcher.idQueries(input.query) : null;
  if (queries?.size) {
    const exact = new Map<string, Found>();
    const consider = (chat: Chat, id: string): void => {
      const rest = queries.get(id);
      if (!rest) return;
      const name = 'open' in chat ? chat.open : chat.closed;
      if (rest.score(name.title.folded, name.project.folded) === null && !rest.nearly(name.title.folded)) return;
      const key = chatKey(chat);
      exact.set(key, { key, at: name.at, score: 0, row: () => chatRow(matcher, key, chat, null) });
    };
    for (const computer of input.computers) {
      for (const open of openChats(computer.summary)) consider({ computer, open }, open.session.sessionId);
      for (const closed of closedOf(computer)) {
        const { sessionId, projectId } = closed.closed;
        if (!queries.has(sessionId)) continue;
        const key = chatId(projectId, sessionId);
        // Even a reopened worker that the ordinary open list filters out supersedes a cached closed chat.
        if (computer.summary.sessions.some((s) => s.sessionId === sessionId && s.projectId === projectId)) continue;
        // Previous Sessions may include workers. Only the names list confirms eligibility.
        const answer = computer.messages;
        if (answer?.value?.closed != null && !computer.names?.byId.has(key)) continue;
        consider({ computer, closed }, sessionId);
      }
    }
    if (exact.size) {
      // Keep the existing name rank. Only chats added by ID need a new order.
      const ranked = named.filter((hit) => exact.has(hit.key));
      const others = named.filter((hit) => !exact.has(hit.key));
      for (const hit of ranked) exact.delete(hit.key);
      const ids = ranked.concat([...exact.values()].sort((a, b) => b.at - a.at));
      chats.exactIds = new Set(ids.map((hit) => hit.key));
      // The order keeper still needs the old last row until a touch finishes.
      chats.found = [...ids, ...others.slice(0, ROWS_READY)];
      const count = ids.length + others.length;
      chats.total = chats.cap === ROWS_READY ? Math.min(count, ROWS_READY) : count;
    }
  }
  let settled = false;
  for (const computer of input.computers) {
    const answer = computer.messages;
    if (answer === undefined || answer.value === null) continue;
    const current = answer.query === input.query;
    settled ||= current;
    const opened = new Map(openChats(computer.summary).map((chat) => [chat.id, chat]));
    const older = answer.value.closed;
    const closedById =
      older === null
        ? computer.names?.byId
        : new Map(older.map((chat) => [chatId(chat.closed.projectId, chat.closed.sessionId), chat]));
    for (const hit of answer.value.hits) {
      // While the answer for what is typed now is on its way, the last answer's that hold these words too.
      if (!current && matcher.quality(fold(hit.snippet)) === null) continue;
      const id = chatId(hit.projectId, hit.sessionId);
      const open = opened.get(id);
      const closed = closedById?.get(id);
      const chat: Chat | null =
        open !== undefined ? { computer, open } : closed !== undefined ? { computer, closed } : null;
      if (chat === null || listed.has(chatKey(chat))) continue;
      const key = `message:${chatKey(chat)}`;
      said.push({ score: hit.quality, at: hit.at, key, row: () => messageRow(input, matcher, key, chat, hit) });
    }
  }
  return [chats, group(input, 'messages', said, settled)];
}

function messageRow(input: SearchInput, matcher: Matcher, key: string, chat: Chat, hit: MessageHit): SearchRow {
  const line = {
    who: hit.fromUser ? SearchCopy.you : agentOf(chat),
    text: hit.snippet,
    hits: matcher.marks(hit.snippet),
  };
  const words = chatFindQuery(input.query, { who: line.who, text: line.text, highlights: line.hits }) ?? input.query;
  const made = chatRow(matcher, key, chat, { query: words, messageId: hit.messageId });
  return { ...made, titleHits: [], at: hit.at > 0 ? hit.at : made.at, line };
}

function projectGroup(input: SearchInput, matcher: Matcher): SearchGroup {
  const found: Found[] = [];
  let place = 0;
  for (const { machineId, label, summary, closedProjects } of input.computers) {
    const add = (projectId: string, name: string, path: string, closed: boolean): void => {
      place -= 1;
      const score = matcher.score(fold(name), fold(path));
      if (score === null) return;
      const key = `project:${machineId}:${projectId}`;
      found.push({
        score: closed ? score : score + OPEN_FIRST,
        at: place,
        key,
        row: () =>
          row(matcher, key, name, [path, label, closed ? SearchCopy.closed : ''], {
            kind: 'project',
            machineId,
            projectId,
            title: name,
            closed,
          }),
      });
    };
    const open = new Set<string>();
    for (const project of summary.projects) {
      if (isHiddenProject(project) || project.isNoProject === true) continue;
      open.add(project.projectId);
      const path = project.path ?? '';
      add(project.projectId, project.isHome === true ? HOME_LABEL : (project.name ?? baseName(path)), path, false);
    }
    for (const project of closedProjectsOf(summary, closedProjects)) {
      if (open.has(project.projectId)) continue;
      const path = project.path ?? '';
      add(project.projectId, project.title ?? baseName(path), path, true);
    }
  }
  return group(input, 'projects', found);
}

/**
 * The Live pages, each computer's in the order it ranked them. Until a computer's answer is there, and for an older
 * one, they are found by title among the names the phone holds.
 */
function pageGroup(input: SearchInput, matcher: Matcher): SearchGroup {
  const found: Found[] = [];
  /** The pages that matched and were not sent. */
  let unsent = 0;
  let settled = false;
  /** Titles stand in for a computer that has not answered yet: its answer orders them anew. */
  let standIns = false;
  for (const { machineId, label, names, pages } of input.computers) {
    const answer = pages?.value?.answer ?? null;
    const answered = pages?.query === input.query;
    const current = answered && pages.value !== null;
    settled ||= current;
    // An answer without words lists every page, so it says nothing about the words typed since.
    const before = found.length;
    const useless = answer === null || (!current && (pages?.query === '' || matcher.empty));
    // A computer that still reads its pages does not know all of them yet: the names do.
    if (useless || (answer.partial && !matcher.empty)) {
      const listed = new Set(useless ? [] : answer.pages.map((page) => page.id));
      for (const page of names?.pages ?? []) {
        if (listed.has(page.id)) continue;
        const score = matcher.score(page.title.folded, 'live page') ?? (matcher.nearly(page.title.folded) ? NEARLY : null);
        if (score === null) continue;
        standIns ||= !answered;
        const key = `page:${machineId}:${page.id}`;
        const target = {
          kind: 'page',
          machineId,
          url: `${names?.visualBase ?? ''}${page.id}`,
          // A Ghostex from before the page search sends its pictures in full size.
          pageId: null,
          video: false,
        } as const;
        found.push({
          score,
          at: page.at,
          key,
          row: () => row(matcher, key, page.title.text, [label.length > 0 ? label : SearchCopy.livePage], target, page.at),
        });
      }
    }
    if (useless) continue;
    if (current) unsent += Math.max(0, answer.total - answer.pages.length - (found.length - before));
    const marker = Matcher.ofPages(answer.terms);
    for (const page of answer.pages) {
      // An older answer's pages stay only while they hold what is typed now.
      if (!current && matcher.quality(fold(`${page.title}\n${page.snippet}`)) === null) continue;
      const key = `page:${machineId}:${page.id}`;
      const state = page.waiting ? LivePagesCopy.waiting : page.answered ? SearchCopy.answered : '';
      const target = {
        kind: 'page',
        machineId,
        url: `${answer.visualBase}${page.id}`,
        pageId: page.id,
        video: page.video,
      } as const;
      found.push({
        // Every computer scores alike, so their pages mix by it.
        score: page.score,
        at: page.at,
        key,
        row: () => ({
          // With nothing else to show why it was found, the word is inside one of the title's ("hub" in GitHub).
          ...row(
            page.snippet.length === 0 && marker.marks(page.title).length === 0 ? matcher : marker,
            key,
            page.title,
            [page.project, label, state],
            target,
            page.at,
          ),
          line:
            page.snippet.length === 0
              ? null
              : { who: page.fromAnswers ? SearchCopy.you : '', text: page.snippet, hits: marker.marks(page.snippet) },
        }),
      });
    }
  }
  const made = group(input, 'pages', found, settled && !standIns);
  return input.kind === 'all' ? { ...made, total: made.total + unsent } : made;
}

function spaceGroup(input: SearchInput, matcher: Matcher): SearchGroup {
  const found: Found[] = [];
  for (const { machineId, label, summary } of matcher.empty ? [] : input.computers) {
    for (const space of spaceRowItems(summary.sidebarSpaces)) {
      const { spaceId, name } = space;
      const score = matcher.score(fold(name), 'space');
      if (score === null) continue;
      const key = `space:${machineId}:${spaceId}`;
      const { workspaces } = summary;
      const workspaceId =
        workspaces === null ? null : resolveWorkspaceId(workspaces, summary.sidebarSpaces.spaces[spaceId]?.workspaceId);
      found.push({
        score,
        at: 0,
        key,
        row: () =>
          row(matcher, key, name, [SearchCopy.space, label], { kind: 'space', machineId, space, workspaceId }),
      });
    }
  }
  return group(input, 'spaces', found);
}

/** A chat something else led to: open, or closed and brought back by the tap. */
function chatBehind(
  { machineId, summary, names }: SearchComputer,
  opens: ChatRef,
  title: string,
  found: 'work' | 'answered',
): ChatTarget {
  const open = summary.sessions.find(
    (session) => session.projectId === opens.projectId && session.sessionId === opens.sessionId,
  );
  const closed = names?.byId.get(chatId(opens.projectId, opens.sessionId))?.closed ?? closedSessionOf(opens, title);
  const chat = open !== undefined ? { open } : { closed };
  return { kind: 'chat', machineId, chat, find: null, tags: summary.customSessionTags, found };
}

/** The coordinators' work items by number and title, open and finished. Only for a search. */
function workGroup(input: SearchInput, matcher: Matcher): SearchGroup {
  const found: Found[] = [];
  for (const computer of matcher.empty ? [] : input.computers) {
    for (const item of computer.names?.work ?? []) {
      const score = matcher.score(item.title.folded, item.project.folded);
      if (score === null) continue;
      const key = `work:${computer.machineId}:${item.id}`;
      const status = SearchCopy.work[item.status as keyof typeof SearchCopy.work] ?? SearchCopy.work.later;
      found.push({
        score: item.status === 'finished' ? score : score + OPEN_FIRST,
        at: item.at,
        key,
        row: () =>
          row(
            matcher,
            key,
            item.title.text,
            [item.project.text, computer.label, status],
            chatBehind(computer, item.opens, item.title.text, 'work'),
            item.at,
          ),
      });
    }
  }
  return group(input, 'work', found);
}

/** What is in the Inbox, and for a search what is snoozed there and what the user answered. */
function inboxGroup(input: SearchInput, matcher: Matcher, listed: SearchGroup | null): SearchGroup {
  const found: Found[] = [];
  /** The Live pages a group of their own shows already. */
  const shownPages = new Set(listed?.found.slice(0, listed.cap).map((page) => page.key));
  const labels = new Map(input.computers.map((computer) => [computer.machineId, computer.label]));
  for (const project of input.inbox.shown) {
    const label = labels.get(project.machineId);
    if (label === undefined) continue;
    const add = (item: InboxItem): void => {
      if (item.page !== null && shownPages.has(`page:${project.machineId}:${item.page.id}`)) return;
      const score = matcher.score(fold(item.title), fold(`${item.from} ${item.chat} ${project.name}`));
      if (score === null) return;
      const key = `inbox:${project.machineId}:${item.sessionId}:${item.id}`;
      const at = item.at ?? 0;
      const detail = [item.from.length > 0 ? item.from : item.chat, label, item.urgent ? SearchCopy.waiting : ''];
      found.push({
        score: item.urgent ? score + OPEN_FIRST : score,
        at,
        key,
        row: () => row(matcher, key, item.title, detail, { kind: 'inbox', machineId: project.machineId, item }, at),
      });
    };
    [...project.pings, ...project.review, ...project.finished].forEach(add);
  }
  if (matcher.empty) return group(input, 'inbox', found);
  const computers = new Map(input.computers.map((computer) => [computer.machineId, computer]));
  for (const project of input.inbox.projects) {
    const computer = computers.get(project.machineId);
    if (computer === undefined) continue;
    for (const item of project.snoozed) {
      const score = matcher.score(fold(item.title), fold(project.name));
      if (score === null) continue;
      const key = `snoozed:${project.machineId}:${item.sessionId}:${item.id}`;
      const opens = { projectId: project.projectId, sessionId: item.sessionId };
      found.push({
        score,
        at: 0,
        key,
        row: () =>
          row(
            matcher,
            key,
            item.title,
            [project.name, computer.label, SearchCopy.snoozed],
            chatBehind(computer, opens, item.title, 'answered'),
          ),
      });
    }
  }
  for (const computer of input.computers) {
    for (const ask of computer.names?.answered ?? []) {
      const score = matcher.score(ask.question.folded, ask.answer.folded);
      if (score === null) continue;
      const key = `answered:${computer.machineId}:${ask.id}`;
      const detail = [ask.project, computer.label, SearchCopy.youAnswered(ask.answer.text)];
      found.push({
        score,
        at: ask.at,
        key,
        row: () =>
          row(
            matcher,
            key,
            ask.question.text,
            detail,
            chatBehind(computer, ask.opens, ask.question.text, 'answered'),
            ask.at,
          ),
      });
    }
  }
  return group(input, 'inbox', found);
}

/** Send Bug / Feedback, the one command of the desktop's the phone has a screen for. */
function commandGroup(input: SearchInput, matcher: Matcher): SearchGroup {
  const title = feedbackTitle(input.query);
  const asked = asksForFeedback(input.query);
  const score = asked ? 2 : matcher.score(fold(title), FEEDBACK_SEARCH_TEXT);
  const key = 'command:feedback';
  const made = (): SearchRow => row(matcher, key, title, [], { kind: 'feedback' });
  return group(input, 'commands', score === null ? [] : [{ score, at: 0, key, row: made }]);
}

/** Settings are matched and ordered as in the Settings screen's own search. */
function settingsGroup(input: SearchInput, matcher: Matcher): SearchGroup {
  return group(
    input,
    'settings',
    input.settings.map((result, index) => ({
      score: -index,
      at: 0,
      key: `setting:${result.key}`,
      row: () => row(matcher, `setting:${result.key}`, result.title, [result.breadcrumb], { kind: 'setting', result }),
    })),
  );
}

function fileGroup(input: SearchInput, matcher: Matcher): SearchGroup {
  const labels = new Map(input.computers.map((computer) => [computer.machineId, computer.label]));
  let settled = false;
  const hits = input.computers.flatMap(({ files }) => {
    if (files === undefined || files.value === null) return [];
    if (files.query === input.query) {
      settled = true;
      return files.value;
    }
    // The files of an older answer may not hold what is typed now.
    return files.value.filter((file) => matcher.score(fold(file.name), fold(file.folder)) !== null);
  });
  return group(
    input,
    'files',
    input.rankFiles(hits, input.query).map((file, index) => ({
      score: -index,
      at: 0,
      key: file.key,
      row: () => {
        const place = file.folder.length > 0 ? `${file.projectName}/${file.folder}` : file.projectName;
        return row(matcher, file.key, file.name, [labels.get(file.machineId) ?? '', place], { kind: 'file', file });
      },
    })),
    settled,
  );
}

function botGroup(input: SearchInput, matcher: Matcher): SearchGroup {
  const found: Found[] = [];
  for (const { machineId, label, summary, names } of input.computers) {
    for (const { gbotsBot: bot } of gbotsOnIn(summary) ? summary.projects : []) {
      if (bot === undefined) continue;
      const score = matcher.score(fold(bot.name), fold(bot.title));
      if (score === null) continue;
      const key = `bot:${machineId}:${bot.id}`;
      found.push({
        score,
        at: 1,
        key,
        row: () =>
          row(matcher, key, bot.name, [SearchCopy.gbot, bot.title, label], {
            kind: 'bot',
            machineId,
            botId: bot.id,
            name: bot.name,
            face: bot.face ?? '',
            picture: bot.picture ?? '',
            color: gbotColorHex(bot.color, bot.colorHex),
          }),
      });
    }
    for (const automation of names?.automations ?? []) {
      const score = matcher.score(automation.name.folded, 'automation');
      if (score === null) continue;
      const { projectId } = automation;
      const project = summary.projects.find((entry) => entry.projectId === projectId);
      const projectName = project?.name ?? '';
      const key = `automation:${machineId}:${projectId}:${automation.automationId}`;
      const detail = [SearchCopy.automation, projectName, label, automation.enabled ? '' : SearchCopy.off];
      found.push({
        score,
        at: 0,
        key,
        row: () =>
          row(matcher, key, automation.name.text, detail, { kind: 'automation', machineId, projectId, projectName }),
      });
    }
  }
  return group(input, 'bots', found);
}

/** A saved prompt on one line, from a little before the first typed word when that is far in. */
function aroundMatch(line: Name, matcher: Matcher): string {
  const at = matcher.marks(line.text)[0]?.[0] ?? 0;
  if (at <= 60) return line.text.slice(0, 160);
  return `…${Array.from(line.text.slice(at - 24, at + 136)).join('')}`;
}

function promptGroup(input: SearchInput, matcher: Matcher): SearchGroup {
  const found: Found[] = [];
  for (const { machineId, label, prompts } of input.computers) {
    for (const prompt of prompts) {
      const score = matcher.score(prompt.line.folded, prompt.project.folded);
      if (score === null) continue;
      const key = `prompt:${machineId}:${prompt.promptId}`;
      found.push({
        score,
        at: prompt.at,
        key,
        row: () =>
          row(
            matcher,
            key,
            aroundMatch(prompt.line, matcher),
            [prompt.project.text, label],
            { kind: 'prompt', content: prompt.content },
            prompt.at,
          ),
      });
    }
  }
  return group(input, 'prompts', found);
}

/** The groups of the kind on screen that found something, in their order. */
export function searchGroups(input: SearchInput): SearchGroup[] {
  const matcher = new Matcher(input.query);
  const makers: Partial<Record<SearchKind, () => SearchGroup[]>> = {
    chats: () => chatGroups(input, matcher),
    pages: () => [pageGroup(input, matcher)],
    projects: () => [projectGroup(input, matcher), spaceGroup(input, matcher)],
    inbox: () => [inboxGroup(input, matcher, null), workGroup(input, matcher)],
    settings: () => [settingsGroup(input, matcher)],
    files: () => [fileGroup(input, matcher)],
    prompts: () => [promptGroup(input, matcher)],
  };
  const commands = input.kind === 'all' ? [commandGroup(input, matcher)] : [];
  const asked = asksForFeedback(input.query);
  const allGroups = (): SearchGroup[] => {
    const [chats, messages] = chatGroups(input, matcher);
    const pages = pageGroup(input, matcher);
    return [
          ...(asked ? commands : []),
          chats!,
          pages,
          messages!,
          projectGroup(input, matcher),
          spaceGroup(input, matcher),
          inboxGroup(input, matcher, pages),
          workGroup(input, matcher),
          ...(asked ? [] : commands),
          settingsGroup(input, matcher),
          fileGroup(input, matcher),
          botGroup(input, matcher),
          promptGroup(input, matcher),
    ];
  };
  const groups = input.kind === 'all' ? allGroups() : (makers[input.kind]?.() ?? []);
  return groups.filter((made) => made.found.length > 0);
}
