import { parseMobileSummary } from '../contract/mobileSummary';
import { EMPTY_INBOX } from '../inbox/list';
import { parseClosedSessionsPage, searchSessions } from '../sessions/sessionSearch';
import { searchGroups, type SearchComputer, type SearchInput } from './groups';
import { nameOf } from './match';
import { chatId, closedChats } from './names';
import { SearchOrder } from './order';
import { rowOfSession } from './rows';

declare const test: (name: string, body: () => void) => void;
declare const expect: (value: unknown) => { toEqual(expected: unknown): void };

const id = 'G4k2p';
const projectId = 'P1abc';
const chat = (sessionId: string, title: string) => ({ projectId, sessionId, title, provider: 'zmx' });
const closed = parseClosedSessionsPage({
  results: [chat('G1aaa', 'Report'), chat(id, 'Report'), { ...chat('G1bbb', id), projectId: 'P2def' }],
}).sessions;

function namesOf(chats: ReturnType<typeof closedChats>) {
  return {
    chats,
    byId: new Map(chats.map((c) => [chatId(projectId, c.closed.sessionId), c])),
    revisions: {},
    pages: [],
    automations: [],
    work: [],
    answered: [],
    visualBase: '',
  };
}

function computer(machineId: string, sessions: Record<string, unknown>[]): SearchComputer {
  const summary = parseMobileSummary(JSON.stringify({ projects: [{ projectId, name: 'Docs' }], sessions }));
  if (!summary) throw new Error('Missing summary');
  return {
    machineId,
    label: machineId,
    summary,
    prompts: [],
    names: undefined,
    files: undefined,
    messages: undefined,
    pages: undefined,
    closedProjects: undefined,
  };
}

function search(computers: SearchComputer[], query = id, showShortIds = true, kind: SearchInput['kind'] = 'chats') {
  return searchGroups({
    kind,
    computers,
    query,
    showShortIds,
    inbox: EMPTY_INBOX,
    settings: [],
    rankFiles: () => [],
    opened: new Set(),
  });
}

const keys = (groups: ReturnType<typeof search>) => groups.flatMap((group) => group.found.map((hit) => hit.key));

test('both searches keep title matches, skip workers and rank each matching computer before names', () => {
  const a = computer('A', [chat(id, 'Session 1'), chat('G1aaa', id)]);
  const b = computer('B', [chat(id, 'Report')]);
  const c = computer('C', [{ ...chat(id, 'Task'), coordinatorSessionId: 'G1aaa' }]);
  for (const kind of ['all', 'chats'] as const) {
    expect(keys(search([a, b, c], id, false, kind))).toEqual(['open:A:G1aaa']);
    expect(keys(search([a, b, c], id, true, kind))).toEqual(['open:A:G4k2p', 'open:B:G4k2p', 'open:A:G1aaa']);
    expect(keys(search([a, b, c], 'g4K2p.M12 Report', true, kind))).toEqual(['open:B:G4k2p']);
  }
  for (const query of ['G4k', 'G4k2q', 'G4k2p.M0', 'G4k2p.M1x', 'g4ḱ2p', 'XG4k2p', 'G4k2p other']) {
    expect(keys(search([b], query))).toEqual([]);
  }
});

test('matching IDs on different computers keep their existing title order', () => {
  const a = computer('A', [chat(id, 'Report G4k2p')]);
  const b = computer('B', [chat(id, 'G4k2p report')]);
  for (const kind of ['all', 'chats'] as const) {
    for (const enabled of [false, true]) {
      const groups = search([a, b], id, enabled, kind);
      const rows = new SearchOrder().arrange(id, groups).flatMap((group) => group.rows);
      expect(rows.map((row) => row.key)).toEqual(['open:B:G4k2p', 'open:A:G4k2p']);
    }
    const order = new SearchOrder();
    const shown = (computers: SearchComputer[]) =>
      order.arrange(id, search(computers, id, true, kind)).flatMap((group) => group.rows.map((row) => row.key));
    expect(shown([a])).toEqual(['open:A:G4k2p']);
    expect(shown([a, b])).toEqual(['open:A:G4k2p', 'open:B:G4k2p']);
  }
});

