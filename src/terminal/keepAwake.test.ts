// The repo has no types for `bun:test`.
declare const require: (name: string) => any;
const { afterAll, expect, mock, test } = require('bun:test');

const asked: { machineId: string; command: string; done: () => void }[] = [];
// First, as in the app: the terminal store and the links load each other.
require('../app/deepLinks');
const realCli = { ...require('../components/sessions/cli') };
const realHello = { ...require('../analytics/clientHello') };
mock.module('../components/sessions/cli', () => ({
  ...realCli,
  runGhostexCli: ({ id }: { id: string }, command: string) =>
    new Promise((resolve) => asked.push({ machineId: id, command, done: () => resolve({ json: null, stdout: '' }) })),
}));
mock.module('../analytics/clientHello', () => ({ ...realHello, reportClientHello: () => undefined }));

// Only now: `mock.module` has the modules that use a mocked one loaded anew, so a store taken before it is not keepAwake's.
const { renewKeepAwakeHolds } = require('./keepAwake');
const { useMachinesStore } = require('../machines/store');
const { useTerminalStore } = require('./sessions');
const before = { machines: useMachinesStore.getState().machines, tabs: useTerminalStore.getState().tabs };
afterAll(() => {
  mock.module('../components/sessions/cli', () => realCli);
  mock.module('../analytics/clientHello', () => realHello);
  useMachinesStore.setState({ machines: before.machines });
  useTerminalStore.setState({ tabs: before.tabs });
});

const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const open = (...sessions: [machineId: string, sessionId: string][]) =>
  useTerminalStore.setState({
    tabs: sessions.map(([machineId, sessionId]) => ({
      kind: 'attach',
      state: 'open',
      machineId,
      ghostexSessionId: sessionId,
      ghostexProjectId: 'project',
    })) as never,
  });
const of = (machineId: string) => asked.filter((entry) => entry.machineId === machineId);

test('a computer that sleeps does not keep the others from being renewed', async () => {
  useMachinesStore.setState({
    machines: ['asleep', 'awake'].map((id) => ({ id, host: id, username: 'someone', port: 22 })) as never,
  });
  open(['asleep', 'one'], ['awake', 'two']);
  void renewKeepAwakeHolds();
  await settled();
  expect(of('asleep')).toHaveLength(1);
  expect(of('awake')).toHaveLength(1);
  // Both leases are this phone's: one holder id, also when it was first made for the two at once.
  const holder = (command: string) => /gxphone-\w+/u.exec(command)?.[0];
  expect(holder(of('awake')[0].command)).toBeDefined();
  expect(holder(of('awake')[0].command)).toBe(holder(of('asleep')[0].command));
  of('awake')[0].done();
  await settled();

  // The next minute, with the first computer still not answering.
  void renewKeepAwakeHolds();
  await settled();
  expect(of('asleep')).toHaveLength(1);
  expect(of('awake')).toHaveLength(2);
  of('awake')[1].done();

  // Its tab closed meanwhile: it is let go as soon as the computer answers.
  open(['awake', 'two']);
  void renewKeepAwakeHolds();
  await settled();
  of('asleep')[0].done();
  await settled();
  expect(of('asleep')).toHaveLength(2);
  expect(of('asleep')[1].command).toContain('one');
  expect(of('asleep')[1].command).toContain('release');
});
