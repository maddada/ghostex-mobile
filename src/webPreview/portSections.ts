/**
 * How the Web Preview's list sorts what listens on a computer: the web pages that answer, other programs, and the
 * background services only a search finds.
 */

import { isBackgroundService } from './backgroundServices';
import type { RemoteListeningPort } from './ports';

export type PortListRow = {
  entry: RemoteListeningPort;
  title: string;
  /** One line under the title: the address, and the tool or program behind it. */
  detail: string;
  section: 'pages' | 'other' | 'background';
  storybook: boolean;
  /** Everything a search looks through, in lower case. */
  words: string;
};

const COMMON_TOOLS: Record<number, string> = {
  6006: 'Storybook',
  6007: 'Storybook',
  5173: 'Vite',
  5174: 'Vite',
  4173: 'Vite preview',
  8081: 'Metro',
  9222: 'Browser debugger',
  9229: 'Node debugger',
};
const COMMON_SERVICES: Record<number, string> = {
  22: 'SSH',
  53: 'DNS',
  631: 'Printing',
  3306: 'MySQL',
  5432: 'PostgreSQL',
  6379: 'Redis',
  27017: 'MongoDB',
  11211: 'Memcached',
};
const SERVICES: [RegExp, string][] = [
  [/sshd/i, 'SSH'],
  [/postgres/i, 'PostgreSQL'],
  [/mysqld|mariadbd/i, 'MySQL'],
  [/redis/i, 'Redis'],
  [/mongod/i, 'MongoDB'],
  [/cupsd/i, 'Printing'],
  [/gxserver|ghostex/i, 'Ghostex'],
  [/rapportd/i, 'Apple device communication'],
  [/controlce/i, 'macOS Control Center'],
  [/sharingd/i, 'Apple sharing'],
  [/tailscale/i, 'Tailscale'],
  [/ollama/i, 'Ollama'],
];

/**
 * CDXC:Browser 2026-09-12 DECISION:
 * User: page information and recognizable labels, including Storybook on 6006.
 * Port numbers alone are hints; a title or process name supplies the actual identification.
 *
 * CDXC:Browser 2027-01-01 DECISION:
 * User, of this list with Apple's and Ghostex's own services in it: "I don't like this one too much. I don't know what is this. ... Apple device communication, Ghostex service, I don't know what." Web pages that answer come first and alone, other programs behind one closed row, and Ghostex's own and the system's services only in a search. Supersedes the 2026-09-12 sections Development tools, Services and Other ports.
 */
export function describePort(entry: RemoteListeningPort, unknownProgram: string): PortListRow {
  const web = entry.web;
  const page = web?.kind === 'page' && web.status < 400;
  const identity = `${web?.title ?? ''} ${entry.command ?? ''}`;
  const tool = /storybook/i.test(identity)
    ? 'Storybook'
    : /vite/i.test(identity)
      ? 'Vite'
      : /webpack/i.test(identity)
        ? 'Webpack'
        : /next-server|next\.js/i.test(identity)
          ? 'Next.js'
          : /metro/i.test(identity)
            ? 'Metro'
            : null;
  const service = SERVICES.find(([pattern]) => pattern.test(entry.command ?? ''))?.[1];
  const likely = COMMON_TOOLS[entry.port] ?? COMMON_SERVICES[entry.port];
  const address = `localhost:${entry.port}`;
  const title = page
    ? (web.title ?? address)
    : (service ?? tool ?? entry.command ?? (likely === undefined ? unknownProgram : `${likely} (likely)`));
  const detail = [address, tool ?? entry.command ?? (likely === undefined ? null : `${likely} (likely)`)]
    .filter((part) => part !== null && part !== title)
    .join(' · ');
  return {
    entry,
    title,
    detail,
    section: isBackgroundService(entry, page) ? 'background' : page ? 'pages' : 'other',
    storybook: tool === 'Storybook',
    words: [title, detail, service, web?.title, web?.server, web && `HTTP ${web.status}`, web?.scheme, entry.command]
      .concat(entry.pid === null ? [] : `PID ${entry.pid}`, entry.addresses)
      .filter(Boolean)
      .join(' ')
      .toLowerCase(),
  };
}

/** `lastOpened` is the port opened here last, which goes first. A search finds the background services as well. */
export function groupPorts(
  ports: readonly RemoteListeningPort[],
  query: string,
  { lastOpened, unknownProgram }: { lastOpened: number | undefined; unknownProgram: string },
): { pages: PortListRow[]; other: PortListRow[] } {
  const search = query.trim().toLowerCase().replace(/^https?:\/\//, '');
  const first = (row: PortListRow): number => (row.entry.port === lastOpened ? 0 : 1);
  const rows = ports
    .map((entry) => describePort(entry, unknownProgram))
    .filter((row) => (search.length === 0 ? row.section !== 'background' : row.words.includes(search)))
    .sort(
      (left, right) =>
        first(left) - first(right) || left.title.localeCompare(right.title) || left.entry.port - right.entry.port,
    );
  return { pages: rows.filter((row) => row.section === 'pages'), other: rows.filter((row) => row.section !== 'pages') };
}