test('new ID-only matches use recent activity and keep arrival order for a tie', () => {
  const a = computer('A', [{ ...chat(id, 'Notes'), lastInteractionAt: '2025-01-02T10:00:00Z' }]);
  const b = computer('B', [{ ...chat(id, 'Report'), lastInteractionAt: '2025-01-02T11:00:00Z' }]);
  const c = computer('C', [{ ...chat(id, 'Release'), lastInteractionAt: '2025-01-02T11:00:00Z' }]);
  for (const kind of ['all', 'chats'] as const) {
    expect(keys(search([a, c, b], id, true, kind))).toEqual(['open:C:G4k2p', 'open:B:G4k2p', 'open:A:G4k2p']);
  }
});

test('exact IDs retain name rank before additional chats and ordinary title matches', () => {
  const a = computer('A', [{ ...chat(id, 'G4k2p release'), lastInteractionAt: '2025-01-02T10:00:00Z' }]);
  const b = computer('B', [{ ...chat(id, 'Notes'), lastInteractionAt: '2025-01-02T11:00:00Z' }]);
  const c = computer('C', []);
  const chats = closedChats(
    parseClosedSessionsPage({
      results: [{ ...chat(id, 'Report G4k2p'), closedAt: '2025-01-02T12:00:00Z' }],
    }).sessions,
  );
  c.messages = { query: 'g4k2p', value: { closed: chats, hits: [], building: null } };
  c.names = namesOf(chats);
  const names = computer('N', [{ ...chat('G1aaa', id), lastInteractionAt: '2025-01-02T13:00:00Z' }]);
  const computers = [b, c, names, a];
  for (const kind of ['all', 'chats'] as const) {
    const order = new SearchOrder();
    for (const enabled of [false, true, false]) {
      const groups = search(computers, 'g4k2p', enabled, kind);
      const rows = order.arrange(kind + enabled, groups).flatMap((group) => group.rows);
      const targets = rows.map((row) => row.target.kind === 'chat' && row.target.machineId);
      expect(targets).toEqual(enabled ? ['A', 'C', 'B', 'N'] : ['N', 'A', 'C']);
      expect(rows[0]?.target.kind === 'chat' && rows[0].target.find).toEqual(null);
    }
  }
});

test('a late name-and-ID match follows visible IDs after release without taking a held target', () => {
  const a = computer('A', [chat(id, 'Report G4k2p')]);
  const b = computer('B', [chat(id, 'Notes')]);
  const late = computer('C', [chat(id, 'G4k2p release')]);
  const names = computer('N', [chat('G1aaa', id), chat('G1bbb', id)]);
  for (const kind of ['all', 'chats'] as const) {
    const order = new SearchOrder();
    const shown = (computers: SearchComputer[]) =>
      order.arrange(id, search(computers, id, true, kind)).flatMap((group) => group.rows);
    const before = shown([b, a, names]);
    expect(before.map((row) => row.key)).toEqual(['open:A:G4k2p', 'open:B:G4k2p', 'open:N:G1aaa', 'open:N:G1bbb']);
    order.touch();
    const during = shown([late, b, a, names]);
    expect(during.slice(0, 4)).toEqual(before);
    order.release();
    const after = shown([late, b, a, names]);
    expect(after.slice(0, 4).map((row) => row.key)).toEqual([
      'open:A:G4k2p',
      'open:B:G4k2p',
      'open:C:G4k2p',
      'open:N:G1aaa',
    ]);
    order.touch();
    const removed = shown([late, b, names]);
    expect(removed.some((row) => row.key === before[0]?.key)).toEqual(false);
    expect(removed[0]?.target).toEqual(before[1]?.target);
  }
});

test('a late exact ID leads even a full group, but not during a touch', () => {
  const titles = computer(
    'A',
    Array.from({ length: 205 }, (_, i) => chat('name' + i, id)),
  );
  const late = computer('B', [chat(id, 'Report')]);
  for (const touching of [true, false]) {
    const order = new SearchOrder();
    const first = () => order.arrange(id, search([titles, late], id, true, 'all'))[0]?.rows[0]?.key;
    const before = order.arrange(id, search([titles], id, true, 'all'))[0]?.rows[0]?.key;
    if (touching) {
      order.touch();
      expect(first()).toEqual(before);
      order.release();
    }
    expect(first()).toEqual('open:B:G4k2p');
  }
});

