/**
 * Run with `bun test src/webPreview/portSections.test.ts`: what the Web Preview's list shows, keeps behind its one
 * closed row, and leaves out until it is searched for. A wrong one is a page that is missing without a word.
 */

import type { PortWebMetadata, RemoteListeningPort } from './ports';
import { groupPorts } from './portSections';

// The globals `bun test` gives a test file, typed here for `bunx tsc --noEmit` (the repo has no test types).
declare const describe: (name: string, body: () => void) => void;
declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toEqual(expected: unknown): void };

const page = (title: string | null = null, status = 200): PortWebMetadata => ({
  scheme: 'http',
  status,
  kind: 'page',
  title,
  server: null,
  contentType: 'text/html',
  faviconDataUrl: null,
});
const api = (status = 200): PortWebMetadata => ({ ...page(null, status), kind: 'service', contentType: null });
const port = (number: number, command: string | null, web: PortWebMetadata | null = null): RemoteListeningPort => ({
  port: number,
  addresses: ['127.0.0.1'],
  command,
  pid: 42,
  web,
});
const list = (ports: RemoteListeningPort[], query = '', lastOpened?: number) => {
  const { pages, other } = groupPorts(ports, query, { lastOpened, unknownProgram: 'Unknown program' });
  const said = (rows: typeof pages) => rows.map((row) => `${row.title} | ${row.detail}`);
  return { pages: said(pages), other: said(other) };
};

const SHOP = port(3000, 'node', page('Shop'));
const MAC = [
  SHOP,
  port(9334, 'bash', page()),
  port(6006, 'node', page('Storybook')),
  port(8080, 'node', api(404)),
  port(5432, 'postgres'),
  port(7679, 'Google Drive'),
  port(5000, 'ControlCenter', page('AirTunes', 403)),
  port(49152, 'rapportd'),
  port(56225, 'sshd-session', api(404)),
  port(53037, 'gxserver', api(421)),
  port(55864, 'Ghostex'),
  port(55872, 'tailcat'),
  port(58744, null),
  port(631, 'cupsd', page('Home - CUPS')),
  port(22, null),
  port(300, null),
];

describe('the Web Preview list', () => {
  test('shows the pages that answer, the rest behind one row, and no own or system service', () => {
    expect(list(MAC)).toEqual({
      pages: ['localhost:9334 | bash', 'Shop | localhost:3000 · node', 'Storybook | localhost:6006'],
      other: ['Google Drive | localhost:7679', 'node | localhost:8080', 'PostgreSQL | localhost:5432 · postgres'],
    });
  });

  test('puts the page opened last first', () => {
    expect(list(MAC, '', 3000).pages[0]).toEqual('Shop | localhost:3000 · node');
  });

  test('finds the services left out by name, program and port', () => {
    expect(list(MAC, 'apple')).toEqual({ pages: [], other: ['Apple device communication | localhost:49152 · rapportd'] });
    expect(list(MAC, 'GHOSTEX').other).toEqual([
      'Ghostex | localhost:53037 · gxserver',
      'Ghostex | localhost:55864',
    ]);
    expect(list(MAC, 'localhost:631').other).toEqual(['Home - CUPS | localhost:631 · cupsd']);
    expect(list(MAC, 'http://localhost:3000').pages).toEqual(['Shop | localhost:3000 · node']);
  });

  test('keeps what somebody started, also when its name or port looks like a service', () => {
    const mine = [
      port(4173, 'ghostex', page('Ghostex')),
      port(80, null, page('Intranet')),
      port(8500, 'services-api', page('Services')),
      port(8600, 'C:\\tools\\node.exe', page('Notes')),
    ];
    expect(list(mine).pages.length).toEqual(4);
    expect(list([port(50001, 'C:\\Windows\\svchost.exe')])).toEqual({ pages: [], other: [] });
  });

  test('names what has no name', () => {
    expect(list([port(9000, null), port(6007, null)]).other).toEqual([
      'Storybook (likely) | localhost:6007',
      'Unknown program | localhost:9000',
    ]);
  });
});
