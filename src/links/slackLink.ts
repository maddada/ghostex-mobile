/**
 * Links to a Slack message, thread or channel, and the address the Slack app opens them by.
 *
 * The rules are the desktop's (the user's decision and the reasons stand there): only exact slack.com hosts count, and
 * the app's address is put together from checked IDs, never from the link's own text. The app wants the workspace's
 * ID, which a copied link leaves out. The phone learns it when a channel was opened by both kinds of link.
 * SEE-ALSO: packages/gx-core/src/slack_links.rs in the Ghostex repo.
 */

/** A link's channel, and whose it is: a workspace by its name, or by the ID the app wants. */
export type SlackLink = { channel: string; message: string | null; workspace: string | null; team: string | null };

/** What the phone remembers: channels seen in links, and the IDs that gave. `null`: two different ones were seen. */
export type SlackMemory = {
  seen: { channel: string; workspace: string | null; team: string | null }[];
  teams: Record<string, string | null>;
};

const MAX_LINK_LENGTH = 2048;
const MAX_SEEN = 200;
/** Slack's own sites, which are no workspace. */
const NO_WORKSPACE = ['api', 'app', 'edgeapi', 'files', 'hooks', 'my', 'status', 'wss', 'www'];

const WORKSPACE_HOST = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.slack\.com$/u;
const ARCHIVE_PATH = /^archives\/([CDG][A-Z0-9]{6,23})(?:\/p([0-9]{10})([0-9]{6}))?\/?$/u;
const CLIENT_PATH = /^client\/([TE][A-Z0-9]{6,23})\/([CDG][A-Z0-9]{6,23})\/?$/u;
const TEAM = /^[TE][A-Z0-9]{6,23}$/u;
/** A thread's link names the thread and its channel again, and nothing else. */
const THREAD_PAIR = /^(?:thread_ts=[0-9]{10}\.[0-9]{6}|cid=[CDG][A-Z0-9]{6,23})$/u;

export const EMPTY_SLACK_MEMORY: SlackMemory = { seen: [], teams: {} };

/** Reads a Slack message, thread or channel link; `null` for everything else. */
export function parseSlackLink(text: string): SlackLink | null {
  const url = text.trim();
  if (url.length > MAX_LINK_LENGTH) return null;
  const parts = /^https:\/\/([^/]+)\/([^?]*)(?:\?(.*))?$/iu.exec(url);
  if (parts === null) return null;
  const host = parts[1].toLowerCase();
  const path = parts[2];
  const query: string | undefined = parts[3];
  if (host === 'app.slack.com') {
    const client = query === undefined ? CLIENT_PATH.exec(path) : null;
    return client === null ? null : { channel: client[2], message: null, workspace: null, team: client[1] };
  }
  const workspace = WORKSPACE_HOST.exec(host)?.[1];
  if (workspace === undefined || NO_WORKSPACE.includes(workspace)) return null;
  if (query !== undefined && !query.split('&').every((pair) => THREAD_PAIR.test(pair))) return null;
  const archive = ARCHIVE_PATH.exec(path);
  if (archive === null) return null;
  const message = archive[2] === undefined ? null : `${archive[2]}.${archive[3]}`;
  return { channel: archive[1], message, workspace, team: null };
}

/** `memory` with `link` in it, and its workspace's ID once another link to the same channel has the other half. */
export function rememberSlackLink(memory: SlackMemory, link: SlackLink): SlackMemory {
  const { channel, workspace, team } = link;
  const known = memory.seen.some(
    (seen) => seen.channel === channel && seen.workspace === workspace && seen.team === team,
  );
  if (known) return memory;
  const seen = [...memory.seen, { channel, workspace, team }].slice(-MAX_SEEN);
  const same = seen.filter((other) => other.channel === channel);
  const names = same.flatMap((other) => (other.workspace === null ? [] : [other.workspace]));
  const ids = same.flatMap((other) => (other.team === null ? [] : [other.team]));
  // A channel two workspaces share doesn't say which of them the ID is of.
  if (names.length !== 1 || ids.length !== 1) return { ...memory, seen };
  const had = teamOf(memory, names[0]);
  return { seen, teams: { ...memory.teams, [names[0]]: had === undefined || had === ids[0] ? ids[0] : null } };
}

function teamOf(memory: SlackMemory, workspace: string): string | null | undefined {
  return Object.hasOwn(memory.teams, workspace) ? memory.teams[workspace] : undefined;
}

/** The address the Slack app opens, once the workspace's ID is known. */
export function slackAppAddress(memory: SlackMemory, link: SlackLink): string | null {
  const team = link.team ?? (link.workspace === null ? null : (teamOf(memory, link.workspace) ?? null));
  if (team === null || !TEAM.test(team)) return null;
  const message = link.message === null ? '' : `&message=${link.message}`;
  return `slack://channel?team=${team}&id=${link.channel}${message}`;
}

/** What was kept on the phone; anything that doesn't read as such starts over. */
export function readSlackMemory(text: string | null): SlackMemory {
  try {
    const kept = JSON.parse(text ?? 'null') as Partial<SlackMemory> | null;
    if (kept === null || !Array.isArray(kept.seen) || typeof kept.teams !== 'object' || kept.teams === null)
      return EMPTY_SLACK_MEMORY;
    return { seen: kept.seen.filter((seen) => typeof seen?.channel === 'string'), teams: kept.teams };
  } catch {
    return EMPTY_SLACK_MEMORY;
  }
}