test('closed chats need ordinary eligibility; a real message still opens at its own position', () => {
  const a = computer('A', []);
  const chats = closedChats(closed.slice(0, 2));
  const hit = { projectId, sessionId: id, messageId: 'M6', snippet: 'g4k2p', fromUser: true, at: 1, quality: 1 };
  a.messages = { query: id, value: { closed: chats, hits: [], building: null } };
  expect(keys(search([a], 'g4k2p'))).toEqual([]);
  a.messages = { query: 'g4k2p', value: { closed: chats, hits: [hit], building: null } };
  for (const kind of ['all', 'chats'] as const) {
    expect(keys(search([a], 'g4k2p', true, kind))).toEqual(['message:closed:A:P1abc:G4k2p']);
  }
  a.names = namesOf(chats);
  const groups = search([a], 'g4k2p');
  expect(keys(groups)).toEqual(['closed:A:P1abc:G4k2p', 'message:closed:A:P1abc:G4k2p']);
  expect(
    groups.map((group) => {
      const target = group.found[0]?.row().target;
      return target?.kind === 'chat' ? target.find : undefined;
    }),
  ).toEqual([null, { query: 'g4k2p', messageId: 'M6' }]);
  a.messages = undefined;
  expect(keys(search([a], 'G4k2p.M12'))).toEqual(['closed:A:P1abc:G4k2p']);
  expect(keys(search([a], 'G4k2p.M12', false))).toEqual([]);
  const worker = computer('A', [{ ...chat(id, 'Task'), coordinatorSessionId: 'G1aaa' }]);
  worker.names = a.names;
  expect(keys(search([worker], 'G4k2p.M12'))).toEqual([]);
});

test('only exact IDs move ahead of the chats already on screen', () => {
  const a = computer('A', [chat('G1aaa', 'Report G4k2p')]);
  const b = computer('B', [chat('G1bbb', id)]);
  const exact = computer('C', [chat(id, 'Report')]);
  for (const kind of ['all', 'chats'] as const) {
    for (const late of [false, true]) {
      for (const touching of [false, true]) {
        const order = new SearchOrder();
        const shown = (computers: SearchComputer[], on = true) =>
          order.arrange(id, search(computers, id, on, kind), on).flatMap((group) => group.rows.map((row) => row.key));
        const initial = late ? [a] : [a, exact];
        const before = shown(initial);
        if (touching) order.touch();
        shown([...initial, b]);
        // The switch alone moves no row.
        if (late) for (const on of [false, true]) expect(shown([a, b], on)).toEqual(['open:A:G1aaa', 'open:B:G1bbb']);
        const after = shown([a, b, exact]);
        if (touching) {
          expect(after[0]).toEqual(before[0]);
          order.release();
        }
        expect(shown([a, b, exact])).toEqual(['open:C:G4k2p', 'open:A:G1aaa', 'open:B:G1bbb']);
      }
    }
  }
});

test('a late chat cannot dislodge the last ready row during selection', () => {
  const a = computer(
    'A',
    Array.from({ length: 205 }, (_, i) => chat('name' + i, id)),
  );
  const b = computer('B', [chat(id, 'Report')]);
  const order = new SearchOrder();
  const shown = (computers: SearchComputer[]) =>
    order.arrange(id, search(computers)).flatMap((group) => group.rows.map((row) => row.key));
  const before = shown([a]);
  order.touch();
  expect(shown([a, b])[199]).toEqual(before[199]);
  order.release();
  expect(shown([a, b])[0]).toEqual('open:B:G4k2p');
});

test('a late ID waits for every finger, the drag and the glide, but new words end an old glide', () => {
  const a = computer('A', [chat('G1aaa', id)]);
  const late = [a, computer('B', [chat(id, 'Report')])];
  const order = new SearchOrder();
  const first = (computers: SearchComputer[], words = id, on = true) =>
    order.arrange(words, search(computers, id, on), on)[0]?.rows[0]?.key;
  const finger = [{ identifier: 1 }];
  expect(first([a])).toEqual('open:A:G1aaa');
  order.touch([{ identifier: 2 }]);
  order.touch(finger);
  order.release(finger);
  for (const on of [true, false, true]) expect(first(late, id, on)).toEqual('open:A:G1aaa');
  order.move('glide');
  order.touch(finger);
  order.move('drag');
  order.move(null, 'glide');
  order.release();
  expect([order.waiting, order.holding, first(late)]).toEqual([true, true, 'open:A:G1aaa']);
  order.move(null);
  expect([order.waiting, order.holding, first(late)]).toEqual([true, false, 'open:B:G4k2p']);
  order.touch(finger);
  expect([first([a], 'held'), first(late, 'held')]).toEqual(['open:A:G1aaa', 'open:A:G1aaa']);
  order.move('glide');
  order.release();
  expect([first([a], 'free'), first(late, 'free')]).toEqual(['open:A:G1aaa', 'open:B:G4k2p']);
});

test('history adds only a confirmed closed chat in the selected project', () => {
  const history = (query: string, listed = true, showShortIds = true) => {
    const byId = (project: string, key: string) =>
      listed ? closed.find((row) => row.projectId === project && row.sessionId === key) : undefined;
    const sessions = query.toLowerCase() === 'g4k2p' ? closed.filter((row) => row.sessionId === id) : [];
    const source = { machineId: 'A', machineLabel: '', customSessionTags: undefined, open: [], closed: sessions, byId };
    return searchSessions([source], query, 0, { projectId, closedOnly: true, showShortIds }).flatMap((group) =>
      group.rows.map((row) => rowOfSession(row, query, false).key),
    );
  };
  for (const query of [id, 'g4k2p', 'G4k2p.M12', 'G4k2p Report', 'Report G4k2p', 'G4k2p.M12 Report']) {
    expect(history(query)).toEqual(['closed:A:P1abc:G4k2p']);
    expect(history(query, false)).toEqual([]);
  }
  expect(history('g4k2p other')).toEqual([]);
  expect(history(id, true, false)).toEqual([]);
});

test('an accented word matches titles but never promotes a similar ID', () => {
  const a = computer('A', [chat(id, 'Report G4k2p'), chat('G1aaa', 'G4k2p notes')]);
  for (const kind of ['all', 'chats'] as const) {
    expect(keys(search([a], 'g4ḱ2p', true, kind))).toEqual(['open:A:G1aaa', 'open:A:G4k2p']);
  }
});

// Each letter is a computer. h matches only by ID, i also by name, x is the best name, p a saved prompt.
// Each list is one answer. A minus turns IDs off; a dot means no chats.
function expectOrder(steps: string, wanted: string) {
  test(`only exact IDs may move: ${steps}`, () => {
    const order = new SearchOrder();
    const p = computer('p', []);
    p.prompts = [{ promptId: '1', content: id, line: nameOf(id), project: nameOf('Docs'), at: 0 }];
    let shown = '';
    for (const step of steps.split(' ')) {
      if (step === 'touch') order.touch();
      else if (step === 'release') order.release();
      else {
        const on = !step.startsWith('-');
        const chats = [...step.replace(/[-.]/g, '')].map((key) => {
          const title = key === 'h' ? 'Notes' : key === 'x' ? id : 'Report G4k2p';
          return computer(key, [chat(key === 'h' || key === 'i' ? id : 'G1aaa', title)]);
        });
        const groups = order.arrange(id, search([...chats, p], id, on, 'all'), on);
        shown = groups.flatMap((group) => group.rows.map((row) => row.key.split(':')[1])).join('');
      }
    }
    expect(shown).toEqual(wanted);
  });
}

expectOrder('ha touch release hax', 'hapx');
expectOrder('a touch release ax axh', 'hapx');
expectOrder('abcd touch release abcdh', 'habcdp');
expectOrder('abcd touch release abcdhi -abcdhi', 'iabcdp');
expectOrder('abcd abcdh', 'habcp');
expectOrder('. touch release h', 'ph');
expectOrder('. touch release a ah', 'pha');
expectOrder('a touch release . h', 'ph');
expectOrder('a touch release ax x xh', 'phx');
expectOrder('ia touch release iax -iax', 'iapx');
expectOrder('ia iax -iax', 'iaxp');
expectOrder('-ia touch release -iax iax', 'iapx');
expectOrder('habcd touch habcdx', 'habcpx');
expectOrder('abcd touch abcdh abcdhx', 'abcdpx');
expectOrder('habcd touch hbcd', 'hbcpd');
